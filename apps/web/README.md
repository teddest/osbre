# OSBRE Web Console

This is the Next.js App Router application in the OSBRE pnpm workspace. The UI is being scaffolded with shadcn/ui's Base Nova preset, Tailwind CSS v4, and the Vercel-derived design tokens in the repository-root `DESIGN.md`.

From the repository root:

```sh
pnpm dev:web
pnpm --filter @osbre/web build
pnpm --filter @osbre/web check
```

The app uses Next.js's same-origin `/graphql` rewrite to proxy requests to the API. Copy `.env.example` to `.env.local` to set `OSBRE_API_URL`; the default target is `http://localhost:5000`.
