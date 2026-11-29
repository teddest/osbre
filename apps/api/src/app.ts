import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import mercurius from "mercurius";
import { createResolvers, schema, type ApiServices } from "./schema.js";
import type { TokenAuthenticator } from "./auth/oidc.js";

export interface AppOptions extends FastifyServerOptions {
  readinessCheck?: () => boolean | Promise<boolean>;
  services?: ApiServices;
  authenticateToken?: TokenAuthenticator;
}

export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const { readinessCheck = async () => true, services, authenticateToken, ...fastifyOptions } = options;
  const app = Fastify(fastifyOptions);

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
