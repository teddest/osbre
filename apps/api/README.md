# OSBRE API

GraphQL-first API foundation for the Open Source Business Rules Engine (OSBRE).

## Requirements

- Node.js 20+
- pnpm 10+
- Docker and Docker Compose

## Development

Run workspace-level commands from the repository root (see the root README). For API-only tasks, use pnpm filters such as:

```sh
pnpm --filter @osbre/api dev
pnpm --filter @osbre/api build
pnpm --filter @osbre/api test
pnpm --filter @osbre/api test:integration
pnpm --filter @osbre/api seed:demo
pnpm --filter @osbre/api seed:demo:reset-local
```

The development server listens on `http://localhost:5000` by default. Set `HOST` and
`PORT` to override the bind address. PostgreSQL runs in Docker and persists data in the
`osbre-postgres-data` volume.

Useful database commands:

```sh
pnpm db:logs
pnpm db:studio
pnpm db:down
```

The Docker daemon must be running before `pnpm db:up`. Drizzle migrations are committed
under `drizzle/`; after changing `src/db/schema.ts`, generate a migration with
`pnpm db:generate` and apply it with `pnpm db:migrate`.

With PostgreSQL running and `DATABASE_URL` configured, run the repository integration tests:

```sh
pnpm test:integration
```

The initial schema includes rulesets, immutable ruleset versions, evaluation records, and
audit events. The API's readiness probe checks PostgreSQL with `SELECT 1`. `seed:demo` idempotently
adds active examples for customer loyalty pricing, shipping eligibility, expense approvals,
multi-factor order fulfillment, loan underwriting, customer eligibility inference/query, an
HCP education omnichannel recommendation, and two native decision tables for shipping rates
and expense routing. Rule-AST examples use grounded
inference, chained actions, and parameterized queries. `pnpm dev` runs the non-destructive seed after
migrations. The explicit `seed:demo:reset-local` command removes every ruleset and linked
evaluation for tenant `local`, preserves audit records, then reseeds; use only when that
local tenant data can be discarded. Valid and invalid fact fixtures are documented under
[`../../examples/demo-rules`](../../examples/demo-rules), [`../../examples/decision-tables`](../../examples/decision-tables), and [`../../examples/hcp-education-omnichannel`](../../examples/hcp-education-omnichannel).

## Core evaluator

The reference evaluator is a pure TypeScript module under `src/core/`. It validates a
versioned data-only rule AST and implements deterministic match-resolve-act execution,
commands, derived facts, retractions, structured traces, and safety limits. Native v1
decision tables bind one fact type, compare input columns with row cells, and emit row
commands. They support `first` and `collect` hit policies and compile into the same
validated rule AST for preview and persisted evaluation. Rules can also infer logically
supported facts, track grounded provenance, and execute bounded named queries against the
final working memory. `pnpm test:coverage` enforces 100% lines, statements, and functions
and at least 95% branch coverage for the pure core evaluator. Type-only declarations are
excluded from runtime coverage.

Application orchestration lives under `src/application/`. `RulesetService` handles draft,
validation, publication, activation, rollback, and audit events. `EvaluationService` selects
an active or explicit immutable version, runs the reference evaluator, and persists completed
or failed evaluations through repository ports. `DrizzleRulePersistence` provides the
PostgreSQL adapter.

## Dependency policy

The project uses exact dependency versions and configures pnpm to wait 72 hours before
installing newly published package versions. This reduces exposure to packages that are
published and quickly replaced or compromised. The policy is configured in `.npmrc` and
recorded in `pnpm-lock.yaml`.

## Initial endpoints

- `GET /livez` — process liveness probe; always returns `200` while the server is running.
- `GET /readyz` — readiness probe; returns `200` when dependencies are ready and `503` otherwise.
- `POST /graphql` — initial GraphQL endpoint.
- `GET /graphiql` — GraphiQL browser interface in non-production environments.

The GraphQL API exposes transport metadata plus ruleset validation, draft creation,
publication, activation, and reference evaluation operations through the application services.
See [`docs/graphql-examples.md`](docs/graphql-examples.md) for complete queries, mutations,
variables, and error responses.

## Authentication

The API requires OIDC issuer, audience, and `OIDC_TENANT_CLAIM` configuration at startup. It
validates bearer JWTs against discovered JWKS keys, maps configured scope/group claims to OSBRE
permissions, and derives one tenant ID from the configured claim. Missing or malformed tenant
claims fail authentication. `/livez` and `/readyz` remain public. GraphQL failures use stable
`UNAUTHENTICATED` and `FORBIDDEN` error codes. Evaluation data is redacted using default and
configured property names, and evaluation retention is enforced by periodically scheduling
`pnpm evaluations:prune` with `EVALUATION_RETENTION_DAYS` set.

Authentication enforces operation-level permissions and tenant scoping. Rulesets, versions,
evaluations, and audit events carry tenant IDs, and each repository operation filters by the
verified tenant context. The migration assigns existing rows to the `local` tenant; production
operators must provision tenant IDs and ensure the identity provider issues them only to members.
Permissions are shared by all users inside a tenant. Audit events and evaluation records persist
actor identity; evaluation data is recursively redacted by configured property names before response
and persistence. See [`../../docs/authentication.md`](../../docs/authentication.md).
