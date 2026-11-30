import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("signs in, evaluates loan underwriting facts, and reads the persisted trace", async ({ page }) => {
  const username = process.env.E2E_USERNAME;
  const password = process.env.E2E_PASSWORD;
  expect(username, "Set E2E_USERNAME to a local Keycloak test account").toBeTruthy();
  expect(password, "Set E2E_PASSWORD to a local Keycloak test account password").toBeTruthy();

  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByRole("link", { name: /continue to sign in/i }).click();

  // Fail before entering credentials if local test configuration points at another identity provider.
  await expect(page).toHaveURL(/http:\/\/localhost:8080\/realms\/osbre\//);
  await page.locator("#username").fill(username!);
  await page.locator("#password").fill(password!);
  await page.locator("#kc-login").click();
  await expect(page).toHaveURL("http://localhost:3000/");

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
