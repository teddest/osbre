# Inference and query example

This example demonstrates chained logical inference, removal of conclusions when their asserted support is retracted, and a parameterized query over the final working memory.

- `ruleset.json` infers `eligibility` from gold-tier customers, then infers a `discount` from each eligibility fact.
- The higher-priority `retract-revoked-customer` rule removes the asserted customer whose `revoked` flag is true. Its eligibility and discount conclusions therefore lose their only grounded support and are withdrawn.
- The `discountsForCustomer` query selects matching discounts by the required `customerId` parameter after inference reaches quiescence.
- `facts.json` includes one retained and one revoked customer.

## Test it in the UI

The **Evaluations** workbench runs active immutable versions. Make sure this ruleset is saved, published, and activated first. If it is still a draft, open its ruleset detail page and use **Preview advanced rules** instead; the same facts and query request work there.

1. Open **Evaluations** from the console navigation.
2. In **Ruleset version**, select the active version of this example (for example, `customer eligibility · v1`).
3. Paste the contents of [`facts.json`](facts.json) into **Input facts**:

   ```json
   [
     {
       "id": "customer-1",
       "type": "customer",
       "data": { "id": "customer-1", "tier": "gold", "revoked": false }
     },
     {
       "id": "customer-2",
       "type": "customer",
       "data": { "id": "customer-2", "tier": "gold", "revoked": true }
     }
   ]
   ```

4. Paste this JSON array into **Requested queries**:

   ```json
   [
     {
       "name": "discountsForCustomer",
       "parameters": { "customerId": "customer-1" }
     }
   ]
   ```

5. Click **Run evaluation**. Expand **Query results**, **Final facts**, and **Full execution trace** to inspect the outcome.

Expected result: evaluation status `completed`, two inferred facts remaining (`eligibility` and `discount`), and one query row for `customer-1` with a 15% discount. The revoked customer's conclusions are withdrawn, so its facts do not appear in the final working memory. To verify the query's empty-result case, change `customerId` to `customer-2`; the query completes with zero rows.

The UI also displays **No commands were emitted for these facts.** This is expected: this example uses `inferFact` and `retractFact`, but deliberately has no `emitCommand` action. Inferred facts have deterministic `inferred:` IDs. Trace events show their supporting activations and the removal of unsupported conclusions.
