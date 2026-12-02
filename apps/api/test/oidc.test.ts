import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createOidcAuthenticator } from "../src/auth/oidc.js";

async function localIssuer() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  Object.assign(jwk, { kid: "local-key-1", alg: "RS256", use: "sig" });
  let issuer = "";
  const server: Server = createServer((request, response) => {
    if (request.url === "/realms/test/.well-known/openid-configuration") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ issuer, jwks_uri: `${issuer}/keys` }));
      return;
    }
    if (request.url === "/realms/test/keys") {
      response.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=60" });
      response.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    response.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local issuer address");
  issuer = `http://127.0.0.1:${address.port}/realms/test`;

  const sign = (overrides: { issuer?: string; audience?: string; expiresAt?: number; key?: typeof privateKey; tenant?: string | string[] | null } = {}) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      scope: "rulesets:read evaluations:read",
      roles: ["osbre-admin"],
      tenant_id: overrides.tenant === undefined ? "tenant-alpha" : overrides.tenant,
    })
      .setProtectedHeader({ alg: "RS256", kid: "local-key-1" })
      .setIssuer(overrides.issuer ?? issuer)
      .setAudience(overrides.audience ?? "osbre-api")
      .setSubject("test-subject")
      .setIssuedAt(now)
      .setExpirationTime(overrides.expiresAt ?? now + 120)
      .sign(overrides.key ?? privateKey);
  };

  return { issuer, sign, server };
}

test("OIDC authenticator rejects non-loopback HTTP issuers", () => {
  assert.throws(() => createOidcAuthenticator({
    issuer: "http://identity.example.test",
    audience: "osbre-api",
    tenantClaim: "tenant_id",
    permissionMap: {},
  }), /HTTPS except for explicitly loopback development/);
});

test("OIDC authenticator verifies JWTs and maps configured claims to permissions", async (t) => {
  const local = await localIssuer();
  t.after(() => local.server.close());
  const authenticate = createOidcAuthenticator({
    issuer: local.issuer,
    audience: "osbre-api",
    tenantClaim: "tenant_id",
    permissionClaim: "roles",
    permissionMap: {
      "rulesets:read": ["rulesets:read"],
      "evaluations:read": ["evaluations:read"],
      "osbre-admin": ["rulesets:publish", "evaluations:run"],
    },
  });

  const principal = await authenticate(await local.sign());
  assert.equal(principal.issuer, local.issuer);
  assert.equal(principal.subject, "test-subject");
  assert.equal(principal.tenantId, "tenant-alpha");
  assert.deepEqual([...principal.permissions].sort(), [
    "evaluations:read",
    "evaluations:run",
    "rulesets:publish",
    "rulesets:read",
  ]);
});

test("OIDC authenticator rejects invalid issuer, audience, expiry, and signatures", async (t) => {
  const local = await localIssuer();
  t.after(() => local.server.close());
  const authenticate = createOidcAuthenticator({
    issuer: local.issuer,
    audience: "osbre-api",
    tenantClaim: "tenant_id",
    permissionMap: {},
  });
  const wrongKey = await generateKeyPair("RS256");

  await assert.rejects(authenticate(await local.sign({ issuer: "https://attacker.example" })));
  await assert.rejects(authenticate(await local.sign({ audience: "other-api" })));
  await assert.rejects(authenticate(await local.sign({ expiresAt: Math.floor(Date.now() / 1000) - 1 })));
  await assert.rejects(authenticate(await local.sign({ key: wrongKey.privateKey })));
  await assert.rejects(authenticate(await local.sign({ tenant: null })));
  await assert.rejects(authenticate(await local.sign({ tenant: ["tenant-alpha", "tenant-beta"] })));
});

test("OIDC discovery requires an exact issuer match", async (t) => {
  const local = await localIssuer();
  t.after(() => local.server.close());
  const authenticate = createOidcAuthenticator({
    issuer: `${local.issuer}/wrong`,
    audience: "osbre-api",
    tenantClaim: "tenant_id",
    permissionMap: {},
  });
  await assert.rejects(authenticate(await local.sign()));
});
