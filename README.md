# OSBRE API

GraphQL-first API foundation for the Open Source Business Rules Engine (OSBRE).

## Requirements

- Node.js 20+
- pnpm 10+

## Development

```sh
pnpm install
pnpm test
pnpm build
pnpm dev
```

The development server listens on `http://localhost:3000` by default. Set `HOST` and
`PORT` to override the bind address.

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

The API currently contains only the transport foundation and metadata query. Rule authoring,
evaluation, persistence, and shared application services will be added behind this adapter.
