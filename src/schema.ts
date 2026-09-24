export const schema = `# The initial API surface is intentionally small while domain services are built.\ntype ApiInfo {\n  name: String!\n  version: String!\n}\n\ntype Health {\n  status: String!\n}\n\ntype Query {\n  api: ApiInfo!\n  health: Health!\n}\n`;

export const resolvers = {
  Query: {
    api: () => ({
      name: "osbre-api",
      version: "0.1.0",
    }),
    health: () => ({ status: "ok" }),
  },
};
