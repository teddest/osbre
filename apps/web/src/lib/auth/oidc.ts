import {
  authorizationCodeGrant,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  calculatePKCECodeChallenge,
  ClientSecretBasic,
  discovery,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
  refreshTokenGrant,
  type Configuration,
} from "openid-client";

let configurationPromise: Promise<Configuration> | undefined;

export function oidcSettings() {
  const issuerValue = process.env.OIDC_ISSUER_URL;
  const clientId = process.env.OIDC_WEB_CLIENT_ID;
  const clientSecret = process.env.OIDC_WEB_CLIENT_SECRET;
  const redirectUri = process.env.OIDC_REDIRECT_URI;
  const postLogoutRedirectUri = process.env.OIDC_POST_LOGOUT_REDIRECT_URI;
  if (!issuerValue || !clientId || !clientSecret || !redirectUri || !postLogoutRedirectUri) {
    throw new Error("OIDC web-client settings are required");
  }
  const issuer = new URL(issuerValue);
  const callback = new URL(redirectUri);
  const logoutRedirect = new URL(postLogoutRedirectUri);
  if (process.env.NODE_ENV === "production" && [issuer, callback, logoutRedirect].some((url) => url.protocol !== "https:")) {
    throw new Error("OIDC issuer and redirect URIs must use HTTPS in production");
  }
  if (
    [issuer, callback, logoutRedirect].some((url) => url.username || url.password || url.hash) ||
    issuer.search ||
    callback.search ||
    logoutRedirect.search
  ) {
    throw new Error("OIDC issuer and redirect URIs must not contain credentials, query, or fragment components");
  }
  return { issuer, clientId, clientSecret, redirectUri: callback.toString(), postLogoutRedirectUri: logoutRedirect.toString() };
}

export function getOidcConfiguration(): Promise<Configuration> {
  if (!configurationPromise) {
    const settings = oidcSettings();
    const loading = discovery(
      settings.issuer,
      settings.clientId,
      settings.clientSecret,
      ClientSecretBasic(settings.clientSecret),
    );
    configurationPromise = loading.catch((error: unknown) => {
      configurationPromise = undefined;
      throw error;
    });
  }
  return configurationPromise;
}

export async function createLoginRequest() {
  const settings = oidcSettings();
  const configuration = await getOidcConfiguration();
  const state = randomState();
  const nonce = randomNonce();
  const codeVerifier = randomPKCECodeVerifier();
  const codeChallenge = await calculatePKCECodeChallenge(codeVerifier);
  const url = buildAuthorizationUrl(configuration, {
    client_id: settings.clientId,
    redirect_uri: settings.redirectUri,
    response_type: "code",
    scope: "openid profile",
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return { state, nonce, codeVerifier, authorizationUrl: url };
}

export async function exchangeAuthorizationCode(url: URL, checks: { state: string; nonce: string; codeVerifier: string }) {
  const configuration = await getOidcConfiguration();
  return authorizationCodeGrant(configuration, url, {
    expectedState: checks.state,
    expectedNonce: checks.nonce,
    pkceCodeVerifier: checks.codeVerifier,
  });
}

export async function refreshAccessToken(refreshToken: string) {
  return refreshTokenGrant(await getOidcConfiguration(), refreshToken);
}

export async function createLogoutUrl(idToken?: string): Promise<URL | undefined> {
  const settings = oidcSettings();
  const configuration = await getOidcConfiguration();
  if (!configuration.serverMetadata().end_session_endpoint) return undefined;
  return buildEndSessionUrl(configuration, {
    client_id: settings.clientId,
    post_logout_redirect_uri: settings.postLogoutRedirectUri,
    ...(idToken ? { id_token_hint: idToken } : {}),
  });
}
