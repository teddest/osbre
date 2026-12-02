import { GraphQLError, GraphQLScalarType, Kind, type ValueNode } from "graphql";
import type { MercuriusContext } from "mercurius";
import { EvaluationService } from "./application/evaluation-service.js";
import { ApplicationError } from "./application/errors.js";
import { RulesetService } from "./application/ruleset-service.js";
import { DecisionTableValidationError, EvaluationInputLimitError, EvaluationRuntimeError, QueryValidationError, RuleValidationError } from "./core/index.js";
import type { EvaluationLimits, Fact, JsonValue, TraceMode } from "./core/index.js";
import type { Principal } from "./auth/oidc.js";
import type { AuditActor } from "./application/ports.js";

export interface ApiServices {
  rulesets: RulesetService;
  evaluations: EvaluationService;
}

const parseJsonLiteral = (ast: ValueNode): JsonValue => {
  switch (ast.kind) {
    case Kind.NULL:
      return null;
    case Kind.BOOLEAN:
      return ast.value;
    case Kind.INT:
      return Number.parseInt(ast.value, 10);
    case Kind.FLOAT:
      return Number.parseFloat(ast.value);
    case Kind.STRING:
    case Kind.ENUM:
      return ast.value;
    case Kind.LIST:
      return ast.values.map(parseJsonLiteral);
    case Kind.OBJECT:
      return Object.fromEntries(ast.fields.map((field) => [field.name.value, parseJsonLiteral(field.value)]));
    default:
      throw new GraphQLError("JSON values must be literals");
  }
};

const jsonScalar = new GraphQLScalarType({
  name: "JSON",
  description: "A JSON-compatible value",
  serialize: (value) => value as JsonValue,
  parseValue: (value) => value as JsonValue,
  parseLiteral: parseJsonLiteral,
});

export const schema = `
scalar JSON

type ApiInfo {
  name: String!
  version: String!
}

type Health {
  status: String!
}

type Ruleset {
  id: ID!
  key: String!
  name: String!
  description: String
  activeVersionId: ID
  activeVersion: RulesetVersion
  latestVersion: RulesetVersion
  createdAt: String!
}

type PageInfo {
  hasNextPage: Boolean!
  endCursor: String
}

type RulesetConnection {
  nodes: [Ruleset!]!
  pageInfo: PageInfo!
}

type RulesetVersion {
  id: ID!
  rulesetId: ID!
  version: Int!
  status: String!
  definition: JSON!
}

type ValidationIssue {
  path: String!
  code: String!
  message: String!
}

type ValidationResult {
  valid: Boolean!
  issues: [ValidationIssue!]!
}

type EvaluationResult {
  evaluationId: ID!
  rulesetId: ID!
  rulesetVersion: Int!
  strategy: String!
  status: String!
  terminationReason: String!
  facts: JSON!
  commands: JSON!
  metrics: JSON!
  trace: JSON!
  error: JSON
  queryResults: JSON!
}

type EvaluationRecord {
  id: ID!
  rulesetVersionId: ID!
  status: String!
  result: JSON
}

input CreateRulesetInput {
  key: String!
  name: String!
  description: String
  definition: JSON!
}

input EvaluationLimitsInput {
  maxFirings: Int
  maxDerivedFacts: Int
  maxQueryRows: Int
}

input QueryRequestInput {
  name: String!
  parameters: JSON
}

input EvaluateInput {
  rulesetId: ID!
  versionId: ID
  evaluationId: ID
  facts: JSON!
  traceMode: String
  limits: EvaluationLimitsInput
  queries: [QueryRequestInput!]
}

type Query {
  api: ApiInfo!
  health: Health!
  ruleset(id: ID!): Ruleset
  rulesets(first: Int = 20, after: String, search: String): RulesetConnection!
  evaluation(id: ID!): EvaluationRecord
}

type Mutation {
  createRuleset(input: CreateRulesetInput!): RulesetVersion!
  renameRuleset(rulesetId: ID!, name: String!): Boolean!
  deleteRuleset(rulesetId: ID!): Boolean!
  createRulesetDraft(rulesetId: ID!, definition: JSON!): RulesetVersion!
  updateDraftRulesetVersion(versionId: ID!, definition: JSON!): RulesetVersion!
  validateRuleset(definition: JSON!): ValidationResult!
  publishRulesetVersion(versionId: ID!): RulesetVersion!
  activateRulesetVersion(versionId: ID!): RulesetVersion!
  previewRuleset(definition: JSON!, facts: JSON!, traceMode: String, limits: EvaluationLimitsInput, queries: [QueryRequestInput!]): EvaluationResult!
  evaluate(input: EvaluateInput!): EvaluationResult!
}
`;

function toGraphQLError(error: unknown): GraphQLError {
  if (error instanceof RuleValidationError || error instanceof DecisionTableValidationError) {
    return new GraphQLError(error.message, { extensions: { code: error.code, issues: error.issues } });
  }
  if (error instanceof QueryValidationError || error instanceof EvaluationRuntimeError || error instanceof EvaluationInputLimitError) {
    return new GraphQLError(error.message, { extensions: { code: error.code } });
  }
  if (error instanceof ApplicationError) {
    return new GraphQLError(error.message, { extensions: { code: error.code } });
  }
  return new GraphQLError("An unexpected error occurred", { extensions: { code: "INTERNAL_ERROR" } });
}

type AuthContext = MercuriusContext & {
  principal?: Principal | null;
};

function tenantId(context: AuthContext): string {
  if (!context.principal?.tenantId) {
    throw new GraphQLError("A tenant-scoped identity is required", { extensions: { code: "UNAUTHENTICATED" } });
  }
  return context.principal.tenantId;
}

function requirePermission(context: AuthContext, permission: string): void {
  if (!context.principal) {
    throw new GraphQLError("Authentication is required", { extensions: { code: "UNAUTHENTICATED" } });
  }
  tenantId(context);
  if (!context.principal.permissions.has(permission)) {
    throw new GraphQLError("You do not have permission to perform this operation", { extensions: { code: "FORBIDDEN" } });
  }
}

function auditActor(context: AuthContext): AuditActor {
  const principal = context.principal;
  if (!principal) {
    throw new GraphQLError("Authentication is required", { extensions: { code: "UNAUTHENTICATED" } });
  }
  return {
    issuer: principal.issuer,
    subject: principal.subject,
    ...(principal.displayName === undefined ? {} : { displayName: principal.displayName }),
  };
}

function requireServices(services: ApiServices | undefined): ApiServices {
  if (services === undefined) {
    throw new GraphQLError("Domain services are not configured", { extensions: { code: "SERVICE_UNAVAILABLE" } });
  }
  return services;
}

function asLimits(value: { maxFirings?: number | null; maxDerivedFacts?: number | null; maxQueryRows?: number | null } | null | undefined): Partial<EvaluationLimits> | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return {
    ...(value.maxFirings === null || value.maxFirings === undefined ? {} : { maxFirings: value.maxFirings }),
    ...(value.maxDerivedFacts === null || value.maxDerivedFacts === undefined ? {} : { maxDerivedFacts: value.maxDerivedFacts }),
    ...(value.maxQueryRows === null || value.maxQueryRows === undefined ? {} : { maxQueryRows: value.maxQueryRows }),
  };
}

export function createResolvers(services?: ApiServices) {
  return {
    JSON: jsonScalar,
    EvaluationResult: {
      queryResults: (parent: { queryResults?: unknown[] }) => parent.queryResults ?? [],
    },
    Ruleset: {
      createdAt: (parent: { createdAt: Date | string }) => parent.createdAt instanceof Date
        ? parent.createdAt.toISOString()
        : parent.createdAt,
      activeVersion: async (parent: { activeVersionId: string | null }, _args: unknown, context: AuthContext) => {
        if (!parent.activeVersionId) return null;
        try {
          return await requireServices(services).rulesets.findVersion(tenantId(context), parent.activeVersionId);
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      latestVersion: async (parent: { id: string }, _args: unknown, context: AuthContext) => {
        try {
          return await requireServices(services).rulesets.findLatestVersion(tenantId(context), parent.id);
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
    },
    Query: {
      api: () => ({ name: "osbre-api", version: "0.1.0" }),
      health: () => ({ status: "ok" }),
      ruleset: async (_parent: unknown, args: { id: string }, context: AuthContext) => {
        requirePermission(context, "rulesets:read");
        try {
          return await requireServices(services).rulesets.findRuleset(tenantId(context), args.id);
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      rulesets: async (_parent: unknown, args: { first?: number | null; after?: string | null; search?: string | null }, context: AuthContext) => {
        requirePermission(context, "rulesets:read");
        try {
          return await requireServices(services).rulesets.listRulesets(tenantId(context), args);
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      evaluation: async (_parent: unknown, args: { id: string }, context: AuthContext) => {
        requirePermission(context, "evaluations:read");
        try {
          return await requireServices(services).evaluations.findEvaluation(tenantId(context), args.id);
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
    },
    Mutation: {
      createRuleset: async (_parent: unknown, args: { input: { key: string; name: string; description?: string; definition: unknown } }, context: AuthContext) => {
        requirePermission(context, "rulesets:write");
        try {
          return await requireServices(services).rulesets.createDraft(tenantId(context), args.input, auditActor(context));
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      renameRuleset: async (_parent: unknown, args: { rulesetId: string; name: string }, context: AuthContext) => {
        requirePermission(context, "rulesets:write");
        try {
          await requireServices(services).rulesets.renameRuleset(tenantId(context), args.rulesetId, args.name, auditActor(context));
          return true;
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      deleteRuleset: async (_parent: unknown, args: { rulesetId: string }, context: AuthContext) => {
        requirePermission(context, "rulesets:write");
        try {
          await requireServices(services).rulesets.deleteRuleset(tenantId(context), args.rulesetId, auditActor(context));
          return true;
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      createRulesetDraft: async (_parent: unknown, args: { rulesetId: string; definition: unknown }, context: AuthContext) => {
        requirePermission(context, "rulesets:write");
        try {
          return await requireServices(services).rulesets.createDraftVersion(tenantId(context), args.rulesetId, args.definition, auditActor(context));
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      updateDraftRulesetVersion: async (_parent: unknown, args: { versionId: string; definition: unknown }, context: AuthContext) => {
        requirePermission(context, "rulesets:write");
        try {
          return await requireServices(services).rulesets.updateDraftVersion(tenantId(context), args.versionId, args.definition, auditActor(context));
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      validateRuleset: (_parent: unknown, args: { definition: unknown }, context: AuthContext) => {
        requirePermission(context, "rulesets:write");
        const issues = services?.rulesets.validate(args.definition) ?? [{
          path: "",
          code: "SERVICE_UNAVAILABLE",
          message: "Domain services are not configured",
        }];
        return { valid: issues.length === 0, issues };
      },
      publishRulesetVersion: async (_parent: unknown, args: { versionId: string }, context: AuthContext) => {
        requirePermission(context, "rulesets:publish");
        try {
          return await requireServices(services).rulesets.publishVersion(tenantId(context), args.versionId, auditActor(context));
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      activateRulesetVersion: async (_parent: unknown, args: { versionId: string }, context: AuthContext) => {
        requirePermission(context, "rulesets:activate");
        try {
          return await requireServices(services).rulesets.activateVersion(tenantId(context), args.versionId, auditActor(context));
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      previewRuleset: async (_parent: unknown, args: { definition: unknown; facts: unknown; traceMode?: string | null; limits?: { maxFirings?: number | null; maxDerivedFacts?: number | null; maxQueryRows?: number | null } | null; queries?: Array<{ name: string; parameters?: Record<string, JsonValue> | null }> | null }, context: AuthContext) => {
        requirePermission(context, "rulesets:write");
        try {
          if (!Array.isArray(args.facts)) {
            throw new GraphQLError("facts must be a JSON array", { extensions: { code: "BAD_USER_INPUT" } });
          }
          return requireServices(services).evaluations.preview({
            definition: args.definition,
            facts: args.facts as Fact[],
            traceMode: (args.traceMode ?? undefined) as TraceMode | undefined,
            limits: asLimits(args.limits),
            queries: args.queries?.map((query) => ({ name: query.name, parameters: query.parameters ?? undefined })),
          });
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
      evaluate: async (_parent: unknown, args: { input: {
        rulesetId: string;
        versionId?: string | null;
        evaluationId?: string | null;
        facts: unknown;
        traceMode?: string | null;
        limits?: { maxFirings?: number | null; maxDerivedFacts?: number | null; maxQueryRows?: number | null } | null;
        queries?: Array<{ name: string; parameters?: Record<string, JsonValue> | null }> | null;
      } }, context: AuthContext) => {
        requirePermission(context, "evaluations:run");
        try {
          if (!Array.isArray(args.input.facts)) {
            throw new GraphQLError("facts must be a JSON array", { extensions: { code: "BAD_USER_INPUT" } });
          }
          return await requireServices(services).evaluations.evaluate({
            tenantId: tenantId(context),
            rulesetId: args.input.rulesetId,
            versionId: args.input.versionId ?? undefined,
            evaluationId: args.input.evaluationId ?? undefined,
            facts: args.input.facts as Fact[],
            traceMode: (args.input.traceMode ?? undefined) as TraceMode | undefined,
            limits: asLimits(args.input.limits),
            queries: args.input.queries?.map((query) => ({ name: query.name, parameters: query.parameters ?? undefined })),
            actor: auditActor(context),
          });
        } catch (error) {
          throw toGraphQLError(error);
        }
      },
    },
  };
}

export const resolvers = createResolvers();
