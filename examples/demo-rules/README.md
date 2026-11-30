# Demo rule input examples

These files are **fact inputs** for running the seeded rules. Each file contains the JSON array to pass as the `facts` argument to the evaluator or the `previewRuleset` GraphQL operation—it is not a ruleset definition.

For each seed, `valid-input.json` uses the expected field type and should trigger a rule. `invalid-input.json` keeps the fact envelope (`id`, `type`, `data`) but gives the rule field a deliberately wrong type, so no rule should match.

| Ruleset | Valid input result | Invalid input result |
| --- | --- | --- |
| `customer-loyalty-pricing` | Gold customer receives a 15% discount. | Numeric tier value matches neither loyalty tier. |
| `order-shipping` | Subtotal `75` gets free standard shipping. | String subtotal does not match the numeric thresholds. |
| `expense-approval` | Amount `5000` routes to an executive. | String amount does not match the numeric thresholds. |

The shipping and expense rules cover all numeric values in their ranges. For additional valid business scenarios, subtotal `74.99` gets standard shipping at `7.95`; expense amount `999` is auto-approved, and `1000` routes to a manager. These invalid-input fixtures test no-match behavior; validate business data types at your application boundary when strict input rejection is required.
