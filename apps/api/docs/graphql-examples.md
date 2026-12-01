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

The console imports and exports the native JSON format and provides a separate, spreadsheet-friendly CSV view (`.csv`; `.xlsx` workbooks are not supported). CSV is a flat header-and-rows matrix with no metadata preamble. `greaterThanOrEqual`/`lessThanOrEqual` inputs use `_min`/`_max`, strict ranges use `_min_exclusive`/`_max_exclusive`, and output payload fields become separate columns. Ambiguous input/output headers use `input:`/`output:` prefixes. For example:

```csv
customer_tier,order_total_min,order_total_max,is_express,discount_pct,free_shipping
VIP,0,,*,20,TRUE
STANDARD,100,,FALSE,10,TRUE
STANDARD,50,99.99,FALSE,5,FALSE
STANDARD,0,49.99,*,0,FALSE
```

A blank or `*` input cell is a wildcard. Plain text, numeric/boolean JSON literals, and `{{binding.path}}` path templates are supported; complex nested output values are JSON-encoded in their own cell. Input headers ending in `_min`, `_max`, `_min_exclusive`, `_max_exclusive`, `_not_equals`, `_in`, or `_contains` set the comparison operator. Plain headers such as `is_express` and `customer_tier` are inferred as inputs; other headers become outputs. Prefix ambiguous headers with `input:` or `output:` to choose explicitly. A `command_type` column is included only when rows emit different command types; otherwise the current draft’s command type (or `decisionResult` for a new table) is used on import. CSV is intended for spreadsheet editing and is not a lossless archive: table/version IDs are taken from the current draft (or defaults for a new table), row IDs are regenerated, and hit policy/fact binding come from the current draft or defaults. Use JSON export for an exact round-trip. CSV parsing supports standard quoting and embedded commas, quotes, and line breaks.

Export downloads the complete table definition; import validates JSON or CSV before replacing the current draft. Imported changes are not persisted until the draft is saved.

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

## Inference and read-only queries

A rule can add an asserted fact with `assertFact` or a logically supported conclusion with
`inferFact`. Logical facts are equivalent by fact type plus canonical JSON data, have stable
`inferred:` IDs, and remain present while at least one grounded rule activation supports them.
Retracting an asserted input can remove an unsupported conclusion and facts inferred from it;
logical facts cannot be directly retracted. Inference is evaluated to a grounded fixed point
within one request only.

Rulesets may declare named queries with a list of parameter names, fact patterns, and an
optional condition. Use a `parameter` value expression to compare a fact path with a supplied
parameter. The evaluator runs requested queries after inference, and each row maps binding
names to complete fact objects (`id`, `type`, and `data`). Query results are read-only, bounded
by `maxQueryRows` (default 1,000), and redacted using the same configured evaluation privacy
policy as facts and traces. A limited evaluation returns query status `incomplete`; an
oversized query returns `limited` with no partial rows. A query definition in a ruleset looks like:

```json
{
  "name": "eligibleCustomers",
  "parameters": ["customerId"],
  "when": [{ "type": "eligibility", "binding": "eligibility" }],
  "condition": {
    "kind": "compare",
    "operator": "equals",
    "left": { "kind": "path", "binding": "eligibility", "path": "customerId" },
    "right": { "kind": "parameter", "name": "customerId" }
  }
}
```

See [`examples/inference-and-query`](../../examples/inference-and-query) for a chained inference and retraction example.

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
    queryResults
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
      "maxDerivedFacts": 100,
      "maxQueryRows": 1000
    },
    "queries": [
      { "name": "eligibleCustomers", "parameters": { "customerId": "customer-001" } }
    ],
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
