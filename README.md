# OSBRE

> **Status: Beta / work in progress.** OSBRE is under active development; APIs, rule-definition formats, and console workflows may change. Treat it as an early-stage project, not a stable production release.

OSBRE (Open Source Business Rules Engine) helps teams move operational decisions out of application code and into explicit, versioned business rules. Applications submit facts to OSBRE and receive decisions, commands, derived facts, query results, and an explanation of how the rules reached them.

The project includes a GraphQL API and an authenticated Next.js console. Rules are data-only JSON—not embedded scripts—so definitions can be validated, versioned, reviewed, and evaluated consistently. OSBRE is designed for stateless evaluations: each request uses one selected ruleset version and its own facts; working memory does not persist between requests.

## What it does

- **Model business decisions:** Define fact patterns, joins, comparisons, nested conditions, and actions in the JSON rules AST, or author tabular decisions with the visual decision-table editor.
- **Infer facts with justification:** Rules can assert durable evaluation facts or infer logical conclusions. Inferred facts carry activation provenance, can support chained inference, and are withdrawn when their grounded support disappears.
- **Query evaluation results:** Declare named, parameterized, read-only queries to retrieve matching asserted or inferred facts after inference completes.
- **Explain outcomes:** Inspect emitted commands, final working memory, query bindings, metrics, and ordered evaluation traces.
- **Manage changes safely:** Validate drafts, publish immutable ruleset versions, activate a selected version, and run tenant-scoped evaluations through GraphQL or the console.
- **Protect evaluation data:** OIDC authentication, tenant isolation, operation permissions, actor attribution, and configurable evaluation-data redaction are built in.

OSBRE does not execute user-provided code or maintain long-lived rule-engine sessions. Inference and queries are bounded to a single evaluation.

## Local development

### Requirements

- Node.js 20.9+
- pnpm 10+
- Docker Desktop or Docker Engine with Docker Compose v2 running
- Local ports available: `3000` (console), `5000` (API), `5432` (PostgreSQL), `6379` (Redis), and `8080` (Keycloak)

### Start the whole stack

From the repository root, run:

```sh
pnpm dev
```

On first run, this command installs workspace dependencies if needed, creates `.env` and `apps/web/.env.local` when missing, starts PostgreSQL, Redis, and Keycloak, waits for the services, applies database migrations, seeds example business rules, then runs the API and web console. If an env file already exists, the launcher only adds missing example settings; it does not overwrite existing values. Review those files if you have custom local configuration.

- **Console:** `http://localhost:3000` — signed-out visits go to `/sign-in`; browse seeded examples and create rulesets from the authenticated dashboard.
- **GraphQL API:** `http://localhost:5000/graphql`; health probes are at `/livez` and `/readyz`.
- **Keycloak admin console:** `http://localhost:8080` — bootstrap admin `admin` / `admin` in the `master` realm.
- **OSBRE app login:** use realm `osbre`, username `admin`, password `admin`; this seeded user has the `osbre-admin` role and belongs to the `local` tenant.
- **Additional local users:** assign the Keycloak user attribute `tenant_id=local` and an OSBRE role, then sign in again. See [Assigning local users to a tenant](docs/authentication.md#assigning-local-users-to-a-tenant).

The Keycloak clients (`osbre-web` and `osbre-api`), realm roles, and local sign-in user are imported from [`infra/keycloak/realm-import.json`](infra/keycloak/realm-import.json). All listed credentials are local-development-only. To use another issuer locally, set the matching OIDC values in `.env` and `apps/web/.env.local`; the app uses those configured values (the full local stack still starts Keycloak). See [`docs/authentication.md`](docs/authentication.md#configure-another-oidc-provider) for the provider setup checklist.

Press **Ctrl+C** to stop the apps and local containers. PostgreSQL data is stored in a named Docker volume and survives container removal. Keycloak realm data lives in its disposable container; after `pnpm local:down`, the realm fixture is imported again on the next `pnpm dev`.

If you only want to remove containers manually, run `pnpm local:down`. To re-import the Keycloak fixture while leaving other services running, run `docker compose rm -sf keycloak && pnpm identity:up`.

## Workspace commands

```sh
pnpm dev                 # dependencies + migrations + API and web app
pnpm dev:apps            # API and web app only (dependencies must already be up)
pnpm dev:api             # API only
pnpm dev:web             # web app only
pnpm build               # build each workspace package
pnpm test                # API core/unit coverage and web TypeScript check
pnpm test:integration    # API persistence tests (requires PostgreSQL)
pnpm test:e2e            # local-stack browser smoke test (requires E2E_USERNAME/E2E_PASSWORD)
pnpm db:up               # start PostgreSQL
pnpm db:migrate           # apply API migrations
pnpm seed:demo            # idempotently seed missing demo rulesets
pnpm seed:demo:reset-local # destructively reset the local tenant's rules/evaluations, then reseed
pnpm evaluations:prune    # delete evaluations past EVALUATION_RETENTION_DAYS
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

### Isolated audit sandbox

The audit sandbox is separate from `compose.yaml`; it does not start the development services. Build its image and run a command against the committed source snapshot:

```sh
node scripts/audit-sandbox.mjs build
node scripts/audit-sandbox.mjs run -- node --version
```

The image uses a pinned Node base image and its build context contains only the files under `audit/`. At runtime, the launcher stages committed `HEAD` outside the repository, excluding environment files, common credential/key files, local databases, generated output, and dependencies. Uncommitted and untracked files are not included. The container receives the snapshot read-only, runs as a non-root user with a cleared allowlisted environment, no network, no Docker socket, a read-only root filesystem, dropped capabilities, and bounded CPU, memory, processes, file sizes, scratch space, and runtime. Scratch is ephemeral; only command output is returned to the terminal.

The sandbox does not install dependencies or include the host's `node_modules`. Do not mount host credentials or host-built dependencies into it. Runtime checks that need dependencies require a separately prepared, trusted, Linux-compatible offline bundle; otherwise use the sandbox for source-only checks. Docker shares the host kernel, so use a dedicated VM for workloads requiring a stronger isolation boundary.

### Included examples

The local `local` tenant is seeded with active rulesets that demonstrate inference, queries, joins, thresholds, and multi-stage decisions:

- **Customer loyalty pricing:** infer tier-based discount entitlements, emit discount commands from those conclusions, and query entitlements by customer.
- **Order shipping:** infer standard shipping quotes at the 75 threshold, emit rate commands, and query quotes by order.
- **Expense approvals:** infer approval routes, auto-approve below 1,000, and route amounts from 1,000 to executives at 5,000+; query routes by expense.
- **Multi-factor order fulfillment:** join order, customer, inventory, and fraud facts; infer priority fulfillment or create a backorder, and query ready orders.
- **Loan underwriting:** evaluate linked application, applicant, credit, identity, loan product, and fraud facts; issue approve/decline/review outcomes and query decisions.
- **Customer eligibility:** chain inferred eligibility and discount facts, retract conclusions when asserted support is removed, and query discounts by customer.
- **HCP education omnichannel:** queue approved professional-education recommendations only when identity, specialty, purpose-specific permission, preferred channel, and suppression checks pass. See the [synthetic facts and ruleset](examples/hcp-education-omnichannel/).
- **Shipping rates and expense routing decision tables:** select row-based commands using prioritized region/subtotal and approval-amount thresholds. See the [native table definitions and sample inputs](examples/decision-tables/).

See the [valid and invalid rule-AST input fixtures](examples/demo-rules/loan-underwriting/) and the [inference/query artifacts](examples/inference-and-query/).

`pnpm seed:demo` safely adds any missing examples to an existing local database. Valid and invalid fact fixtures for each seed are in [`examples/demo-rules`](examples/demo-rules). The [inference and query example](examples/inference-and-query) demonstrates chained conclusions, support retraction, and a parameterized query. [Native decision-table examples](examples/decision-tables) include table definitions and runnable fact arrays. The [HCP omnichannel example](examples/hcp-education-omnichannel/) uses synthetic professional data and includes a suppression scenario. `pnpm seed:demo:reset-local` removes all rulesets and linked evaluation records for tenant `local`, preserves audit events, then reseeds the demos; this destructive reset requires explicit use. OIDC authentication, operation-level permissions, and tenant isolation are enforced. Tenant identity comes from the required configured claim in the verified access token; all ruleset, version, evaluation, and audit persistence operations are tenant-scoped. Existing data is migrated into the `local` tenant. Operators must provision each production tenant in the database and ensure the identity provider issues the matching tenant claim only to its members. Permissions are currently shared within a tenant (there is no per-user ownership). Audit events and evaluation records include actor attribution, and evaluation data is key-redacted before response and persistence. Before deployment, review deployment configuration and set domain-specific `EVALUATION_REDACT_KEYS`.

## API

The API implementation, tests, migrations, and GraphQL examples live in [`apps/api`](apps/api/README.md). It provides a pure TypeScript reference evaluator, lifecycle and evaluation services, PostgreSQL persistence, GraphQL operations, and operational health probes.

`pnpm test` runs the API's pure-core coverage check (100% lines, statements, and functions; at least 95% branches) and unit tests without requiring PostgreSQL. Run `pnpm test:integration` with PostgreSQL running to verify lifecycle transactions, audit behavior, and persistence of evaluation results and traces.

For a browser-level evaluation smoke test, install Playwright's Chromium once with `pnpm --filter @osbre/web exec playwright install chromium`, then set `E2E_USERNAME` and `E2E_PASSWORD` to a local Keycloak test account and run `pnpm test:e2e`. The runner starts PostgreSQL, Redis, and Keycloak, applies migrations, seeds demo rules, and starts the API/web apps as needed. It signs in through the local `osbre` realm, evaluates both loan-underwriting fixtures, and reads the saved evaluation records back through the authenticated GraphQL BFF. The local Keycloak `admin` / `admin` account is development-only; never use these credentials outside local development. Containers are left running after the tests, matching `pnpm dev` behavior. If an existing Keycloak container predates the current realm fixture and the test account is missing, recreate the disposable identity container with `docker compose rm -sf keycloak && pnpm identity:up`; this resets local Keycloak users and realm data but leaves PostgreSQL data intact.

## UI design system

Follow [`DESIGN.md`](DESIGN.md) for the Vercel-derived visual system. The Next.js app uses Tailwind CSS v4, shadcn/ui primitives, Geist fonts, and the exported design tokens in `apps/web/src/app/globals.css`.
