# Seeded decision-table examples

The local demo seed includes two native decision-table rulesets. These artifacts are table definitions and JSON fact arrays intended for the decision-table editor, preview, or the Evaluation workbench.

| Seeded ruleset | Artifact folder | Demonstrates |
| --- | --- | --- |
| `decision-table-shipping-rates` | [`shipping-rates/`](shipping-rates/) | Multi-column matching, a region-specific free-shipping threshold, and a wildcard fallback. |
| `decision-table-expense-routing` | [`expense-routing/`](expense-routing/) | Ordered threshold rows for automatic, manager, and executive approval. |

Both tables use `hitPolicy: "first"`. Rows are ordered from most specific/highest threshold to fallback so the first matching row wins.

## Try a table in the console

1. Open **Rulesets** and select **Shipping rates decision table** or **Expense routing decision table**.
2. Active versions are read-only. Choose **Start a new draft** to open an editable decision-table draft and its **Test this table** panel.
3. Paste the contents of a fact-array file (for example, `shipping-rates/free-shipping-input.json`) into **Sample facts**.
4. Click **Preview table**. The matching row's command type and payload appear in the preview; previewing does not change the active version.

To run the active seeded version without creating a draft, open **Evaluations**, select the decision-table ruleset version, and paste one of the input arrays into **Input facts**. Table definitions are also available through the JSON export in the decision-table editor.
