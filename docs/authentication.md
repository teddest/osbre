# Authentication and authorization (OIDC)

**Status:** Initial implementation; provider login, Redis-backed web sessions, API JWT validation, and operation permissions are wired.

OSBRE uses OpenID Connect (OIDC) for user authentication and OAuth 2.0 access tokens for API requests. The application must depend on the OIDC/OAuth standards, not on Keycloak-specific endpoints, SDKs, token claims, or admin APIs. Keycloak is only the local development identity provider.

## Goals and boundaries

- Support any standards-conforming OIDC provider that offers discovery metadata, authorization code flow, signed JWT access tokens, and JWKS key publication.
- Keep login and session management in the web application; keep API token authentication and OSBRE authorization in the API.
- Make provider-specific claim mapping explicit configuration. Never make Keycloak role names or Keycloak client conventions part of API business logic.
- Deny access by default. Authentication identifies the caller; OSBRE authorization decides what that caller can do.
- The API refuses to start without OIDC issuer and audience configuration. The web BFF protects browser GraphQL requests with an authenticated Redis session.

## Web sign-in and session

The console dashboard (`/`) verifies the server-side session before rendering and redirects anonymous visitors to a dedicated `/sign-in` page. That page starts the OIDC flow; successful callbacks return to the dashboard. The GraphQL BFF independently verifies the session for every request, so route rendering is not the API's security boundary.

1. The web console acts as an OIDC confidential client and uses Authorization Code flow with PKCE (`S256`). It discovers authorization, token, and end-session endpoints from the configured issuer's `/.well-known/openid-configuration` metadata. Sign-in requests include `prompt=login` so an existing identity-provider SSO session does not silently replace a missing OSBRE session.
2. Generate and validate `state`, `nonce`, and PKCE verifier values. Validate the issuer, audience/client, signature, and nonce on the ID token before establishing a session. Redirect URIs must be exact, configured values; do not accept a caller-supplied arbitrary return URL.
3. Keep provider tokens on the server side. The browser receives only an opaque session cookie marked `HttpOnly`, `Secure` in HTTPS deployments, and `SameSite=Lax` (or stricter where compatible), scoped to the console. Rotate the session after login and invalidate it on logout. Never put access or refresh tokens in browser storage or URLs.
4. The same-origin GraphQL Route Handler obtains the current session's access token and forwards it to the API as `Authorization: Bearer <access-token>`. It forwards only the GraphQL body and required content headers; it never forwards cookies or arbitrary incoming authorization headers. Cookie-authenticated POSTs require an exact same-origin `Origin` header and use `SameSite=Lax` cookies.
5. Use the provider's end-session endpoint when available, while always clearing the local session. Do not make provider logout a prerequisite for local session invalidation.

The web app stores opaque, high-entropy session IDs in `HttpOnly` cookies and keeps access/refresh/ID tokens server-side in Redis. Session and temporary OIDC transaction values are AES-256-GCM encrypted with `SESSION_SECRET`; Redis entries have expirations, and sessions have a fixed eight-hour maximum lifetime. Redis is the shared session store, not an in-memory process store. Use authenticated TLS Redis (`rediss://`) and secret management in production. Rotating `SESSION_SECRET` invalidates existing sessions. Never log session IDs or tokens.

## API token validation

The GraphQL API validates access tokens independently; it does not trust the web tier merely because traffic came through the BFF. Validation must:

- Require a bearer access token for protected GraphQL operations, and reject ID tokens as API credentials.
- Discover the issuer metadata and fetch signing keys from its advertised JWKS URI. Cache keys safely and support key rotation; unknown keys may trigger a bounded refresh. If issuer/JWKS validation is unavailable, fail closed.
- Verify signatures using an explicit `OIDC_ALLOWED_ALGORITHMS` allow-list (default `RS256,ES256`), exact configured `iss`, expected API `aud`, and time claims (`exp`, `nbf` when present). Require a non-empty `sub`. Do not accept `none`, skip issuer/audience checks, or treat an unverified JWT payload as identity.
- Return unauthenticated for missing/invalid/expired credentials; return forbidden for an authenticated principal lacking permission. Health probes (`/livez`, `/readyz`) remain unauthenticated and reveal no identity-provider secrets.

The stable external identity key is the pair `(iss, sub)`. Email, username, and display name are mutable profile attributes, not authorization keys. Store only identity data needed by the feature and audit requirements.

## Authorization model

Authorization is enforced in API service/resolver boundaries, not only by hiding controls in the UI or by relying on the proxy. Protected GraphQL operations use named OSBRE permissions; the initial permission vocabulary is:

- `rulesets:read`
- `rulesets:write` (create/update drafts and validate)
- `rulesets:publish`
- `rulesets:activate`
- `evaluations:run`
- `evaluations:read`

Map configured token scopes and/or configured group/role claims to these application permissions. The claim name, parsing rules, and permission mapping are deployment configuration. Do not assume a provider-specific claim such as Keycloak's `realm_access` or `resource_access`; do not grant access based only on email domain or an unverified profile field. Authorization is deny-by-default, and a permission not mapped to the principal is denied. Apply ownership/tenant boundaries in addition to these coarse permissions if OSBRE introduces multi-tenant data.

Keep `/livez` and `/readyz` public. GraphQL introspection is a deployment policy, not an authentication bypass. Do not include credentials, raw tokens, full claims, or sensitive input facts in GraphQL errors, application logs, or audit records. When audit actor attribution is added to lifecycle events, use `(iss, sub)` plus a minimal display label only when useful. Current audit records do not yet persist the authenticated actor; add that before relying on audit trails for accountability. Redact evaluation traces according to the data policy before exposing them.

## Configuration contract for the implementation

Use server-side environment/configuration values (never `NEXT_PUBLIC_` variables) for at least:

| Setting | Purpose |
| --- | --- |
| `OIDC_ISSUER_URL` | Exact issuer URL; used for discovery and token issuer validation. |
| `OIDC_WEB_CLIENT_ID` | Web console client identifier. |
| `OIDC_WEB_CLIENT_SECRET` | Web confidential-client secret; secret manager in deployed environments. |
| `OIDC_API_AUDIENCE` | Expected access-token audience for the GraphQL API. |
| `OIDC_ALLOWED_ALGORITHMS` | Comma-separated JWT signing algorithms from the supported secure allow-list; defaults to `RS256,ES256`. |
| `OIDC_PERMISSION_CLAIM` | Optional configured claim containing group/role values, if scopes alone are insufficient. |
| `OIDC_PERMISSION_MAP` | Deployment mapping from configured external scope/group values to OSBRE permissions. |
| `OIDC_REDIRECT_URI` | Exact web callback URL registered with the OIDC provider. |
| `OIDC_POST_LOGOUT_REDIRECT_URI` | Exact post-logout redirect URL registered with the OIDC provider. |
| `SESSION_REDIS_URL` | Redis connection string for web sessions (`rediss://` with TLS outside local development). |
| `SESSION_SECRET` | Base64url-encoded 32-byte AES-256-GCM key; source from a secret manager outside local development. |

The API validates issuer/audience and permission-map configuration before listening. Web OIDC and Redis settings are validated when the corresponding auth route is used. There is no auth-disabled mode or anonymous fallback for protected GraphQL operations.

## Local development with Keycloak

The root `compose.yaml` includes pinned Keycloak and Redis development images and imports `infra/keycloak/realm-import.json` on first startup. `pnpm identity:up` starts both. The realm fixture seeds the `osbre-web` confidential OIDC client, `osbre-api` audience client, realm roles, and a local admin user.

```sh
pnpm identity:up
```

- Keycloak admin console: `http://localhost:8080` (master-realm bootstrap admin: `admin` / `admin`)
- OSBRE app sign-in: realm `osbre`, user `admin`, password `admin` (assigned `osbre-admin`)
- Session store: Redis on `localhost:6379` (local-only, no authentication; bound to loopback)
- Issuer: `http://localhost:8080/realms/osbre`
- Discovery: `http://localhost:8080/realms/osbre/.well-known/openid-configuration`
- Realm: `osbre`
- Web client: `osbre-web` (confidential; fixture secret `osbre-local-dev-secret`)
- API audience/client: `osbre-api`

The imported realm is development-only, bound to loopback, and must never be used as a production identity configuration. Sign in to the OSBRE console with the seeded `admin` user. You can create additional users in the Keycloak admin console, select the `osbre` realm, and assign `osbre-reader` for read-only permissions. The fixture enables PKCE `S256` and adds the `osbre-api` audience to web-client access tokens. Root `.env.example` maps these local roles to OSBRE permissions; `apps/web/.env.example` contains the web client, Redis URL, and development-only encryption key. The seeded `admin` / `admin` credentials must never be reused outside local development. Do not add real credentials or production users to the realm fixture.

Keycloak imports the realm only when it is first created. To re-seed an existing local Keycloak container after changing this fixture, run `docker compose rm -sf keycloak` followed by `pnpm identity:up`; this removes only the disposable Keycloak container, not the PostgreSQL data volume.

For containers that later need to call Keycloak, ensure the configured issuer URL resolves to the same issuer value embedded in tokens. If host and container network names differ, provide a network alias or equivalent routing rather than weakening exact issuer validation.

## Acceptance criteria for implementation

- A standards-compliant non-Keycloak OIDC test issuer can be configured without code changes.
- Login uses authorization code + PKCE, validates `state`/`nonce`, and uses secure server-managed sessions.
- API tests cover missing/invalid credentials and valid, expired, wrong-issuer, wrong-audience, and invalid-signature JWTs. Signing-key rotation and browser-flow integration tests remain follow-up coverage.
- Protected GraphQL operations enforce permission mappings server-side; unauthenticated and forbidden responses are distinct and stable.
- Logout invalidates the local session; same-origin checks protect logout and GraphQL BFF POSTs, server logs redact authorization/cookie headers, and health probes remain public.
- Local developer setup can start Keycloak through Compose and discover the `osbre` realm without modifying application code.
- Deployment documentation distinguishes implemented operation-level permissions from remaining audit actor attribution, data-level authorization, and trace-redaction work.
