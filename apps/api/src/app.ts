import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { GraphQLError, Kind, valueFromASTUntyped, type FragmentDefinitionNode, type OperationDefinitionNode, type SelectionSetNode, type ValidationRule } from "graphql";
import mercurius from "mercurius";
import { createResolvers, schema, type ApiServices } from "./schema.js";
import type { TokenAuthenticator } from "./auth/oidc.js";

export interface AppOptions extends FastifyServerOptions {
  readinessCheck?: () => boolean | Promise<boolean>;
  services?: ApiServices;
  authenticateToken?: TokenAuthenticator;
}

const MAX_GRAPHQL_COST = 2_000;
const MAX_RULESET_PAGE_SIZE = 100;
const EXPENSIVE_GRAPHQL_FIELDS = new Set([
  "ruleset", "rulesets", "activeVersion", "latestVersion", "evaluation",
  "createRuleset", "renameRuleset", "deleteRuleset", "createRulesetDraft",
  "updateDraftRulesetVersion", "validateRuleset", "publishRulesetVersion",
  "activateRulesetVersion", "previewRuleset", "evaluate",
]);
const MAX_GRAPHQL_GET_TARGET_LENGTH = 8_192;
const MAX_GRAPHQL_BODY_BYTES = 1_048_576;

function queryCostRule(variables: Record<string, unknown> | undefined, operationName: string | undefined): ValidationRule {
  return (context) => {
    let reported = false;
    return {
      Document(document) {
        const fragments = new Map<string, FragmentDefinitionNode>();
        for (const definition of document.definitions) {
          if (definition.kind === Kind.FRAGMENT_DEFINITION) fragments.set(definition.name.value, definition);
        }
        const operations = document.definitions.filter((definition): definition is OperationDefinitionNode =>
          definition.kind === Kind.OPERATION_DEFINITION &&
          (operationName === undefined || definition.name?.value === operationName)
        );
        let maximumCost = 0;

        const selectionCost = (selectionSet: SelectionSetNode, multiplier: number, fragmentPath: Set<string>, depth = 0): number => {
          if (depth > 10 || multiplier > MAX_GRAPHQL_COST) return MAX_GRAPHQL_COST + 1;
          let total = 0;
          for (const selection of selectionSet.selections) {
            if (selection.kind === Kind.FIELD) {
              const fieldWeight = EXPENSIVE_GRAPHQL_FIELDS.has(selection.name.value) ? 100 : 1;
              total += multiplier * fieldWeight;
              let childMultiplier = multiplier;
              if (selection.name.value === "rulesets") {
                const firstArgument = selection.arguments?.find((argument) => argument.name.value === "first");
                const rawFirst = firstArgument ? valueFromASTUntyped(firstArgument.value, variables) : 20;
                const pageSize = typeof rawFirst === "number" && Number.isInteger(rawFirst) && rawFirst > 0
                  ? Math.min(rawFirst, MAX_RULESET_PAGE_SIZE)
                  : MAX_RULESET_PAGE_SIZE;
                childMultiplier *= pageSize;
              }
              if (selection.selectionSet) total += selectionCost(selection.selectionSet, childMultiplier, fragmentPath, depth + 1);
            } else if (selection.kind === Kind.INLINE_FRAGMENT) {
              total += selectionCost(selection.selectionSet, multiplier, fragmentPath, depth + 1);
            } else if (!fragmentPath.has(selection.name.value)) {
              const fragment = fragments.get(selection.name.value);
              if (fragment) {
                const nextPath = new Set(fragmentPath);
                nextPath.add(selection.name.value);
                total += selectionCost(fragment.selectionSet, multiplier, nextPath, depth + 1);
              }
            }
            if (total > MAX_GRAPHQL_COST) return total;
          }
          return total;
        };

        for (const operation of operations) {
          maximumCost = Math.max(maximumCost, selectionCost(operation.selectionSet, 1, new Set()));
          if (maximumCost > MAX_GRAPHQL_COST) break;
        }
        if (maximumCost > MAX_GRAPHQL_COST && !reported) {
          reported = true;
          context.reportError(new GraphQLError("GraphQL operation exceeds the work limit", {
            nodes: document,
            extensions: { code: "QUERY_COST_LIMIT" },
          }));
        }
      },
    };
  };
}

export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const { readinessCheck = async () => true, services, authenticateToken, ...fastifyOptions } = options;
  const app = Fastify({
    ...fastifyOptions,
    bodyLimit: Math.min(fastifyOptions.bodyLimit ?? MAX_GRAPHQL_BODY_BYTES, MAX_GRAPHQL_BODY_BYTES),
  });
  app.addHook("onRequest", async (request, reply) => {
    if (request.url.startsWith("/graphql") && request.url.length > MAX_GRAPHQL_GET_TARGET_LENGTH) {
      return reply.code(414).send({ errors: [{ message: "GraphQL request target is too large", extensions: { code: "PAYLOAD_TOO_LARGE" } }] });
    }
  });

  app.get("/livez", async () => ({ status: "ok" }));

  app.get("/readyz", async (request, reply) => {
    const ready = await readinessCheck();

    if (!ready) {
      return reply.code(503).send({ status: "not_ready" });
    }

    return { status: "ready" };
  });

  await app.register(mercurius, {
    graphiql: process.env.NODE_ENV !== "production",
    path: "/graphql",
    cache: false,
    queryDepth: 10,
    validationRules: ({ variables, operationName }) => [queryCostRule(variables, operationName)],
    errorFormatter: (execution, context) => {
      const errors = (execution.errors ?? []).flatMap((error) => {
        const nested = (error.originalError as (Error & { errors?: unknown[] }) | undefined)?.errors;
        return Array.isArray(nested) && nested.length > 0
          ? nested.map((item) => item instanceof GraphQLError
            ? item
            : item instanceof Error ? new GraphQLError(item.message, { originalError: item }) : error)
          : [error];
      });
      for (const error of errors) {
        const rawCode = error.extensions?.code;
        const code = typeof rawCode === "string" && /^[A-Z0-9_]{1,64}$/.test(rawCode) ? rawCode : "GRAPHQL_ERROR";
        context.reply.log.info({ code }, "GraphQL request failed");
      }
      return {
        statusCode: execution.data ? 200 : (execution as typeof execution & { statusCode?: number }).statusCode ?? 200,
        response: {
          data: execution.data ?? null,
          ...(errors.length > 0 ? { errors: errors.map((error) => error.toJSON()) } : {}),
        },
      };
    },
    resolvers: createResolvers(services),
    schema,
    context: async (request) => {
      const header = request.headers.authorization;
      if (header === undefined) return { principal: null };
      const match = /^Bearer ([^\s]+)$/i.exec(header);
      if (!match || !authenticateToken) return { principal: null };
      try {
        return { principal: await authenticateToken(match[1]) };
      } catch {
        return { principal: null };
      }
    },
  });

  return app;
}
