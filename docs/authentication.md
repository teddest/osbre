# Authentication and authorization (OIDC)

**Status:** Provider login, Redis-backed web sessions, API JWT validation, operation permissions, and tenant-scoped API persistence are wired. Tenant membership/provisioning remains an identity-provider and operator responsibility.

OSBRE uses OpenID Connect (OIDC) for user authentication and OAuth 2.0 access tokens for API requests. The application must depend on the OIDC/OAuth standards, not on Keycloak-specific endpoints, SDKs, token claims, or admin APIs. Keycloak is only the local development identity provider.

## Goals and boundaries

- Support any standards-conforming OIDC provider that offers discovery metadata, authorization code flow, signed JWT access tokens, and JWKS key publication.
- Keep login and session management in the web application; keep API token authentication and OSBRE authorization in the API.
- Make provider-specific claim mapping explicit configuration. Never make Keycloak role names or Keycloak client conventions part of API business logic.
- Deny access by default. Authentication identifies the caller; OSBRE authorization decides what that caller can do.
- The API refuses to start without OIDC issuer, audience, and tenant-claim configuration. The web BFF protects browser GraphQL requests with an authenticated Redis session.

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

The stable external identity key is the pair `(iss, sub)`. Email, username, and display name are mutable profile attributes, not authorization keys. Tenant identity comes only from a configured, verified access-token claim; never accept tenant IDs from GraphQL input, headers, URL parameters, or browser state.

## Authorization model

Authorization is enforced in API service/resolver boundaries, not only by hiding controls in the UI or by relying on the proxy. Protected GraphQL operations use named OSBRE permissions; the initial permission vocabulary is:

- `rulesets:read`
- `rulesets:write` (create/update drafts and validate)
- `rulesets:publish`
- `rulesets:activate`
- `evaluations:run`
- `evaluations:read`

Map configured token scopes and/or configured group/role claims to these application permissions. The claim name, parsing rules, and permission mapping are deployment configuration. Do not assume a provider-specific claim such as Keycloak's `realm_access` or `resource_access`; do not grant access based only on email domain or an unverified profile field. Authorization is deny-by-default, and a permission not mapped to the principal is denied. Independently, `OIDC_TENANT_CLAIM` selects the dot-separated claim path containing exactly one non-empty tenant ID. Missing, empty, or non-string tenant claims are rejected. The authenticated tenant is passed through API services and every ruleset, version, evaluation, and audit persistence operation is scoped to it.

Keep `/livez` and `/readyz` public. GraphQL introspection is a deployment policy, not an authentication bypass. Do not include credentials, raw tokens, full claims, or sensitive input facts in GraphQL errors, application logs, or audit records. Lifecycle audit events and evaluation records persist the authenticated actor as `(iss, sub)` and an optional display label. They also carry the tenant ID for scoped access.

OSBRE scopes rulesets, versions, evaluations, and audit events by the verified tenant claim; tenant IDs are not API-selectable. The database migration creates a `local` tenant and assigns all existing rows to it. For each production tenant, an operator must provision its ID in the `tenants` table and configure the identity provider to issue that exact ID in the configured claim only to members of that tenant. For example, provision a tenant with `INSERT INTO tenants (id, name) VALUES ('acme', 'Acme Corp');` before issuing tokens with `tenant_id=acme`. Each access token represents exactly one tenant; users requiring access to multiple tenants need identity-provider-managed tenant selection/token issuance. Do not auto-provision tenants from arbitrary token claims. The current permission model is still coarse-grained within a tenant—there is no per-user ownership or role-based sharing boundary inside one tenant.

Evaluation data is recursively redacted before it is returned or stored; reads also redact historical records under the current configuration. Existing rows are not rewritten by the schema migration and may retain original values in the database until pruned. The default sensitive property names are `password`, `token`, `secret`, `ssn`, `socialSecurityNumber`, `email`, `phone`, and `dateOfBirth` (matching is case-insensitive and ignores `_` and `-`). Add domain-specific names with `EVALUATION_REDACT_KEYS`, a JSON array of property names. Redaction is name-based, not semantic: it cannot detect sensitive values under unconfigured keys, identifiers embedded in strings, or values encoded in other formats. Review the data schema and add every sensitive key used by your rules before deployment; do not treat this as a substitute for a data classification policy. Evaluation failures are stored with a generic message so exception text cannot inadvertently retain submitted facts. Evaluation records are not automatically expired by the API. Set `EVALUATION_RETENTION_DAYS` and schedule `pnpm evaluations:prune` (for example, with a daily deployment job) to delete records older than the configured window. Apply an appropriate retention policy to database backups separately.

## Configuration contract for the implementation

Use server-side environment/configuration values (never `NEXT_PUBLIC_` variables) for at least:

| Setting | Purpose |
| --- | --- |
| `OIDC_ISSUER_URL` | Exact issuer URL; used for discovery and token issuer validation. |
| `OIDC_WEB_CLIENT_ID` | Web console client identifier. |
| `OIDC_WEB_CLIENT_SECRET` | Web confidential-client secret; secret manager in deployed environments. |
| `OIDC_WEB_SCOPES` | Space-separated authorization scopes; defaults to `openid profile`. Must include `openid`. |
| `OIDC_RESOURCE` | Optional RFC 8707 resource indicator sent on authorization requests. |
| `OIDC_API_AUDIENCE` | Expected access-token audience for the GraphQL API. |
| `OIDC_TENANT_CLAIM` | Required dot-separated path to one provisioned tenant ID in the verified access token (for example, `tenant_id`). |
| `OIDC_ALLOWED_ALGORITHMS` | Comma-separated JWT signing algorithms from the supported secure allow-list; defaults to `RS256,ES256`. |
| `OIDC_PERMISSION_CLAIM` | Optional configured claim containing group/role values, if scopes alone are insufficient. |
| `OIDC_PERMISSION_MAP` | Deployment mapping from configured external scope/group values to OSBRE permissions. |
| `EVALUATION_REDACT_KEYS` | Optional JSON array of additional evaluation property names to redact recursively before response and persistence. |
| `EVALUATION_RETENTION_DAYS` | Positive integer used by the scheduled `pnpm evaluations:prune` maintenance command to delete older evaluation records. |
| `OIDC_REDIRECT_URI` | Exact web callback URL registered with the OIDC provider. |
| `OIDC_POST_LOGOUT_REDIRECT_URI` | Exact post-logout redirect URL registered with the OIDC provider. |
| `WEB_ACTION_ALLOWED_ORIGINS` | Optional comma-separated hostnames for additional trusted Next.js Server Action origins; leave empty for same-origin only. |
| `SESSION_REDIS_URL` | Redis connection string for web sessions (`rediss://` with TLS outside local development). |
| `SESSION_SECRET` | Base64url-encoded 32-byte AES-256-GCM key; source from a secret manager outside local development. |

The API validates issuer/audience, required tenant-claim configuration, and permission-map configuration before listening. Non-loopback OIDC issuer and JWKS endpoints must use HTTPS regardless of `NODE_ENV`; HTTP is allowed only for explicitly loopback development. Web OIDC and Redis settings are validated when the corresponding auth route is used. There is no auth-disabled mode or anonymous fallback for protected GraphQL operations.

## Configure another OIDC provider

The app is not tied to Keycloak. Configure the provider using its standard issuer discovery document and the environment settings above; do not point `OIDC_ISSUER_URL` at the discovery document itself. The configured issuer must exactly match the `issuer` value in the provider metadata and tokens.

1. **Register a confidential web client.** Enable OIDC Authorization Code flow and PKCE `S256`, and choose the `client_secret_basic` token-endpoint authentication method. Register the exact callback URI (`OIDC_REDIRECT_URI`, e.g. `https://console.example.com/auth/callback`) and post-logout URI (`OIDC_POST_LOGOUT_REDIRECT_URI`, e.g. `https://console.example.com/`). Do not enable implicit or password grants. The provider must support the standard `prompt=login` parameter used by the sign-in flow.
2. **Configure an API/resource audience.** The API accepts signed JWT access tokens only (opaque access tokens/introspection are not supported). Configure the provider to issue the web client an access token whose `aud` includes `OIDC_API_AUDIENCE`, and publish signing keys through the discovery document's `jwks_uri`. Use an algorithm in `OIDC_ALLOWED_ALGORITHMS` (default `RS256,ES256`). If supported, the app sends `OIDC_RESOURCE` as the standard RFC 8707 `resource` parameter. Otherwise, configure the audience/resource as a default for this client in the provider.
3. **Expose app permissions in the access token.** The app requests the scopes in `OIDC_WEB_SCOPES` (default `openid profile`; include `openid`). Add any provider-specific API scopes needed by your authorization policy. Configure the authorization server to include the granted scope names and/or a group/role claim in the **access token**, not only the ID token. If the provider requires refresh tokens, configure its policy and request the required scope (often `offline_access`) in `OIDC_WEB_SCOPES`; refresh tokens are retained encrypted in Redis for the session lifetime.
4. **Map provider values to OSBRE permissions.** `OIDC_PERMISSION_CLAIM` is an optional dot-separated path to a string or array of strings in the access token. `OIDC_PERMISSION_MAP` maps scope/claim values to OSBRE permissions. Example:

```dotenv
# API environment (.env)
OIDC_ISSUER_URL=https://identity.example.com/tenant
OIDC_API_AUDIENCE=https://api.example.com/osbre
OIDC_TENANT_CLAIM=tenant_id
OIDC_ALLOWED_ALGORITHMS=RS256
OIDC_PERMISSION_CLAIM=groups
OIDC_PERMISSION_MAP='{"osbre-admin":["rulesets:read","rulesets:write","rulesets:publish","rulesets:activate","evaluations:run","evaluations:read"],"osbre-reader":["rulesets:read","evaluations:read"]}'

# Web environment (apps/web/.env.local)
OIDC_ISSUER_URL=https://identity.example.com/tenant
OIDC_WEB_CLIENT_ID=your-confidential-client-id
OIDC_WEB_CLIENT_SECRET=load-from-your-secret-manager
OIDC_WEB_SCOPES=openid profile offline_access
OIDC_RESOURCE=https://api.example.com/osbre
OIDC_REDIRECT_URI=https://console.example.com/auth/callback
OIDC_POST_LOGOUT_REDIRECT_URI=https://console.example.com/
OSBRE_API_URL=https://api.example.com
SESSION_REDIS_URL=rediss://user:password@redis.example.com:6379
# Generate a fresh 32-byte key with:
# openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
SESSION_SECRET=replace-with-generated-base64url-key
```

Keep the issuer identical in API and web configuration, register the same exact redirect values at the provider, and use separate client secrets/session keys per environment. The web server must be able to reach discovery/token endpoints and the API must be able to reach the provider's JWKS URI. Non-loopback OIDC and callback URLs must use HTTPS; HTTP is permitted only for loopback development. The deployment ingress must set a canonical Host, strip untrusted forwarded-host values, and prevent untrusted direct access to the Next.js origin. Keep `WEB_ACTION_ALLOWED_ORIGINS` empty unless a specific additional trusted host is required. The console sends an app-owned anti-framing policy; do not override it at the hosting layer. Never copy the local Keycloak client secret, bootstrap credentials, or example session key into another environment. After configuration, verify a sign-in, an access token with the expected audience/permission claims, a permitted GraphQL operation, and a denied operation. Before release, complete the [security deployment verification checklist](./security-deployment-checklist.md), recording external controls and unresolved blockers.

## Local development with Keycloak

The root `compose.yaml` includes pinned Keycloak and Redis development images and imports `infra/keycloak/realm-import.json` on first startup. `pnpm identity:up` starts both. The realm fixture seeds the `osbre-web` confidential OIDC client, `osbre-api` audience client, realm roles, and a local admin user with the `tenant_id=local` claim.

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

The imported realm is development-only, bound to loopback, and must never be used as a production identity configuration. Sign in to the OSBRE console with the seeded `admin` user. The fixture enables PKCE `S256`, adds the `osbre-api` audience to web-client access tokens, and maps the seeded user's `tenant_id=local` attribute into the signed access token. The root `.env.example` configures `OIDC_TENANT_CLAIM=tenant_id`; it also maps local roles to OSBRE permissions. `apps/web/.env.example` contains the web client, Redis URL, development-only encryption key, and the same-origin-only default for Server Actions. The seeded `admin` / `admin` credentials must never be reused outside local development. Do not add real credentials or production users to the realm fixture.

### Assigning local users to a tenant

Demo rules are seeded once in the `local` tenant, not separately for each user. To let another local Keycloak user (for example, `teddest`) see those rules:

1. Open the Keycloak **Admin Console** at `http://localhost:8080/admin/` and sign in with the master-realm bootstrap admin (`KEYCLOAK_ADMIN` / `KEYCLOAK_ADMIN_PASSWORD`, default `admin` / `admin`). The OSBRE app's user account is not an admin-console account.
2. Select **OSBRE Local Development** (realm ID `osbre`) from the realm selector.
3. Go to **Users**, find and open the user, then edit **Details → Attributes** / **User attributes**. Add `tenant_id` with value `local` and save.
4. If the user details page does not let you add attributes, first open **Realm Settings → User profile → Attributes** and create `tenant_id`; then return to the user details and set its value to `local`.
5. Sign out of the OSBRE console and sign in again so the new access token contains the claim.

Keep this attribute admin-managed; users must not be able to change their own tenant assignment. Assign `osbre-reader` as well if the user should have read-only permissions. A user without a valid, provisioned tenant claim is denied access, and a user assigned to a different tenant will not see the `local` demo rules.

Keycloak imports the realm only when it is first created. To re-seed an existing local Keycloak container after changing this fixture, run `docker compose rm -sf keycloak` followed by `pnpm identity:up`; this removes only the disposable Keycloak container, not the PostgreSQL data volume.

For containers that later need to call Keycloak, ensure the configured issuer URL resolves to the same issuer value embedded in tokens. If host and container network names differ, provide a network alias or equivalent routing rather than weakening exact issuer validation.

## Acceptance criteria for implementation

- A standards-compliant non-Keycloak OIDC test issuer can be configured without code changes.
- Login uses authorization code + PKCE, validates `state`/`nonce`, and uses secure server-managed sessions.
- API tests cover missing/invalid credentials and valid, expired, wrong-issuer, wrong-audience, and invalid-signature JWTs. Signing-key rotation and browser-flow integration tests remain follow-up coverage.
- Protected GraphQL operations enforce permission mappings server-side; unauthenticated and forbidden responses are distinct and stable.
- Logout invalidates the local session; same-origin checks protect logout and GraphQL BFF POSTs, server logs redact authorization/cookie headers, and health probes remain public.
- Local developer setup can start Keycloak through Compose and discover the `osbre` realm without modifying application code.
- Deployment documentation distinguishes operation-level permissions from the current shared-workspace data-access model and explains the limits of key-based evaluation redaction.
