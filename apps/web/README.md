# OSBRE Web Console

This is the Next.js App Router application in the OSBRE pnpm workspace. The UI is being scaffolded with shadcn/ui's Base Nova preset, Tailwind CSS v4, and the Vercel-derived design tokens in the repository-root `DESIGN.md`.

From the repository root:

```sh
pnpm dev:web
pnpm --filter @osbre/web build
pnpm --filter @osbre/web check
```

The app handles OIDC login and logout with Next.js Route Handlers. The dashboard route (`/`) requires a valid server-managed session and redirects signed-out visitors to `/sign-in`. Its same-origin `/graphql` Route Handler also requires a session, refreshes access tokens when needed, and forwards only the bearer token and GraphQL body to the configured API. Copy `.env.example` to `.env.local`; configuration and local Keycloak setup are documented in [`../../docs/authentication.md`](../../docs/authentication.md).
