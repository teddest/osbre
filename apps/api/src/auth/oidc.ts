import { createRemoteJWKSet, customFetch, jwtVerify, type JWTPayload } from "jose";

export interface Principal {
  issuer: string;
  subject: string;
  tenantId: string;
  permissions: ReadonlySet<string>;
  displayName?: string;
}

export interface OidcAuthConfig {
  issuer: string;
  audience: string;
  permissionClaim?: string;
  tenantClaim: string;
  permissionMap: Readonly<Record<string, readonly string[]>>;
  algorithms?: readonly string[];
  fetch?: typeof fetch;
}

export type TokenAuthenticator = (token: string) => Promise<Principal>;

function claimAtPath(claims: JWTPayload, path: string): unknown {
  let current: unknown = claims;
  for (const part of path.split(".")) {
    if (typeof current !== "object" || current === null || !Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function stringValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === "string");
  return [];
}

function mappedPermissions(claims: JWTPayload, config: OidcAuthConfig): Set<string> {
  const externalValues = typeof claims.scope === "string" ? claims.scope.split(/\s+/).filter(Boolean) : [];
  if (config.permissionClaim) {
    externalValues.push(...stringValues(claimAtPath(claims, config.permissionClaim)));
  }
  const permissions = new Set<string>();
  for (const externalValue of externalValues) {
    if (!Object.hasOwn(config.permissionMap, externalValue)) continue;
    for (const permission of config.permissionMap[externalValue]) permissions.add(permission);
  }
  return permissions;
}

function isLoopbackHost(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname.toLowerCase());
}

function isSecureOrLoopback(url: URL): boolean {
  return url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname));
}

export function createOidcAuthenticator(config: OidcAuthConfig): TokenAuthenticator {
  const issuerUrl = new URL(config.issuer);
  if (
    !["http:", "https:"].includes(issuerUrl.protocol) ||
    issuerUrl.username ||
    issuerUrl.password ||
    issuerUrl.search ||
    issuerUrl.hash
  ) throw new Error("OIDC issuer must be an HTTP(S) URL without credentials, query, or fragment");
  if (!isSecureOrLoopback(issuerUrl)) {
    throw new Error("OIDC issuer must use HTTPS except for explicitly loopback development");
  }
  if (!config.audience.trim() || /\s/.test(config.audience)) throw new Error("OIDC API audience must be a non-empty single value");
  if (!config.tenantClaim.trim() || config.tenantClaim.split(".").some((part) => part.length === 0)) {
    throw new Error("OIDC tenant claim must be a non-empty claim path");
  }
  const issuer = issuerUrl.toString();
  const discoveryUrl = new URL(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`);
  const fetcher = config.fetch ?? fetch;
  let keySetPromise: ReturnType<typeof createRemoteJWKSet> | undefined;
  let metadataPromise: Promise<{ issuer: string; jwksUri: URL }> | undefined;

  const getKeySet = async () => {
    if (!metadataPromise) {
      const loading = (async () => {
        const response = await fetcher(discoveryUrl, { headers: { accept: "application/json" }, redirect: "error" });
        if (!response.ok) throw new Error("OIDC discovery request failed");
        const metadata: unknown = await response.json();
        if (typeof metadata !== "object" || metadata === null) throw new Error("Invalid OIDC discovery document");
        const record = metadata as Record<string, unknown>;
        if (record.issuer !== issuer || typeof record.jwks_uri !== "string") {
          throw new Error("OIDC discovery issuer mismatch or missing JWKS URI");
        }
        const jwksUri = new URL(record.jwks_uri);
        const loopbackHttpPair = issuerUrl.protocol === "http:" &&
          isLoopbackHost(issuerUrl.hostname) &&
          jwksUri.protocol === "http:" &&
          isLoopbackHost(jwksUri.hostname);
        if (jwksUri.protocol !== "https:" && !loopbackHttpPair) {
          throw new Error("OIDC JWKS URI must use HTTPS except for a loopback HTTP development issuer");
        }
        return { issuer: record.issuer, jwksUri };
      })();
      metadataPromise = loading.catch((error: unknown) => {
        metadataPromise = undefined;
        throw error;
      });
    }
    const metadata = await metadataPromise;
    if (!keySetPromise) {
      keySetPromise = createRemoteJWKSet(metadata.jwksUri, {
        [customFetch]: fetcher,
        timeoutDuration: 5_000,
        cooldownDuration: 30_000,
        cacheMaxAge: 10 * 60_000,
      });
    }
    return keySetPromise;
  };

  return async (token) => {
    const keySet = await getKeySet();
    const { payload } = await jwtVerify(token, keySet, {
      issuer,
      audience: config.audience,
      algorithms: [...(config.algorithms ?? ["RS256", "ES256"])],
      requiredClaims: ["sub", "exp"],
    });
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      throw new Error("Token subject is required");
    }
    const tenantClaim = claimAtPath(payload, config.tenantClaim);
    if (
      typeof tenantClaim !== "string" ||
      tenantClaim.length === 0 ||
      tenantClaim.length > 255 ||
      tenantClaim !== tenantClaim.trim()
    ) {
      throw new Error("Token tenant claim is invalid");
    }
    const displayName = typeof payload.name === "string" ? payload.name : undefined;
    return {
      issuer,
      subject: payload.sub,
      tenantId: tenantClaim,
      permissions: mappedPermissions(payload, config),
      ...(displayName ? { displayName } : {}),
    };
  };
}

export function createAuthenticatorFromEnvironment(env: NodeJS.ProcessEnv = process.env): TokenAuthenticator | undefined {
  const issuer = env.OIDC_ISSUER_URL;
  const audience = env.OIDC_API_AUDIENCE;
  if (!issuer || !audience) return undefined;
  const tenantClaim = env.OIDC_TENANT_CLAIM;
  if (!tenantClaim) throw new Error("OIDC_TENANT_CLAIM is required");
  const issuerUrl = new URL(issuer);
  if (env.NODE_ENV === "production" && issuerUrl.protocol !== "https:") {
    throw new Error("OIDC_ISSUER_URL must use HTTPS in production");
  }
  if (!isSecureOrLoopback(issuerUrl)) {
    throw new Error("OIDC_ISSUER_URL must use HTTPS except for explicitly loopback development");
  }
  const allowedAlgorithms = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"];
  const algorithms = (env.OIDC_ALLOWED_ALGORITHMS ?? "RS256,ES256").split(",").map((value) => value.trim());
  if (algorithms.length === 0 || algorithms.some((algorithm) => !allowedAlgorithms.includes(algorithm))) {
    throw new Error("OIDC_ALLOWED_ALGORITHMS contains an unsupported signing algorithm");
  }
  return createOidcAuthenticator({
    issuer,
    audience,
    algorithms,
    ...(env.OIDC_PERMISSION_CLAIM ? { permissionClaim: env.OIDC_PERMISSION_CLAIM } : {}),
    tenantClaim,
    permissionMap: parsePermissionMap(env.OIDC_PERMISSION_MAP),
  });
}

export function parsePermissionMap(value: string | undefined): Record<string, string[]> {
  if (!value) return {};
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("OIDC_PERMISSION_MAP must be a JSON object of external claims to permission arrays");
  }
  const result = Object.create(null) as Record<string, string[]>;
  for (const [claim, permissions] of Object.entries(parsed)) {
    if (claim.length === 0 || !Array.isArray(permissions) || permissions.some((permission) => typeof permission !== "string")) {
      throw new Error("OIDC_PERMISSION_MAP values must be arrays of permission strings");
    }
    result[claim] = permissions;
  }
  return result;
}
