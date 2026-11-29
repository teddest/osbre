import { NextRequest, NextResponse } from "next/server";
import { createLogoutUrl } from "@/lib/auth/oidc";
import { removeSession, sessionCookieName } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
  }

  const sessionId = request.cookies.get(sessionCookieName())?.value;
  let idToken: string | undefined;
  try {
    const session = await removeSession(sessionId);
    idToken = session?.idToken;
  } catch {
    // Always clear the browser cookie even if the session store is unavailable.
  }

  let destination = new URL("/", request.url);
  try {
    destination = (await createLogoutUrl(idToken)) ?? destination;
  } catch {
    // Local session invalidation still succeeds if the provider is unavailable.
  }

  const response = NextResponse.redirect(destination, 303);
  response.cookies.set(sessionCookieName(), "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  response.headers.set("cache-control", "no-store");
  return response;
}
