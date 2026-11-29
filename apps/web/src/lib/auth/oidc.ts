import {
  allowInsecureRequests,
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
  const requestedScopes = (process.env.OIDC_WEB_SCOPES ?? "openid profile").trim().split(/\s+/).filter(Boolean);
  const resource = process.env.OIDC_RESOURCE?.trim();
  if (!issuerValue || !clientId || !clientSecret || !redirectUri || !postLogoutRedirectUri) {
    throw new Error("OIDC web-client settings are required");
  }
  const issuer = new URL(issuerValue);
  const callback = new URL(redirectUri);
  const logoutRedirect = new URL(postLogoutRedirectUri);
  const isLoopback = (url: URL) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
  if (process.env.NODE_ENV === "production" && [issuer, callback, logoutRedirect].some((url) => url.protocol !== "https:")) {
    throw new Error("OIDC issuer and redirect URIs must use HTTPS in production");
  }
  if ([issuer, callback, logoutRedirect].some((url) => url.protocol === "http:" && !isLoopback(url))) {
    throw new Error("HTTP OIDC URLs are permitted only on loopback hosts for local development");
  }
  if (
    [issuer, callback, logoutRedirect].some((url) => url.username || url.password || url.hash) ||
    issuer.search ||
    callback.search ||
    logoutRedirect.search
  ) {
    throw new Error("OIDC issuer and redirect URIs must not contain credentials, query, or fragment components");
  }
  if (!requestedScopes.includes("openid")) throw new Error("OIDC_WEB_SCOPES must include openid");
  if (resource) {
    try {
      new URL(resource);
    } catch {
      throw new Error("OIDC_RESOURCE must be an absolute URI");
    }
  }
  return {
    issuer,
    clientId,
    clientSecret,
    redirectUri: callback.toString(),
    postLogoutRedirectUri: logoutRedirect.toString(),
    requestedScopes,
    ...(resource ? { resource } : {}),
  };
}

export function getOidcConfiguration(): Promise<Configuration> {
  if (!configurationPromise) {
    const settings = oidcSettings();
    const loading = discovery(
      settings.issuer,
      settings.clientId,
      settings.clientSecret,
      ClientSecretBasic(settings.clientSecret),
      settings.issuer.protocol === "http:" ? { execute: [allowInsecureRequests] } : undefined,
    ).then((configuration) => {
      const localHttpIssuer = settings.issuer.protocol === "http:";
      const metadata = configuration.serverMetadata() as Record<string, unknown>;
      const insecureEndpoints = Object.entries(metadata).filter(([name, value]) =>
        (name.endsWith("_endpoint") || name === "jwks_uri") && typeof value === "string" && new URL(value).protocol !== "https:"
      );
      for (const [, endpoint] of insecureEndpoints) {
        const endpointUrl = new URL(endpoint as string);
        if (!localHttpIssuer || endpointUrl.protocol !== "http:" || !["localhost", "127.0.0.1", "::1", "[::1]"].includes(endpointUrl.hostname)) {
          throw new Error("OIDC discovery returned an insecure non-local endpoint");
        }
      }
      return configuration;
    });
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
    scope: settings.requestedScopes.join(" "),
    ...(settings.resource ? { resource: settings.resource } : {}),
    prompt: "login",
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
