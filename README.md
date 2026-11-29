# OSBRE

OSBRE is a pnpm workspace containing the GraphQL API and a Next.js console scaffold.

## Requirements

- Node.js 20.9+
- pnpm 10+
- Docker and Docker Compose (for PostgreSQL-backed API development)

## Quick start

```sh
pnpm install
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local
pnpm db:up
pnpm db:migrate
pnpm dev
```

- API: `http://localhost:5000` (`/graphql`, `/livez`, `/readyz`)
- Web console: `http://localhost:3000`
- The web app proxies its same-origin `/graphql` requests to the API. Set `OSBRE_API_URL` in `apps/web/.env.local` to use a different API origin.

## Workspace commands

```sh
pnpm dev                 # API and web app
pnpm dev:api             # API only
pnpm dev:web             # web app only
pnpm build               # build each workspace package
pnpm test                # API core/unit coverage and web TypeScript check
pnpm test:integration    # API persistence tests (requires PostgreSQL)
pnpm db:up               # start PostgreSQL
pnpm db:migrate           # apply API migrations
pnpm db:studio            # open Drizzle Studio
```

The API package remains independently addressable with pnpm filters, for example:

```sh
pnpm --filter @osbre/api build
pnpm --filter @osbre/web build
```

The Next.js UI is an initial overview shell, not a completed ruleset client. Its Rulesets and Evaluations sections are placeholders until GraphQL-backed workflows are implemented. Keep it in a local or otherwise trusted environment; do not expose lifecycle operations publicly until API authorization and trace redaction are in place.

## API

The API implementation, tests, migrations, and GraphQL examples live in [`apps/api`](apps/api/README.md). It provides a pure TypeScript reference evaluator, lifecycle and evaluation services, PostgreSQL persistence, GraphQL operations, and operational health probes.

`pnpm test` runs the API's 100% pure-core coverage check and unit tests without requiring PostgreSQL. Run `pnpm test:integration` with PostgreSQL running to verify persistence and transactional audit behavior.

## UI design system

Follow [`DESIGN.md`](DESIGN.md) for the Vercel-derived visual system. The Next.js app uses Tailwind CSS v4, shadcn/ui primitives, Geist fonts, and the exported design tokens in `apps/web/src/app/globals.css`.
