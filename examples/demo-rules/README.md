# Demo rule input examples

These files are **fact inputs** for running the seeded rules. Each file contains the JSON array to pass as `input.facts` to the `evaluate` GraphQL mutation, or as `facts` to the `previewRuleset` mutation—it is not a ruleset definition.

For each seed, `valid-input.json` uses the expected field type and should trigger a rule. `invalid-input.json` keeps the fact envelope (`id`, `type`, `data`) but gives the rule field a deliberately wrong type, so no rule should match.

| Ruleset | Valid input result | Invalid input result |
| --- | --- | --- |
| `customer-loyalty-pricing` | Gold customer receives a 15% discount. | Numeric tier value matches neither loyalty tier. |
| `order-shipping` | Subtotal `75` gets free standard shipping. | String subtotal does not match the numeric thresholds. |
| `expense-approval` | Amount `5000` routes to an executive. | String amount does not match the numeric thresholds. |
| `order-fulfillment` | Matching order, customer, and inventory facts derive a priority-fulfillment fact, then dispatch the order. | String quantity cannot satisfy the numeric stock comparison, so no rule fires. |
| `loan-underwriting` | Linked applicant, application, credit, identity, and product facts approve an eligible loan and issue an offer. | String requested amount cannot satisfy numeric product limits, so no decision is made. |

The fulfillment seed demonstrates multi-fact joins, nested `all`/`any` conditions, a `notExists` fraud check, derived facts, and chained command emission. It also creates a backorder when requested quantity exceeds matching inventory. The loan-underwriting seed is a larger decision tree with eight prioritized rules: fraud and incomplete-data routing, policy decline, borderline manual review, low-risk approval, and separate outcome-to-command rules. It joins five fact types, compares values across facts, uses `exists`/`notExists` guards, and derives a decision fact before emitting an outcome command. The shipping and expense rules cover all numeric values in their ranges. For additional valid business scenarios, subtotal `74.99` gets standard shipping at `7.95`; expense amount `999` is auto-approved, and `1000` routes to a manager. These invalid-input fixtures test no-match behavior; validate business data types at your application boundary when strict input rejection is required.
