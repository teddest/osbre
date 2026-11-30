import assert from "node:assert/strict";
import test from "node:test";
import { parseEvaluationRedactedKeys, redactEvaluationData } from "../src/application/evaluation-privacy.js";

test("redacts common sensitive keys recursively and normalizes key spelling", () => {
  const keys = parseEvaluationRedactedKeys(undefined);
  const value = {
    facts: [{ type: "customer", data: { email: "person@example.com", date_of_birth: "2000-01-01", tier: "gold" } }],
    commands: [{ payload: { password: "secret", customerId: "customer-1" } }],
  };

  assert.deepEqual(redactEvaluationData(value, keys), {
    facts: [{ type: "customer", data: { email: "[REDACTED]", date_of_birth: "[REDACTED]", tier: "gold" } }],
    commands: [{ payload: { password: "[REDACTED]", customerId: "customer-1" } }],
  });
});

test("accepts additional deployment-defined keys and rejects malformed configuration", () => {
  const keys = parseEvaluationRedactedKeys('["national_id", "medicalRecord"]');
  assert.deepEqual(redactEvaluationData({ nationalId: "123", medicalRecord: "note", visible: "ok" }, keys), {
    nationalId: "[REDACTED]",
    medicalRecord: "[REDACTED]",
    visible: "ok",
  });
  assert.throws(() => parseEvaluationRedactedKeys("not-json"), /JSON array/);
  assert.throws(() => parseEvaluationRedactedKeys('{"email":true}'), /JSON array/);
  assert.throws(() => parseEvaluationRedactedKeys('[""]'), /non-empty/);
});
