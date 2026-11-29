import assert from "node:assert/strict";
import test from "node:test";
import { ApplicationError } from "../src/application/errors.js";
import { buildApp } from "../src/app.js";
import type { ApiServices } from "../src/schema.js";
import type { EvaluationResult } from "../src/core/index.js";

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
  },
  trace: [],
};

function services(overrides: Partial<ApiServices> = {}): ApiServices {
  return {
    rulesets: {
      validate: () => [],
      createDraft: async () => ({ ...version, status: "draft" }),
      findRuleset: async () => ({ id: "ruleset-1", key: "pricing", name: "Pricing", description: null, activeVersionId: version.id, createdAt: new Date("2026-01-01T00:00:00.000Z") }),
      listRulesets: async () => ({ nodes: [{ id: "ruleset-1", key: "pricing", name: "Pricing", description: null, activeVersionId: version.id, createdAt: new Date("2026-01-01T00:00:00.000Z") }], pageInfo: { hasNextPage: false, endCursor: null } }),
      findVersion: async () => version,
      createDraftVersion: async () => ({ ...version, status: "draft" }),
      publishVersion: async () => version,
      activateVersion: async () => ({ ...version, status: "active" }),
    } as unknown as ApiServices["rulesets"],
    evaluations: {
      evaluate: async () => result,
      findEvaluation: async () => ({ id: "evaluation-1", rulesetVersionId: version.id, status: "completed", result }),
    } as unknown as ApiServices["evaluations"],
    ...overrides,
  };
}

test("GraphQL exposes ruleset lifecycle and evaluation operations through services", async () => {
  const app = await buildApp({ logger: false, services: services() });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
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

test("GraphQL exposes cursor-paginated rulesets", async () => {
  const app = await buildApp({ logger: false, services: services() });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/graphql",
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

test("GraphQL maps application errors to stable extensions", async () => {
  const app = await buildApp({
    logger: false,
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
      payload: { query: "mutation { publishRulesetVersion(versionId: \"version-1\") { id } }" },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().errors[0].extensions.code, "RULESET_VERSION_NOT_PUBLISHABLE");
  } finally {
    await app.close();
  }
});
