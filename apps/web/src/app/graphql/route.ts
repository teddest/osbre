import { NextRequest, NextResponse } from "next/server";
import { getSessionById, sessionCookieName } from "@/lib/auth/session";

export const runtime = "nodejs";

const MAX_REQUEST_BYTES = 1_048_576;
const MAX_RESPONSE_BYTES = 4_194_304;

function graphqlError(status: number, code: string, message: string) {
  return NextResponse.json(
    { errors: [{ message, extensions: { code } }] },
    { status, headers: { "cache-control": "no-store" } },
  );
}

async function readBoundedRequestBody(request: NextRequest): Promise<string> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_REQUEST_BYTES)) {
    throw new RangeError("request body exceeds limit");
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new RangeError("request body exceeds limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(body);
}

async function readBoundedResponseBody(response: Response): Promise<Uint8Array> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null && /^\d+$/.test(declaredLength) && Number(declaredLength) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new RangeError("upstream response exceeds limit");
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new RangeError("upstream response exceeds limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function POST(request: NextRequest) {
  if (!request.headers.get("origin") || request.headers.get("origin") !== new URL(request.url).origin) {
    return graphqlError(403, "FORBIDDEN", "Cross-origin requests are not allowed");
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return graphqlError(415, "UNSUPPORTED_MEDIA_TYPE", "GraphQL requests must use application/json");
  }
  let session;
  try {
    session = await getSessionById(request.cookies.get(sessionCookieName())?.value);
  } catch {
    return graphqlError(503, "AUTH_UNAVAILABLE", "Authentication is temporarily unavailable");
  }
  if (!session) return graphqlError(401, "UNAUTHENTICATED", "Authentication is required");

  let body: string;
  try {
    body = await readBoundedRequestBody(request);
  } catch (error) {
    if (error instanceof RangeError) return graphqlError(413, "PAYLOAD_TOO_LARGE", "GraphQL request is too large");
    return graphqlError(400, "INVALID_REQUEST_BODY", "GraphQL request body could not be read");
  }

  const apiOrigin = process.env.OSBRE_API_URL;
  if (!apiOrigin) return graphqlError(503, "API_UNAVAILABLE", "The API is not configured");
  let apiUrl: URL;
  try {
    const configuredUrl = new URL(apiOrigin);
    const loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(configuredUrl.hostname.toLowerCase());
    if (
      !["http:", "https:"].includes(configuredUrl.protocol) ||
      configuredUrl.username ||
      configuredUrl.password ||
      (configuredUrl.protocol !== "https:" && !loopback)
    ) return graphqlError(503, "API_UNAVAILABLE", "The API URL configuration is invalid");
    apiUrl = new URL("/graphql", configuredUrl);
  } catch {
    return graphqlError(503, "API_UNAVAILABLE", "The API URL configuration is invalid");
  }

  try {
    const upstream = await fetch(apiUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body,
      cache: "no-store",
      redirect: "error",
    });
    const responseBody = await readBoundedResponseBody(upstream);
    const bodylessStatus = [204, 205, 304].includes(upstream.status);
    return new Response(bodylessStatus ? null : responseBody, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof RangeError) return graphqlError(502, "UPSTREAM_RESPONSE_TOO_LARGE", "The API response is too large");
    return graphqlError(502, "API_UNAVAILABLE", "The API could not be reached");
  }
}
