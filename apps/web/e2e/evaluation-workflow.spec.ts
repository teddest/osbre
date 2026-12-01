import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

async function signIn(page: import("@playwright/test").Page): Promise<void> {
  const username = process.env.E2E_USERNAME;
  const password = process.env.E2E_PASSWORD;
  expect(username, "Set E2E_USERNAME to a local Keycloak test account").toBeTruthy();
  expect(password, "Set E2E_PASSWORD to a local Keycloak test account password").toBeTruthy();

  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByRole("link", { name: /continue to sign in/i }).click();
  await expect(page).toHaveURL(/http:\/\/localhost:8080\/realms\/osbre\//);
  await page.locator("#username").fill(username!);
  await page.locator("#password").fill(password!);
  await page.locator("#kc-login").click();
  await expect(page).toHaveURL("http://localhost:3000/");
}

test("signs in, evaluates loan underwriting facts, and reads the persisted trace", async ({ page }) => {
  await signIn(page);

  await page.goto("/evaluations");
  await expect(page.getByRole("heading", { name: "Evaluate rules" })).toBeVisible();
  await page.getByRole("combobox", { name: "Ruleset version" }).click();
  await page.getByRole("option", { name: /Loan Underwriting/i }).click();

  const validFacts = JSON.parse(await readFile(
    resolve(process.cwd(), "../../examples/demo-rules/loan-underwriting/valid-input.json"),
    "utf8",
  )) as unknown[];
  const invalidFacts = JSON.parse(await readFile(
    resolve(process.cwd(), "../../examples/demo-rules/loan-underwriting/invalid-input.json"),
    "utf8",
  )) as unknown[];
  const factsInput = page.getByRole("textbox", { name: /Input facts/ });

  await factsInput.fill(JSON.stringify(validFacts, null, 2));
  await page.getByRole("button", { name: "Run evaluation" }).click();
  const resultPanel = page.locator('[data-slot="card"]').filter({ has: page.getByText("Evaluation result", { exact: true }) });
  await expect(resultPanel).toBeVisible();
  await expect(resultPanel.locator("pre").filter({ hasText: "issueLoanOffer" }).first()).toBeVisible();
  await expect(resultPanel.getByText("completed", { exact: true })).toBeVisible();

  const validEvaluationId = await readEvaluationId(page);
  const traceDetails = resultPanel.locator("details").first();
  await traceDetails.locator("summary").click();
  await expect(traceDetails).toContainText("activationFired");
  const finalFactsDetails = resultPanel.locator("details").nth(1);
  await finalFactsDetails.locator("summary").click();
  await expect(finalFactsDetails.locator("pre")).toContainText("underwriting-decision");
  await expectPersistedEvaluation(page, validEvaluationId, 1);

  await factsInput.fill(JSON.stringify(invalidFacts, null, 2));
  await page.getByRole("button", { name: "Run evaluation" }).click();
  await expect(page.getByText("Evaluation result", { exact: true })).toBeVisible();
  await expect(page.getByText("No commands were emitted for these facts.")).toBeVisible();
  const invalidEvaluationId = await readEvaluationId(page);
  await expectPersistedEvaluation(page, invalidEvaluationId, 0);

  await page.getByRole("combobox", { name: "Ruleset version" }).click();
  await page.getByRole("option", { name: /HCP education omnichannel recommendation/i }).click();
  const hcpFacts = JSON.parse(await readFile(resolve(process.cwd(), "../../examples/hcp-education-omnichannel/facts.json"), "utf8")) as unknown[];
  const suppressedHcpFacts = JSON.parse(await readFile(resolve(process.cwd(), "../../examples/hcp-education-omnichannel/suppressed-facts.json"), "utf8")) as unknown[];
  const queryRequests = [{ name: "recommendationsForProfessional", parameters: { professionalId: "professional-42" } }];
  const queryInput = page.getByRole("textbox", { name: /Requested queries/ });
  await factsInput.fill(JSON.stringify(hcpFacts, null, 2));
  await queryInput.fill(JSON.stringify(queryRequests, null, 2));
  await page.getByRole("button", { name: "Run evaluation" }).click();
  await expect(resultPanel).toContainText("queueProfessionalEducationRecommendation");
  await expect(resultPanel).toContainText("professional-42");
  const hcpEvaluationId = await readEvaluationId(page);
  await expectPersistedEvaluation(page, hcpEvaluationId, 1);

  await factsInput.fill(JSON.stringify(suppressedHcpFacts, null, 2));
  await page.getByRole("button", { name: "Run evaluation" }).click();
  await expect(resultPanel).toContainText("No commands were emitted for these facts.");
  await expect(resultPanel).toContainText('"rows": []');
  const suppressedEvaluationId = await readEvaluationId(page);
  await expectPersistedEvaluation(page, suppressedEvaluationId, 0);

  const tableKey = `decision-table-${Date.now()}`;
  const tableName = `Decision Table ${tableKey}`;
  await page.goto("/rulesets/new");
  await page.getByLabel("Key").fill(tableKey);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(tableName);
  const shippingTable = await readFile(resolve(process.cwd(), "../../examples/decision-tables/shipping-rates/decision-table.json"), "utf8");
  await page.getByLabel("Import decision table file").setInputFiles({
    name: "shipping-rates.json",
    mimeType: "application/json",
    buffer: Buffer.from(shippingTable),
  });
  await expect(page.getByText(/Native decision table loaded/)).toBeVisible();
  await expect(page.getByText("north-free-shipping", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Preview JSON" }).click();
  const newTablePreview = page.getByRole("dialog", { name: "Ruleset JSON preview" });
  await expect(newTablePreview).toContainText('"kind": "decisionTable"');
  await newTablePreview.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Validate rules" }).click();
  await expect(page.getByText("Definition is valid. You can now create the draft.")).toBeVisible();
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/rulesets\?created=1$/);
  await page.getByRole("link", { name: tableName, exact: true }).click();

  await expect(page.getByRole("heading", { name: "Input columns", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Review JSON" }).click();
  const tableJsonDialog = page.getByRole("dialog", { name: "Review decision table JSON" });
  await expect(tableJsonDialog).toContainText('"kind": "decisionTable"');
  await tableJsonDialog.getByRole("button", { name: "Close" }).click();

  const exportPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON" }).click();
  const exportedFile = await exportPromise;
  expect(exportedFile.suggestedFilename()).toBe(`${tableKey}-v1.json`);
  const exportedPath = await exportedFile.path();
  expect(exportedPath).toBeTruthy();
  const exportedTable = JSON.parse(await readFile(exportedPath!, "utf8")) as Record<string, unknown>;
  const exportedRows = exportedTable.rows as Array<Record<string, unknown>>;
  exportedRows[0]!.commandType = "freeShippingImported";
  await page.getByLabel("Import decision table file").setInputFiles({
    name: "shipping-table.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(exportedTable)),
  });
  await expect(page.getByText(/Decision table JSON imported and validated/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Row 1 command type" })).toHaveValue("freeShippingImported");

  const csvDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csvDownload = await csvDownloadPromise;
  expect(csvDownload.suggestedFilename()).toBe(`${tableKey}-v1.csv`);
  const csvPath = await csvDownload.path();
  expect(csvPath).toBeTruthy();
  const csvContents = await readFile(csvPath!, "utf8");
  expect(csvContents.split(/\r?\n/)[0]).toContain("subtotal_min");
  expect(csvContents).not.toContain("#meta");
  await page.getByLabel("Import decision table file").setInputFiles({
    name: "shipping-table.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csvContents),
  });
  await expect(page.getByText(/CSV imported using this draft/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Row 1 command type" })).toHaveValue("freeShippingImported");

  const spreadsheetCsv = [
    "customer_tier,order_total_min,order_total_max,is_express,discount_pct,free_shipping",
    "VIP,0,,*,20,TRUE",
    "STANDARD,100,,FALSE,10,TRUE",
    "STANDARD,50,99.99,FALSE,5,FALSE",
    "STANDARD,0,49.99,*,0,FALSE",
  ].join("\r\n");
  await page.getByLabel("Import decision table file").setInputFiles({
    name: "shipping_decisions.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(spreadsheetCsv),
  });
  await expect(page.getByText(/CSV imported using this draft/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Row 4 command type" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Row 1, customer_tier" })).toHaveValue("VIP");
  await page.getByLabel("Import decision table file").setInputFiles({
    name: "shipping-table.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csvContents),
  });
  await expect(page.getByRole("textbox", { name: "Row 1 command type" })).toHaveValue("freeShippingImported");

  await page.getByRole("combobox", { name: "Hit policy" }).click();
  await page.getByRole("option", { name: "All matching rows" }).click();
  await page.getByRole("textbox", { name: "Row 1 command type" }).fill("freeShippingUpdated");
  await page.getByRole("button", { name: "Preview table" }).click();
  await expect(page.getByText("freeShippingUpdated", { exact: true })).toBeVisible();
  await expect(page.getByText(/"orderId": "sample-fact"/).first()).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("button", { name: "Publish draft" })).toBeEnabled();
  await page.getByRole("button", { name: "Publish draft" }).click();
  const publishedCsvPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const publishedCsv = await publishedCsvPromise;
  expect(publishedCsv.suggestedFilename()).toBe(`${tableKey}-v1.csv`);
  await page.getByRole("button", { name: "Activate version" }).click();

  await page.getByRole("button", { name: "Start a new draft" }).click();
  await expect(page.getByRole("button", { name: "Export active v1 CSV" })).toBeVisible();
  const activeCsvPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export active v1 CSV" }).click();
  const activeCsv = await activeCsvPromise;
  expect(activeCsv.suggestedFilename()).toBe(`${tableKey}-v1.csv`);

  await page.goto("/evaluations");
  await page.getByRole("combobox", { name: "Ruleset version" }).click();
  await page.getByRole("option", { name: new RegExp(tableName) }).click();
  await page.getByRole("textbox", { name: /Input facts/ }).fill(JSON.stringify([
    { id: "decision-table-order", type: "order", data: { id: "decision-table-order", region: "north", subtotal: 90 } },
  ], null, 2));
  await page.getByRole("button", { name: "Run evaluation" }).click();
  const tableEvaluationResult = page.locator('[data-slot="card"]').filter({ has: page.getByText("Evaluation result", { exact: true }) });
  await expect(tableEvaluationResult.locator("pre").filter({ hasText: "freeShippingUpdated" }).first()).toBeVisible();
});

async function readEvaluationId(page: import("@playwright/test").Page): Promise<string> {
  const content = await page.getByText(/^ID · /).textContent();
  const match = content?.match(/ID · ([0-9a-f-]{36})/i);
  expect(match, "Expected the result panel to show a UUID evaluation ID").not.toBeNull();
  return match![1]!;
}

async function expectPersistedEvaluation(
  page: import("@playwright/test").Page,
  id: string,
  expectedCommandCount: number,
): Promise<void> {
  const response = await page.evaluate(async (evaluationId) => {
    const result = await fetch("/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "query ReadEvaluation($id: ID!) { evaluation(id: $id) { id status result } }",
        variables: { id: evaluationId },
      }),
    });
    return { status: result.status, body: await result.json() };
  }, id);

  expect(response.status).toBe(200);
  expect(response.body.errors).toBeUndefined();
  expect(response.body.data.evaluation.status).toBe("completed");
  expect(response.body.data.evaluation.result.commands).toHaveLength(expectedCommandCount);
  expect(response.body.data.evaluation.result.trace.length).toBeGreaterThan(0);
}
