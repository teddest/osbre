import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.js";

test("GET /livez reports that the process is alive", async () => {
  const app = await buildApp({ logger: false });

  try {
    const response = await app.inject({ method: "GET", url: "/livez" });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: "ok" });
  } finally {
    await app.close();
  }
});

test("GET /readyz returns 503 when dependencies are unavailable", async () => {
  const app = await buildApp({ logger: false, readinessCheck: () => false });

  try {
    const response = await app.inject({ method: "GET", url: "/readyz" });

    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { status: "not_ready" });
  } finally {
    await app.close();
  }
});

test("GraphiQL is available in non-production environments", async () => {
  const app = await buildApp({ logger: false });

  try {
    const response = await app.inject({ method: "GET", url: "/graphiql" });

    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] ?? "", /text\/html/);
    assert.match(response.body, /GraphiQL/);
  } finally {
    await app.close();
  }
});

test("GraphQL rejects aliased list work above the aggregate cost limit before resolver execution", async () => {
  const app = await buildApp({ logger: false });

  try {
    const aliases = Array.from({ length: 51 }, (_, index) => `ruleset${index}: rulesets(first: 100) { nodes { id } }`).join(" ");
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
      payload: { query: `query CostLimit { ${aliases} }` },
    });

    assert.equal(response.statusCode, 200);
    assert.ok(response.json().errors.some((error: { extensions?: { code?: string } }) => error.extensions?.code === "QUERY_COST_LIMIT"));
  } finally {
    await app.close();
  }
});

test("GraphQL exposes the initial API metadata", async () => {
  const app = await buildApp({ logger: false });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
      payload: { query: "{ api { name version } health { status } }" },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      data: {
        api: { name: "osbre-api", version: "0.1.0" },
        health: { status: "ok" },
      },
    });
  } finally {
    await app.close();
  }
});
