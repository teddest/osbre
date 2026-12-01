import assert from "node:assert/strict";
import test from "node:test";
import { ApplicationError } from "../src/application/errors.js";
import { buildApp } from "../src/app.js";
import type { ApiServices } from "../src/schema.js";
import { EvaluationRuntimeError, QueryValidationError, type EvaluationResult } from "../src/core/index.js";

const version = {
  id: "version-1",
  rulesetId: "ruleset-1",
  version: 1,
  status: "published" as const,
  definition: { id: "ruleset-1", version: 1, operatorVersion: "v1", rules: [] },
};

const result: EvaluationResult = {
  evaluationId: "evaluation-1",
  rulesetId: "ruleset-1",
  rulesetVersion: 1,
  strategy: "reference",
  status: "completed",
  terminationReason: "quiescence",
  facts: [],
  commands: [],
  metrics: {
    activationCount: 0,
    firedRuleCount: 0,
    actionCount: 0,
    inputFactCount: 0,
    derivedFactCount: 0,
    retractedFactCount: 0,
    inferredFactCount: 0,
  },
  trace: [],
  queryResults: [],
};

const allPermissions = [
  "rulesets:read",
  "rulesets:write",
  "rulesets:publish",
  "rulesets:activate",
  "evaluations:run",
  "evaluations:read",
];

function authOptions(permissions = allPermissions) {
  return {
    authenticateToken: async (token: string) => {
      if (token !== "valid-test-token") throw new Error("invalid token");
      return { issuer: "https://issuer.example", subject: "test-user", tenantId: "tenant-a", permissions: new Set(permissions) };
    },
  };
}

function services(overrides: Partial<ApiServices> = {}): ApiServices {
  return {
    rulesets: {
      validate: () => [],
      createDraft: async () => ({ ...version, status: "draft" }),
      findRuleset: async () => ({ id: "ruleset-1", key: "pricing", name: "Pricing", description: null, activeVersionId: version.id, createdAt: new Date("2026-01-01T00:00:00.000Z") }),
      listRulesets: async () => ({ nodes: [{ id: "ruleset-1", key: "pricing", name: "Pricing", description: null, activeVersionId: version.id, createdAt: new Date("2026-01-01T00:00:00.000Z") }], pageInfo: { hasNextPage: false, endCursor: null } }),
      findVersion: async () => version,
      findLatestVersion: async () => version,
      createDraftVersion: async () => ({ ...version, status: "draft" }),
      publishVersion: async () => version,
      activateVersion: async () => ({ ...version, status: "active" }),
    } as unknown as ApiServices["rulesets"],
    evaluations: {
      evaluate: async () => result,
      preview: async () => result,
      findEvaluation: async () => ({ id: "evaluation-1", rulesetVersionId: version.id, status: "completed", result }),
    } as unknown as ApiServices["evaluations"],
    ...overrides,
  };
}

test("GraphQL exposes ruleset lifecycle and evaluation operations through services", async () => {
  const app = await buildApp({ logger: false, services: services(), ...authOptions() });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
      headers: { authorization: "Bearer valid-test-token" },
      payload: {
        query: `
          mutation($definition: JSON!, $input: CreateRulesetInput!, $evaluation: EvaluateInput!) {
            validateRuleset(definition: $definition) { valid issues { code } }
            createRuleset(input: $input) { id rulesetId version status }
            evaluate(input: $evaluation) { evaluationId status terminationReason strategy }
          }
        `,
        variables: {
          definition: version.definition,
          input: { key: "pricing", name: "Pricing", definition: version.definition },
          evaluation: { rulesetId: "ruleset-1", facts: [], evaluationId: "evaluation-1" },
        },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      data: {
        validateRuleset: { valid: true, issues: [] },
        createRuleset: { id: "version-1", rulesetId: "ruleset-1", version: 1, status: "draft" },
        evaluate: { evaluationId: "evaluation-1", status: "completed", terminationReason: "quiescence", strategy: "reference" },
      },
    });
  } finally {
    await app.close();
  }
});

test("GraphQL requires ruleset write permission and passes actor when deleting rulesets", async () => {
  let deleteInput: { tenantId?: string; rulesetId?: string; actor?: unknown } = {};
  const base = services();
  const app = await buildApp({
    logger: false,
    ...authOptions(),
    services: services({
      rulesets: {
        ...base.rulesets,
        deleteRuleset: async (tenantId: string, rulesetId: string, actor: unknown) => {
          deleteInput = { tenantId, rulesetId, actor };
        },
      } as ApiServices["rulesets"],
    }),
  });
  const readOnlyApp = await buildApp({ logger: false, services: services(), ...authOptions(["rulesets:read"]) });

  try {
    const deleted = await app.inject({
      method: "POST", url: "/graphql", headers: { authorization: "Bearer valid-test-token" },
      payload: { query: 'mutation { deleteRuleset(rulesetId: "ruleset-1") }' },
    });
    assert.deepEqual(deleted.json().data, { deleteRuleset: true });
    assert.deepEqual(deleteInput, {
      tenantId: "tenant-a",
      rulesetId: "ruleset-1",
      actor: { issuer: "https://issuer.example", subject: "test-user" },
    });

    const forbidden = await readOnlyApp.inject({
      method: "POST", url: "/graphql", headers: { authorization: "Bearer valid-test-token" },
      payload: { query: 'mutation { deleteRuleset(rulesetId: "ruleset-1") }' },
    });
    assert.equal(forbidden.json().errors[0].extensions.code, "FORBIDDEN");
  } finally {
    await app.close();
    await readOnlyApp.close();
  }
});

test("GraphQL renames display names within the authorized tenant", async () => {
  const base = services();
  let renameInput: { tenantId?: string; rulesetId?: string; name?: string; actor?: unknown } = {};
  const app = await buildApp({
    logger: false,
    ...authOptions(),
    services: services({
      rulesets: {
        ...base.rulesets,
        renameRuleset: async (tenantId: string, rulesetId: string, name: string, actor: unknown) => {
          renameInput = { tenantId, rulesetId, name, actor };
          if (name === "Conflict") throw new ApplicationError("RULESET_NAME_CONFLICT", "Display name is already in use");
        },
      } as ApiServices["rulesets"],
    }),
  });
  try {
    const response = await app.inject({
      method: "POST", url: "/graphql", headers: { authorization: "Bearer valid-test-token" },
      payload: { query: 'mutation { renameRuleset(rulesetId: "ruleset-1", name: "New display name") }' },
    });
    assert.deepEqual(response.json().data, { renameRuleset: true });
    assert.deepEqual(renameInput, {
      tenantId: "tenant-a",
      rulesetId: "ruleset-1",
      name: "New display name",
      actor: { issuer: "https://issuer.example", subject: "test-user" },
    });
    const conflict = await app.inject({
      method: "POST", url: "/graphql", headers: { authorization: "Bearer valid-test-token" },
      payload: { query: 'mutation { renameRuleset(rulesetId: "ruleset-1", name: "Conflict") }' },
    });
    assert.equal(conflict.json().errors[0].extensions.code, "RULESET_NAME_CONFLICT");
  } finally {
    await app.close();
  }
});

test("GraphQL passes authenticated identity to ruleset and evaluation services", async () => {
  let rulesetActor: unknown;
  let evaluationActor: unknown;
  let rulesetTenantId: unknown;
  let evaluationTenantId: unknown;
  let evaluationQueries: unknown;
  const base = services();
  const app = await buildApp({
    logger: false,
    ...authOptions(),
    services: services({
      rulesets: {
        ...base.rulesets,
        createDraft: async (tenantId: unknown, _input: unknown, actor: unknown) => {
          rulesetTenantId = tenantId;
          rulesetActor = actor;
          return { ...version, status: "draft" };
        },
      } as ApiServices["rulesets"],
      evaluations: {
        ...base.evaluations,
        evaluate: async (input: { actor?: unknown; tenantId?: unknown; queries?: unknown }) => {
          evaluationTenantId = input.tenantId;
          evaluationActor = input.actor;
          evaluationQueries = input.queries;
          return result;
        },
      } as ApiServices["evaluations"],
    }),
  });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
      headers: { authorization: "Bearer valid-test-token" },
      payload: {
        query: `mutation($input: CreateRulesetInput!, $evaluation: EvaluateInput!) {
          createRuleset(input: $input) { id }
          evaluate(input: $evaluation) { evaluationId }
        }`,
        variables: {
          input: { key: "pricing", name: "Pricing", definition: version.definition },
          evaluation: { rulesetId: "ruleset-1", facts: [], queries: [{ name: "eligible", parameters: { id: "customer-1" } }] },
        },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(rulesetActor, { issuer: "https://issuer.example", subject: "test-user" });
    assert.deepEqual(evaluationActor, rulesetActor);
    assert.equal(rulesetTenantId, "tenant-a");
    assert.equal(evaluationTenantId, "tenant-a");
    assert.deepEqual(evaluationQueries, [{ name: "eligible", parameters: { id: "customer-1" } }]);
  } finally {
    await app.close();
  }
});

test("GraphQL previews an unsaved ruleset definition", async () => {
  const app = await buildApp({ logger: false, services: services(), ...authOptions() });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
      headers: { authorization: "Bearer valid-test-token" },
      payload: {
        query: `mutation($definition: JSON!, $facts: JSON!) {
          previewRuleset(definition: $definition, facts: $facts) { status commands }
        }`,
        variables: { definition: version.definition, facts: [] },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().data.previewRuleset, { status: "completed", commands: [] });
  } finally {
    await app.close();
  }
});

test("GraphQL exposes cursor-paginated rulesets", async () => {
  const app = await buildApp({ logger: false, services: services(), ...authOptions() });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
      headers: { authorization: "Bearer valid-test-token" },
      payload: { query: "{ rulesets(first: 10, search: \"pricing\") { nodes { id key createdAt } pageInfo { hasNextPage endCursor } } }" },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().data.rulesets, {
      nodes: [{ id: "ruleset-1", key: "pricing", createdAt: "2026-01-01T00:00:00.000Z" }],
      pageInfo: { hasNextPage: false, endCursor: null },
    });
  } finally {
    await app.close();
  }
});

test("GraphQL returns active and latest versions in ruleset details", async () => {
  const app = await buildApp({ logger: false, services: services(), ...authOptions() });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
      headers: { authorization: "Bearer valid-test-token" },
      payload: {
        query: `query($id: ID!) {
          ruleset(id: $id) {
            id key activeVersionId
            activeVersion { id version status }
            latestVersion { id version status definition }
          }
        }`,
        variables: { id: "ruleset-1" },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().data.ruleset, {
      id: "ruleset-1",
      key: "pricing",
      activeVersionId: "version-1",
      activeVersion: { id: "version-1", version: 1, status: "published" },
      latestVersion: { id: "version-1", version: 1, status: "published", definition: version.definition },
    });
  } finally {
    await app.close();
  }
});

test("GraphQL denies unauthenticated requests and principals without permissions", async () => {
  const unauthenticatedApp = await buildApp({ logger: false, services: services(), ...authOptions() });
  const forbiddenApp = await buildApp({ logger: false, services: services(), ...authOptions(["rulesets:read"]) });

  try {
    const missingToken = await unauthenticatedApp.inject({
      method: "POST",
      url: "/graphql",
      payload: { query: "{ rulesets { nodes { id } } }" },
    });
    assert.equal(missingToken.json().errors[0].extensions.code, "UNAUTHENTICATED");

    const badToken = await unauthenticatedApp.inject({
      method: "POST",
      url: "/graphql",
      headers: { authorization: "Bearer invalid-token" },
      payload: { query: "{ rulesets { nodes { id } } }" },
    });
    assert.equal(badToken.json().errors[0].extensions.code, "UNAUTHENTICATED");

    const forbidden = await forbiddenApp.inject({
      method: "POST",
      url: "/graphql",
      headers: { authorization: "Bearer valid-test-token" },
      payload: { query: 'mutation { publishRulesetVersion(versionId: "version-1") { id } }' },
    });
    assert.equal(forbidden.json().errors[0].extensions.code, "FORBIDDEN");
  } finally {
    await unauthenticatedApp.close();
    await forbiddenApp.close();
  }
});

test("GraphQL returns stable codes for invalid query requests and inferred fact retractions", async () => {
  const base = services();
  const app = await buildApp({
    logger: false,
    ...authOptions(),
    services: services({
      evaluations: {
        ...base.evaluations,
        evaluate: async (input: { queries?: unknown[] }) => {
          if (input.queries?.length) throw new QueryValidationError("Query 'unknown' is not declared");
          throw new EvaluationRuntimeError();
        },
      } as ApiServices["evaluations"],
    }),
  });
  try {
    const invalidQuery = await app.inject({
      method: "POST", url: "/graphql", headers: { authorization: "Bearer valid-test-token" },
      payload: { query: "mutation($input: EvaluateInput!) { evaluate(input: $input) { status } }", variables: { input: { rulesetId: "ruleset-1", facts: [], queries: [{ name: "unknown" }] } } },
    });
    assert.equal(invalidQuery.json().errors[0].extensions.code, "INVALID_QUERY_REQUEST");
    const retractInferred = await app.inject({
      method: "POST", url: "/graphql", headers: { authorization: "Bearer valid-test-token" },
      payload: { query: "mutation($input: EvaluateInput!) { evaluate(input: $input) { status } }", variables: { input: { rulesetId: "ruleset-1", facts: [] } } },
    });
    assert.equal(retractInferred.json().errors[0].extensions.code, "INFERRED_FACT_RETRACTION");
  } finally {
    await app.close();
  }
});

test("GraphQL maps application errors to stable extensions", async () => {
  const app = await buildApp({
    logger: false,
    ...authOptions(),
    services: services({
      rulesets: {
        ...services().rulesets,
        publishVersion: async () => {
          throw new ApplicationError("RULESET_VERSION_NOT_PUBLISHABLE", "Version is already published");
        },
      } as ApiServices["rulesets"],
    }),
  });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
      headers: { authorization: "Bearer valid-test-token" },
      payload: { query: "mutation { publishRulesetVersion(versionId: \"version-1\") { id } }" },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().errors[0].extensions.code, "RULESET_VERSION_NOT_PUBLISHABLE");
  } finally {
    await app.close();
  }
});
