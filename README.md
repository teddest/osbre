# OSBRE

OSBRE is a pnpm workspace containing the GraphQL API and a Next.js console scaffold.

## Requirements

- Node.js 20.9+
- pnpm 10+
- Docker and Docker Compose (for PostgreSQL and local Keycloak development)

## Quick start

Start everything with one command:

```sh
pnpm dev
```

The launcher installs workspace dependencies if needed, creates missing local env files (or adds only missing defaults without overwriting existing values), starts PostgreSQL, Redis, and Keycloak, waits for readiness, applies database migrations, and runs the API and web console together. Press **Ctrl+C** to stop the apps and local containers.

- API: `http://localhost:5000` (`/graphql`, `/livez`, `/readyz`)
- Web console: `http://localhost:3000` (signed-out visitors land on the sign-in page; the dashboard requires an authenticated session)
- Local Keycloak admin console: `http://localhost:8080` (master admin `admin` / `admin`); the OSBRE app realm is seeded with an `admin` user (`admin` / `admin`, `osbre-admin` role) for local sign-in. These credentials are development-only; see [`docs/authentication.md`](docs/authentication.md).
- Use `pnpm local:down` to stop/remove containers manually after an interrupted run. PostgreSQL data remains in its Docker volume.

## Workspace commands

```sh
pnpm dev                 # dependencies + migrations + API and web app
pnpm dev:apps            # API and web app only (dependencies must already be up)
pnpm dev:api             # API only
pnpm dev:web             # web app only
pnpm build               # build each workspace package
pnpm test                # API core/unit coverage and web TypeScript check
pnpm test:integration    # API persistence tests (requires PostgreSQL)
pnpm db:up               # start PostgreSQL
pnpm db:migrate           # apply API migrations
pnpm db:studio            # open Drizzle Studio
pnpm identity:up          # start local Keycloak
pnpm identity:down        # stop local Keycloak and Redis
pnpm identity:logs        # follow identity/session-store logs
pnpm local:down           # stop/remove all local containers (keep database volume)
```

The API package remains independently addressable with pnpm filters, for example:

```sh
pnpm --filter @osbre/api build
pnpm --filter @osbre/web build
```

The Next.js UI is an initial overview shell, not a completed ruleset client. Its Rulesets and Evaluations sections are placeholders until GraphQL-backed workflows are implemented. OIDC authentication and operation-level permissions are enforced, but review deployment configuration, audit actor attribution, trace redaction, and data-level authorization before exposing the service publicly.

## API

The API implementation, tests, migrations, and GraphQL examples live in [`apps/api`](apps/api/README.md). It provides a pure TypeScript reference evaluator, lifecycle and evaluation services, PostgreSQL persistence, GraphQL operations, and operational health probes.

`pnpm test` runs the API's 100% pure-core coverage check and unit tests without requiring PostgreSQL. Run `pnpm test:integration` with PostgreSQL running to verify persistence and transactional audit behavior.

## UI design system

Follow [`DESIGN.md`](DESIGN.md) for the Vercel-derived visual system. The Next.js app uses Tailwind CSS v4, shadcn/ui primitives, Geist fonts, and the exported design tokens in `apps/web/src/app/globals.css`.
