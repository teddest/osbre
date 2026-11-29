import { NextRequest, NextResponse } from "next/server";
import { exchangeAuthorizationCode, oidcSettings } from "@/lib/auth/oidc";
import { consumeLoginTransaction, createWebSession, oauthStateCookieName, sessionCookieName, sessionCookieOptions } from "@/lib/auth/session";

export const runtime = "nodejs";

function failedResponse() {
  const response = new Response("Sign-in failed. Please try again.", {
    status: 401,
    headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  });
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.headers.append("set-cookie", `${oauthStateCookieName()}=; HttpOnly; SameSite=Lax; Path=/auth/callback; Max-Age=0${secure}`);
  return response;
}

export async function GET(request: NextRequest) {
  const state = request.nextUrl.searchParams.get("state");
  const stateCookie = request.cookies.get(oauthStateCookieName())?.value;
  if (!state || !stateCookie || state !== stateCookie || request.nextUrl.searchParams.has("error")) {
    return failedResponse();
  }

  try {
    const transaction = await consumeLoginTransaction(state);
    if (!transaction) return failedResponse();

    const tokens = await exchangeAuthorizationCode(new URL(request.url), {
      state,
      nonce: transaction.nonce,
      codeVerifier: transaction.codeVerifier,
    });
    const claims = tokens.claims();
    const subject = claims?.sub;
    if (!claims || typeof subject !== "string" || !tokens.access_token) return failedResponse();

    const settings = oidcSettings();
    const { id } = await createWebSession({
      issuer: settings.issuer.toString(),
      subject,
      ...(typeof claims.name === "string" ? { displayName: claims.name } : {}),
      accessToken: tokens.access_token,
      ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
      ...(tokens.id_token ? { idToken: tokens.id_token } : {}),
      accessExpiresAt: Date.now() + (tokens.expires_in ?? 300) * 1000,
    });

    const response = NextResponse.redirect(new URL("/", settings.redirectUri));
    response.cookies.set(sessionCookieName(), id, sessionCookieOptions());
    response.cookies.set(oauthStateCookieName(), "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/auth/callback",
      maxAge: 0,
    });
    response.headers.set("cache-control", "no-store");
    return response;
  } catch {
    return failedResponse();
  }
}
