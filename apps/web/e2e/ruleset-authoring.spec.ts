import { expect, test } from "@playwright/test";

async function signIn(page: import("@playwright/test").Page): Promise<void> {
  const username = process.env.E2E_USERNAME;
  const password = process.env.E2E_PASSWORD;
  expect(username, "Set E2E_USERNAME to a local Keycloak test account").toBeTruthy();
  expect(password, "Set E2E_PASSWORD to a local Keycloak test account password").toBeTruthy();

  await page.goto("/sign-in");
  await page.getByRole("link", { name: /continue to sign in/i }).click();
  await expect(page).toHaveURL(/http:\/\/localhost:8080\/realms\/osbre\//);
  await page.locator("#username").fill(username!);
  await page.locator("#password").fill(password!);
  await page.locator("#kc-login").click();
  await expect(page).toHaveURL("http://localhost:3000/");
}

test("creates, edits, previews, validates, and deletes an unused structured ruleset", async ({ page }) => {
  await signIn(page);
  const key = `structured-editor-${Date.now()}`;
  const name = `Structured editor ${key}`;

  await page.goto("/rulesets/new");
  await page.getByRole("textbox", { name: "Key", exact: true }).fill(key);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);

  const ruleId = page.getByRole("textbox", { name: "Rule ID" });
  await ruleId.fill("review-high-value-order");
  await ruleId.focus();
  await page.keyboard.press("End");
  await page.keyboard.type("-edited");
  await expect(ruleId).toHaveValue("review-high-value-order-edited");
  await expect(ruleId).toBeFocused();

  await page.getByRole("combobox", { name: "Condition type" }).first().click();
  await page.getByRole("option", { name: "ALL conditions" }).click();
  await page.getByRole("button", { name: "Add condition", exact: true }).click();
  await page.getByRole("combobox", { name: "Action type" }).click();
  await page.getByRole("option", { name: "Infer fact" }).click();
  await page.getByRole("textbox", { name: "Fact type" }).last().fill("review-eligibility");
  await page.getByRole("button", { name: "Add property" }).click();
  await page.getByRole("textbox", { name: "Property name" }).fill("professionalId");
  await page.getByRole("combobox", { name: "Value for professionalId value type" }).click();
  await page.getByRole("option", { name: "Fact path template" }).click();
  await page.getByRole("textbox", { name: "Value for professionalId binding path" }).fill("order.id");

  await page.getByRole("button", { name: "Add query" }).click();
  await page.getByRole("textbox", { name: "Query name" }).fill("eligibilityByProfessional");
  await page.getByRole("textbox", { name: /Parameter names/ }).fill("professionalId");
  await page.getByRole("textbox", { name: "Fact type" }).last().fill("review-eligibility");
  await page.getByRole("textbox", { name: "Binding name" }).last().fill("eligibility");
  await page.getByRole("textbox", { name: "Binding" }).last().fill("eligibility");
  await page.getByRole("textbox", { name: "Field path" }).last().fill("professionalId");
  await page.getByRole("combobox", { name: "Right value expression type" }).last().click();
  await page.getByRole("option", { name: "Query parameter" }).click();
  await page.getByRole("textbox", { name: "Parameter name", exact: true }).fill("professionalId");

  await page.getByRole("button", { name: "Preview JSON" }).click();
  const preview = page.getByRole("dialog", { name: "Ruleset JSON preview" });
  await expect(preview).toContainText('"kind": "inferFact"');
  await expect(preview).toContainText('"name": "eligibilityByProfessional"');
  await preview.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Validate rules" }).click();
  await expect(page.getByText("Definition is valid. You can now create the draft.")).toBeVisible();
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/rulesets\?created=1$/);
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Rule ID" })).toHaveValue("review-high-value-order-edited");
  await expect(page.getByRole("textbox", { name: "Query name" })).toHaveValue("eligibilityByProfessional");

  await page.getByRole("button", { name: "Rename" }).click();
  const renameDialog = page.getByRole("dialog", { name: "Rename ruleset" });
  await renameDialog.getByRole("textbox", { name: "Display name" }).fill("Customer loyalty pricing");
  await renameDialog.getByRole("button", { name: "Save name" }).click();
  await expect(renameDialog).toContainText("Another ruleset in this tenant already uses that display name.");
  const renamedName = `${name} renamed`;
  await renameDialog.getByRole("textbox", { name: "Display name" }).fill(renamedName);
  await renameDialog.getByRole("button", { name: "Save name" }).click();
  await expect(page).toHaveURL(/\/rulesets\/[^/]+\?renamed=1$/);
  await expect(page.getByRole("heading", { name: renamedName, exact: true })).toBeVisible();
  await expect(page.getByText(key, { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Validate rules" }).click();
  await expect(page.getByText("This rule definition is valid. No changes were saved.")).toBeVisible();

  await page.getByRole("button", { name: "Delete ruleset" }).click();
  const deleteDialog = page.getByRole("dialog", { name: `Delete “${renamedName}”?` });
  await expect(deleteDialog).toBeVisible();
  await deleteDialog.getByRole("button", { name: "Delete ruleset" }).click();
  await expect(page).toHaveURL(/\/rulesets\?deleted=1$/);
  await expect(page.getByRole("link", { name: renamedName, exact: true })).toHaveCount(0);
});
