import type { RuleSet } from "../core/index.js";

export const inferenceAndQueryDefinition: RuleSet = {
  id: "customer-eligibility",
  version: 1,
  operatorVersion: "v1",
  rules: [
    {
      id: "infer-eligibility",
      priority: 10,
      when: [{ type: "customer", binding: "customer" }],
      condition: {
        kind: "compare",
        operator: "equals",
        left: { kind: "path", binding: "customer", path: "tier" },
        right: { kind: "literal", value: "gold" },
      },
      actions: [{
        kind: "inferFact",
        type: "eligibility",
        data: { customerId: { $path: "customer.id" }, status: "eligible" },
      }],
    },
    {
      id: "infer-discount",
      priority: 5,
      when: [{ type: "eligibility", binding: "eligibility" }],
      actions: [{
        kind: "inferFact",
        type: "discount",
        data: { customerId: { $path: "eligibility.customerId" }, percentage: 15 },
      }],
    },
    {
      id: "retract-revoked-customer",
      priority: 20,
      when: [{ type: "customer", binding: "customer" }],
      condition: {
        kind: "compare",
        operator: "equals",
        left: { kind: "path", binding: "customer", path: "revoked" },
        right: { kind: "literal", value: true },
      },
      actions: [{ kind: "retractFact", binding: "customer" }],
    },
  ],
  queries: [{
    name: "discountsForCustomer",
    parameters: ["customerId"],
    when: [{ type: "discount", binding: "discount" }],
    condition: {
      kind: "compare",
      operator: "equals",
      left: { kind: "path", binding: "discount", path: "customerId" },
      right: { kind: "parameter", name: "customerId" },
    },
  }],
};
