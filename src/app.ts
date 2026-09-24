import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import mercurius from "mercurius";
import { resolvers, schema } from "./schema.js";

export interface AppOptions extends FastifyServerOptions {
  readinessCheck?: () => boolean | Promise<boolean>;
}

export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const { readinessCheck = async () => true, ...fastifyOptions } = options;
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
    resolvers,
    schema,
  });

  return app;
}
