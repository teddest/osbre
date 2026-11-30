# OSBRE Web Console

This is the Next.js App Router application in the OSBRE pnpm workspace. The console uses shadcn/ui's Base Nova preset, Tailwind CSS v4, and the Vercel-derived design tokens in the repository-root `DESIGN.md`. Authenticated users can browse/search rulesets, open version details, and validate or create draft definitions at `/rulesets`. The `/evaluations` workspace runs facts against active immutable versions and displays persisted results, metrics, commands, final facts, and the full execution trace.

From the repository root, use `pnpm dev` to start the complete local stack. `pnpm dev:web` starts only Next.js and requires the API, Keycloak, Redis, and local env files to be configured and running already. Build/check commands:

```sh
pnpm --filter @osbre/web build
pnpm --filter @osbre/web check
```

The app handles OIDC login and logout with Next.js Route Handlers. The dashboard route (`/`) requires a valid server-managed session and redirects signed-out visitors to `/sign-in`. Its same-origin `/graphql` Route Handler also requires a session, refreshes access tokens when needed, and forwards only the bearer token and GraphQL body to the configured API. Copy `.env.example` to `.env.local`; configuration, local Keycloak setup, and other-provider OIDC setup are documented in [`../../docs/authentication.md`](../../docs/authentication.md#configure-another-oidc-provider).
