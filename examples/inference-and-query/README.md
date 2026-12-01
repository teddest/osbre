# Inference and query example

This example demonstrates chained logical inference, removal of conclusions when their asserted support is retracted, and a parameterized query over the final working memory.

- `ruleset.json` infers `eligibility` from gold-tier customers, then infers a `discount` from each eligibility fact.
- The higher-priority `retract-revoked-customer` rule removes the asserted customer whose `revoked` flag is true. Its eligibility and discount conclusions therefore lose their only grounded support and are withdrawn.
- The `discountsForCustomer` query selects matching discounts by the required `customerId` parameter after inference reaches quiescence.
- `facts.json` includes one retained and one revoked customer.

Request the query in an evaluation with:

```json
{
  "name": "discountsForCustomer",
  "parameters": { "customerId": "customer-1" }
}
```

A complete result contains one `discount` row for `customer-1`; querying for `customer-2` returns no rows. Inferred facts have deterministic `inferred:` IDs. Trace events show the supporting activations and the removal of unsupported conclusions.
