import { NextRequest, NextResponse } from "next/server";
import { getSessionById, sessionCookieName } from "@/lib/auth/session";

export const runtime = "nodejs";

function graphqlError(status: number, code: string, message: string) {
  return NextResponse.json(
    { errors: [{ message, extensions: { code } }] },
    { status, headers: { "cache-control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  if (!request.headers.get("origin") || request.headers.get("origin") !== new URL(request.url).origin) {
    return graphqlError(403, "FORBIDDEN", "Cross-origin requests are not allowed");
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return graphqlError(415, "UNSUPPORTED_MEDIA_TYPE", "GraphQL requests must use application/json");
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 1_048_576) return graphqlError(413, "PAYLOAD_TOO_LARGE", "GraphQL request is too large");
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > 1_048_576) {
    return graphqlError(413, "PAYLOAD_TOO_LARGE", "GraphQL request is too large");
  }

  let session;
  try {
    session = await getSessionById(request.cookies.get(sessionCookieName())?.value);
  } catch {
    return graphqlError(503, "AUTH_UNAVAILABLE", "Authentication is temporarily unavailable");
  }
  if (!session) return graphqlError(401, "UNAUTHENTICATED", "Authentication is required");

  const apiOrigin = process.env.OSBRE_API_URL;
  if (!apiOrigin) return graphqlError(503, "API_UNAVAILABLE", "The API is not configured");
  let apiUrl: URL;
  try {
    const configuredUrl = new URL(apiOrigin);
    if (
      !["http:", "https:"].includes(configuredUrl.protocol) ||
      configuredUrl.username ||
      configuredUrl.password ||
      (process.env.NODE_ENV === "production" && configuredUrl.protocol !== "https:")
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
    const responseBody = await upstream.arrayBuffer();
    return new Response(responseBody, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch {
    return graphqlError(502, "API_UNAVAILABLE", "The API could not be reached");
  }
}
