import { NextResponse } from "next/server";
import { createLoginRequest } from "@/lib/auth/oidc";
import { oauthStateCookieName, storeLoginTransaction } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const login = await createLoginRequest();
    await storeLoginTransaction(login.state, { nonce: login.nonce, codeVerifier: login.codeVerifier });
    const response = NextResponse.redirect(login.authorizationUrl);
    response.cookies.set(oauthStateCookieName(), login.state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/auth/callback",
      maxAge: 10 * 60,
    });
    response.headers.set("cache-control", "no-store");
    return response;
  } catch {
    return new Response("Sign-in is temporarily unavailable", {
      status: 503,
      headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
    });
  }
}
