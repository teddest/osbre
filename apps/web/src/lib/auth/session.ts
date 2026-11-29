import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { createClient, type RedisClientType } from "redis";
import { refreshAccessToken } from "./oidc";

const SESSION_COOKIE = "osbre_session";
const LOGIN_TRANSACTION_PREFIX = "osbre:oidc:transaction:";
const SESSION_PREFIX = "osbre:session:";
const SESSION_REFRESH_LOCK_SUFFIX = ":refresh-lock";
const SESSION_LIFETIME_SECONDS = 8 * 60 * 60;
const LOGIN_TRANSACTION_LIFETIME_SECONDS = 10 * 60;

function encryptionKey(): Buffer {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("SESSION_SECRET is required");
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error("SESSION_SECRET must be a base64url-encoded 32-byte key");
  const key = Buffer.from(value, "base64url");
  if (key.length !== 32) throw new Error("SESSION_SECRET must be a base64url-encoded 32-byte key");
  return key;
}

function encryptValue(value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${ciphertext.toString("base64url")}`;
}

function decryptValue(value: string): unknown {
  const [version, ivPart, tagPart, ciphertextPart] = value.split(".");
  if (version !== "v1" || !ivPart || !tagPart || !ciphertextPart) throw new Error("Invalid encrypted session value");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextPart, "base64url")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext) as unknown;
}

export interface WebSession {
  issuer: string;
  subject: string;
  displayName?: string;
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  accessExpiresAt: number;
  sessionExpiresAt: number;
}

let redis: RedisClientType | undefined;

async function getRedis(): Promise<RedisClientType> {
  if (!redis) {
    const url = process.env.SESSION_REDIS_URL;
    if (!url) throw new Error("SESSION_REDIS_URL is required");
    if (process.env.NODE_ENV === "production" && new URL(url).protocol !== "rediss:") {
      throw new Error("SESSION_REDIS_URL must use TLS (rediss://) in production");
    }
    redis = createClient({ url });
    redis.on("error", () => undefined);
  }
  if (!redis.isOpen) await redis.connect();
  return redis;
}

export function sessionCookieName() {
  return process.env.NODE_ENV === "production" ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;
}

export function oauthStateCookieName() {
  return process.env.NODE_ENV === "production" ? "__Secure-osbre_oauth_state" : "osbre_oauth_state";
}

export async function storeLoginTransaction(state: string, value: { nonce: string; codeVerifier: string }): Promise<void> {
  const client = await getRedis();
  const stored = await client.set(`${LOGIN_TRANSACTION_PREFIX}${state}`, encryptValue(value), {
    EX: LOGIN_TRANSACTION_LIFETIME_SECONDS,
    NX: true,
  });
  if (stored !== "OK") throw new Error("Unable to create OIDC login transaction");
}

export async function consumeLoginTransaction(state: string): Promise<{ nonce: string; codeVerifier: string } | null> {
  const client = await getRedis();
  const raw = await client.getDel(`${LOGIN_TRANSACTION_PREFIX}${state}`);
  if (!raw) return null;
  try {
    const value = decryptValue(raw);
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    if (typeof record.nonce !== "string" || typeof record.codeVerifier !== "string") return null;
    return { nonce: record.nonce, codeVerifier: record.codeVerifier };
  } catch {
    return null;
  }
}

export async function createWebSession(input: Omit<WebSession, "sessionExpiresAt">): Promise<{ id: string; session: WebSession }> {
  const client = await getRedis();
  const id = randomBytes(32).toString("base64url");
  const session: WebSession = { ...input, sessionExpiresAt: Date.now() + SESSION_LIFETIME_SECONDS * 1000 };
  const stored = await client.set(`${SESSION_PREFIX}${id}`, encryptValue(session), { EX: SESSION_LIFETIME_SECONDS, NX: true });
  if (stored !== "OK") throw new Error("Unable to create web session");
  return { id, session };
}

function parseSession(raw: string): WebSession | null {
  try {
    const value = decryptValue(raw);
    if (typeof value !== "object" || value === null) return null;
    const session = value as Record<string, unknown>;
    if (
      typeof session.issuer !== "string" ||
      typeof session.subject !== "string" ||
      typeof session.accessToken !== "string" ||
      typeof session.accessExpiresAt !== "number" ||
      typeof session.sessionExpiresAt !== "number"
    ) return null;
    return session as unknown as WebSession;
  } catch {
    return null;
  }
}

async function refreshSession(key: string, original: string, initialSession: WebSession, client: RedisClientType): Promise<WebSession | null> {
  const lockKey = `${key}${SESSION_REFRESH_LOCK_SUFFIX}`;
  const lockToken = randomBytes(16).toString("hex");
  const acquired = await client.set(lockKey, lockToken, { EX: 30, NX: true });
  if (acquired !== "OK") {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const latest = await client.get(key);
      if (!latest) return null;
      if (latest !== original) {
        const parsed = parseSession(latest);
        return parsed && parsed.sessionExpiresAt > Date.now() && parsed.accessExpiresAt > Date.now() + 30_000 ? parsed : null;
      }
    }
    return null;
  }

  try {
    const current = await client.get(key);
    if (!current) return null;
    if (current !== original) {
      const parsed = parseSession(current);
      return parsed && parsed.sessionExpiresAt > Date.now() && parsed.accessExpiresAt > Date.now() + 30_000 ? parsed : null;
    }
    if (!initialSession.refreshToken) {
      await client.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", {
        keys: [key],
        arguments: [original],
      });
      return null;
    }

    try {
      const tokens = await refreshAccessToken(initialSession.refreshToken);
      if (!tokens.access_token) throw new Error("OIDC refresh response has no access token");
      const refreshed: WebSession = {
        ...initialSession,
        accessToken: tokens.access_token,
        accessExpiresAt: Date.now() + (tokens.expires_in ?? 300) * 1000,
        ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
        ...(tokens.id_token ? { idToken: tokens.id_token } : {}),
      };
      const ttl = Math.max(1, Math.floor((refreshed.sessionExpiresAt - Date.now()) / 1000));
      const updated = await client.eval(
        "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]); return 1 else return 0 end",
        { keys: [key], arguments: [original, encryptValue(refreshed), String(ttl)] },
      );
      if (updated === 1) return refreshed;
      const latest = await client.get(key);
      const parsed = latest ? parseSession(latest) : null;
      return parsed && parsed.sessionExpiresAt > Date.now() && parsed.accessExpiresAt > Date.now() + 30_000 ? parsed : null;
    } catch {
      await client.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", {
        keys: [key],
        arguments: [original],
      });
      return null;
    }
  } finally {
    await client.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", {
      keys: [lockKey],
      arguments: [lockToken],
    });
  }
}

async function loadSession(id: string): Promise<WebSession | null> {
  const client = await getRedis();
  const key = `${SESSION_PREFIX}${id}`;
  const raw = await client.get(key);
  if (!raw) return null;
  const session = parseSession(raw);
  if (!session || session.sessionExpiresAt <= Date.now()) {
    await client.del(key);
    return null;
  }
  if (session.accessExpiresAt <= Date.now() + 30_000) return refreshSession(key, raw, session, client);
  return session;
}

export async function getSessionById(id: string | undefined): Promise<WebSession | null> {
  if (!id || id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
  return loadSession(id);
}

export async function getServerSession(): Promise<{ id: string; session: WebSession } | null> {
  const cookieStore = await cookies();
  const id = cookieStore.get(sessionCookieName())?.value;
  if (!id) return null;
  const session = await loadSession(id);
  return session ? { id, session } : null;
}

export async function removeSession(id: string | undefined): Promise<WebSession | null> {
  if (!id || id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
  const client = await getRedis();
  const key = `${SESSION_PREFIX}${id}`;
  const raw = await client.getDel(key);
  if (!raw) return null;
  try {
    return parseSession(raw);
  } catch {
    return null;
  }
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_LIFETIME_SECONDS,
  };
}
