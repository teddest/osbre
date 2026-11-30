# GraphQL examples

The OSBRE GraphQL endpoint is available at:

```text
http://localhost:5000/graphql
```

GraphiQL is available during development at:

```text
http://localhost:5000/graphiql
```

The examples below use the v1 data-only rule AST. They assume the API is running and
PostgreSQL has been migrated.

## Health and API metadata

```graphql
query ApiHealth {
  api {
    name
    version
  }
  health {
    status
  }
}
```

Example response:

```json
{
  "data": {
    "api": {
      "name": "osbre-api",
      "version": "0.1.0"
    },
    "health": {
      "status": "ok"
    }
  }
}
```

## Validate a ruleset

Validation does not persist anything.

```graphql
mutation ValidateRuleset($definition: JSON!) {
  validateRuleset(definition: $definition) {
    valid
    issues {
      path
      code
      message
    }
  }
}
```

Variables:

```json
{
  "definition": {
    "id": "customer-pricing",
    "version": 1,
    "operatorVersion": "v1",
    "rules": [
      {
        "id": "vip-customer-discount",
        "priority": 100,
        "when": [
          {
            "type": "customer",
            "binding": "customer"
          }
        ],
        "condition": {
          "kind": "compare",
          "operator": "equals",
          "left": {
            "kind": "path",
            "binding": "customer",
            "path": "tier"
          },
          "right": {
            "kind": "literal",
            "value": "vip"
          }
        },
        "actions": [
          {
            "kind": "emitCommand",
            "type": "applyDiscount",
            "payload": {
              "customerId": {
                "$path": "customer.id"
              },
              "percentage": 20
            }
          }
        ]
      }
    ]
  }
}
```

### Decision-table definitions

`validateRuleset`, draft lifecycle mutations, previews, and evaluations also accept a native decision-table definition. A table binds one fact type, compares JSON paths against each row’s cells, and emits a command for each matching row. Use `{ "kind": "any" }` for a wildcard cell; `null` remains a literal JSON value.

```json
{
  "kind": "decisionTable",
  "id": "shipping-table",
  "version": 1,
  "operatorVersion": "v1",
  "hitPolicy": "first",
  "factType": "order",
  "binding": "order",
  "columns": [
    { "id": "subtotal", "path": "subtotal", "operator": "greaterThanOrEqual" },
    { "id": "region", "path": "region", "operator": "equals" }
  ],
  "rows": [
    {
      "id": "north-free-shipping",
      "cells": [75, "north"],
      "commandType": "freeShipping",
      "payload": { "orderId": { "$path": "order.id" } }
    },
    {
      "id": "standard-shipping",
      "cells": [{ "kind": "any" }, { "kind": "any" }],
      "commandType": "chargeShipping",
      "payload": { "amount": 7.95 }
    }
  ]
}
```

`hitPolicy: "first"` selects the first matching row in table order. `hitPolicy: "collect"` emits commands for all matching rows. Column operators use the same v1 comparison operators as rule conditions, and command payloads support the usual `$path` templates. Table definitions are persisted as decision tables and compiled to the reference evaluator’s rule AST when previewed or evaluated.

## Create a draft ruleset

Creating a ruleset creates its first draft version. Drafts are not eligible for evaluation.

```graphql
mutation CreateRuleset($input: CreateRulesetInput!) {
  createRuleset(input: $input) {
    id
    rulesetId
    version
    status
    definition
  }
}
```

Variables:

```json
{
  "input": {
    "key": "customer-pricing",
    "name": "Customer pricing",
    "description": "Customer pricing and discount rules",
    "definition": {
      "id": "customer-pricing",
      "version": 1,
      "operatorVersion": "v1",
      "rules": [
        {
          "id": "vip-customer-discount",
          "priority": 100,
          "when": [
            {
              "type": "customer",
              "binding": "customer"
            }
          ],
          "condition": {
            "kind": "compare",
            "operator": "equals",
            "left": {
              "kind": "path",
              "binding": "customer",
              "path": "tier"
            },
            "right": {
              "kind": "literal",
              "value": "vip"
            }
          },
          "actions": [
            {
              "kind": "emitCommand",
              "type": "applyDiscount",
              "payload": {
                "customerId": {
                  "$path": "customer.id"
                },
                "percentage": 20
              }
            }
          ]
        }
      ]
    }
  }
}
```

Save the returned `id`. It is the immutable version identifier used by the publication
and activation mutations.

## Publish a ruleset version

```graphql
mutation PublishRulesetVersion($versionId: ID!) {
  publishRulesetVersion(versionId: $versionId) {
    id
    rulesetId
    version
    status
    definition
  }
}
```

Variables:

```json
{
  "versionId": "<draft-version-id>"
}
```

A version must pass validation and be in `draft` status before it can be published.

## Activate a ruleset version

```graphql
mutation ActivateRulesetVersion($versionId: ID!) {
  activateRulesetVersion(versionId: $versionId) {
    id
    rulesetId
    version
    status
  }
}
```

Variables:

```json
{
  "versionId": "<published-version-id>"
}
```

Activation updates the active version atomically and writes an audit event in the same
PostgreSQL transaction.

## Query ruleset metadata

```graphql
query GetRuleset($rulesetId: ID!) {
  ruleset(id: $rulesetId) {
    id
    key
    name
    description
    activeVersionId
    activeVersion { id version status }
    latestVersion { id version status definition }
  }
}
```

Variables:

```json
{
  "rulesetId": "<ruleset-id>"
}
```

## List rulesets with cursor pagination

Ruleset listing uses stable cursor-based pagination ordered by creation time and id. The
server defaults to 20 results and allows at most 100 results per page.

```graphql
query ListRulesets($first: Int!, $after: String, $search: String) {
  rulesets(first: $first, after: $after, search: $search) {
    nodes {
      id
      key
      name
      description
      activeVersionId
      createdAt
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
```

First-page variables:

```json
{
  "first": 20,
  "search": "pricing"
}
```

Use the returned `pageInfo.endCursor` as `after` for the next page:

```json
{
  "first": 20,
  "after": "<opaque-end-cursor>",
  "search": "pricing"
}
```

Example response:

```json
{
  "data": {
    "rulesets": {
      "nodes": [
        {
          "id": "ruleset-1",
          "key": "customer-pricing",
          "name": "Customer pricing",
          "description": "Customer pricing and discount rules",
          "activeVersionId": "version-2",
          "createdAt": "2026-01-01T00:00:00.000Z"
        }
      ],
      "pageInfo": {
        "hasNextPage": true,
        "endCursor": "<opaque-end-cursor>"
      }
    }
  }
}
```

## Evaluate facts

The `rulesetId` selects the ruleset's active version. Use `versionId` when an evaluation
must be pinned to a specific immutable version.

```graphql
mutation Evaluate($input: EvaluateInput!) {
  evaluate(input: $input) {
    evaluationId
    rulesetId
    rulesetVersion
    strategy
    status
    terminationReason
    facts
    commands
    metrics
    trace
    error
  }
}
```

Variables:

```json
{
  "input": {
    "rulesetId": "<ruleset-id>",
    "versionId": "<published-or-active-version-id>",
    "evaluationId": "evaluation-example-001",
    "traceMode": "full",
    "limits": {
      "maxFirings": 100,
      "maxDerivedFacts": 100
    },
    "facts": [
      {
        "id": "customer-001",
        "type": "customer",
        "data": {
          "id": "customer-001",
          "tier": "vip"
        }
      }
    ]
  }
}
```

The emitted command will look like:

```json
{
  "type": "applyDiscount",
  "payload": {
    "customerId": "customer-001",
    "percentage": 20
  },
  "ruleId": "vip-customer-discount",
  "factIds": ["customer-001"]
}
```

The supported trace modes are `none`, `summary`, and `full`. The reference evaluator also
returns `limited` with a typed evaluation-limit error if a configured safety limit is reached.

## Query a persisted evaluation

```graphql
query GetEvaluation($evaluationId: ID!) {
  evaluation(id: $evaluationId) {
    id
    rulesetVersionId
    status
    result
  }
}
```

Variables:

```json
{
  "evaluationId": "evaluation-example-001"
}
```

## Error responses

Expected application errors use stable GraphQL error extensions:

```json
{
  "errors": [
    {
      "message": "Draft ruleset versions cannot be evaluated",
      "extensions": {
        "code": "RULESET_VERSION_NOT_EVALUATABLE"
      }
    }
  ]
}
```

Validation failures include structured issues:

```json
{
  "errors": [
    {
      "message": "Rule definition is invalid (1 issue)",
      "extensions": {
        "code": "RULE_VALIDATION_FAILED",
        "issues": [
          {
            "path": "operatorVersion",
            "code": "invalid_value",
            "message": "Only operator version v1 is supported"
          }
        ]
      }
    }
  ]
}
```
