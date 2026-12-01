"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWebSession } from "@/lib/auth/dal";
import { GraphQLRequestError, requestGraphQL, type ValidationIssue } from "@/lib/api/graphql";

export interface DraftSaveState {
  status: "idle" | "valid" | "saved" | "invalid" | "error";
  message?: string;
  savedDefinition?: string;
  issues: ValidationIssue[];
}

export interface DraftPreviewState {
  status: "idle" | "complete" | "error";
  message?: string;
  commands: Array<{ type: string; payload: unknown; ruleId: string }>;
  firedRuleCount: number;
  limited: boolean;
  queryResults: unknown[];
}

export interface DefinitionValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  message?: string;
}

export interface DeleteRulesetState {
  status: "idle" | "error";
  message?: string;
}

export interface RenameRulesetState {
  status: "idle" | "error";
  message?: string;
}

const validateMutation = `
  mutation ValidateRuleset($definition: JSON!) {
    validateRuleset(definition: $definition) { valid issues { path code message } }
  }
`;

const createDraftMutation = `
  mutation CreateRulesetDraft($rulesetId: ID!, $definition: JSON!) {
    createRulesetDraft(rulesetId: $rulesetId, definition: $definition) { id version status }
  }
`;

const previewMutation = `
  mutation PreviewRuleset($definition: JSON!, $facts: JSON!, $traceMode: String, $queries: [QueryRequestInput!]) {
    previewRuleset(definition: $definition, facts: $facts, traceMode: $traceMode, queries: $queries) {
      status terminationReason commands metrics queryResults
    }
  }
`;

const updateMutation = `
  mutation UpdateDraft($versionId: ID!, $definition: JSON!) {
    updateDraftRulesetVersion(versionId: $versionId, definition: $definition) { id version status }
  }
`;

const deleteRulesetMutation = `
  mutation DeleteRuleset($rulesetId: ID!) {
    deleteRuleset(rulesetId: $rulesetId)
  }
`;

const renameRulesetMutation = `
  mutation RenameRuleset($rulesetId: ID!, $name: String!) {
    renameRuleset(rulesetId: $rulesetId, name: $name)
  }
`;

export async function validateDecisionTableImport(definition: unknown): Promise<DefinitionValidationResult> {
  const { session } = await requireWebSession();
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(definition);
  } catch {
    return { valid: false, issues: [], message: "This file contains values that cannot be validated." };
  }
  if (serialized === undefined || serialized.length > 500_000) {
    return { valid: false, issues: [], message: "Keep decision table files under 500 KB." };
  }
  if (typeof definition !== "object" || definition === null || Array.isArray(definition) || (definition as Record<string, unknown>).kind !== "decisionTable") {
    return { valid: false, issues: [], message: "Choose a native decision table JSON file." };
  }
  try {
    const response = await requestGraphQL<{
      validateRuleset: { valid: boolean; issues: ValidationIssue[] };
    }>(session, validateMutation, { definition });
    return response.validateRuleset;
  } catch (error) {
    return {
      valid: false,
      issues: error instanceof GraphQLRequestError ? error.issues : [],
      message: error instanceof GraphQLRequestError && error.code === "FORBIDDEN"
        ? "You do not have permission to import decision tables."
        : "Could not validate this file. Check your connection and try again.",
    };
  }
}

export async function previewDraft(
  _previousState: DraftPreviewState,
  formData: FormData,
): Promise<DraftPreviewState> {
  let definition: unknown;
  let facts: unknown;
  let queries: unknown;
  const factsText = String(formData.get("facts") ?? "");
  const queriesText = String(formData.get("queries") ?? "[]");
  if (factsText.length > 100_000 || queriesText.length > 50_000) {
    return { status: "error", message: "Sample facts are limited to 100 KB and query requests to 50 KB.", commands: [], firedRuleCount: 0, limited: false, queryResults: [] };
  }
  try {
    definition = JSON.parse(String(formData.get("definition") ?? ""));
    facts = JSON.parse(factsText);
    queries = JSON.parse(queriesText);
    if (!Array.isArray(facts) || !Array.isArray(queries)) throw new Error("Facts and queries must be lists.");
  } catch {
    return { status: "error", message: "The sample details could not be read. Check the values and try again.", commands: [], firedRuleCount: 0, limited: false, queryResults: [] };
  }

  const { session } = await requireWebSession();
  try {
    const response = await requestGraphQL<{
      previewRuleset: {
        status: string;
        terminationReason: string;
        commands: Array<{ type: string; payload: unknown; ruleId: string }>;
        metrics: { firedRuleCount: number };
        queryResults: unknown[];
      };
    }>(session, previewMutation, { definition, facts, traceMode: "summary", queries });
    return {
      status: "complete",
      message: response.previewRuleset.status === "limited"
        ? "The test reached a safety limit. Review the rule behavior before publishing."
        : "Test complete. This preview does not change the active ruleset.",
      commands: response.previewRuleset.commands,
      firedRuleCount: response.previewRuleset.metrics.firedRuleCount,
      limited: response.previewRuleset.status === "limited",
      queryResults: response.previewRuleset.queryResults,
    };
  } catch (error) {
    return {
      status: "error",
      message: error instanceof GraphQLRequestError && error.code === "FORBIDDEN"
        ? "You do not have permission to test this ruleset."
        : error instanceof GraphQLRequestError
          ? error.message
          : "Could not run this test. Check your connection and try again.",
      commands: [],
      firedRuleCount: 0,
      limited: false,
      queryResults: [],
    };
  }
}

export async function renameRuleset(
  rulesetId: string,
  _previousState: RenameRulesetState,
  formData: FormData,
): Promise<RenameRulesetState> {
  const nameValue = String(formData.get("name") ?? "").trim();
  if (!nameValue || nameValue.length > 160) {
    return { status: "error", message: "Enter a display name from 1 to 160 characters." };
  }

  const { session } = await requireWebSession();
  try {
    await requestGraphQL<{ renameRuleset: boolean }>(session, renameRulesetMutation, { rulesetId, name: nameValue });
  } catch (error) {
    if (error instanceof GraphQLRequestError) {
      if (error.code === "FORBIDDEN") return { status: "error", message: "You do not have permission to rename rulesets." };
      if (error.code === "RULESET_NAME_CONFLICT") return { status: "error", message: "Another ruleset in this tenant already uses that display name." };
      if (error.code === "RULESET_NOT_FOUND") return { status: "error", message: "This ruleset is no longer available." };
    }
    return { status: "error", message: "Could not rename this ruleset. Check your connection and try again." };
  }

  revalidatePath("/rulesets");
  revalidatePath(`/rulesets/${rulesetId}`);
  redirect(`/rulesets/${rulesetId}?renamed=1`);
}

export async function deleteRuleset(
  rulesetId: string,
  _previousState: DeleteRulesetState,
  formData: FormData,
): Promise<DeleteRulesetState> {
  if (String(formData.get("confirmation") ?? "") !== "delete") {
    return { status: "error", message: "Confirm deletion before continuing." };
  }

  const { session } = await requireWebSession();
  try {
    await requestGraphQL<{ deleteRuleset: boolean }>(session, deleteRulesetMutation, { rulesetId });
  } catch (error) {
    if (error instanceof GraphQLRequestError) {
      if (error.code === "FORBIDDEN") return { status: "error", message: "You do not have permission to delete rulesets." };
      if (error.code === "RULESET_HAS_EVALUATIONS") return { status: "error", message: "This ruleset has saved evaluations, so it was kept to preserve their history." };
      if (error.code === "RULESET_NOT_FOUND") return { status: "error", message: "This ruleset was already deleted or is no longer available." };
    }
    return { status: "error", message: "Could not delete this ruleset. Check your connection and try again." };
  }

  revalidatePath("/rulesets");
  redirect("/rulesets?deleted=1");
}

export async function publishDraft(rulesetId: string, versionId: string, _formData: FormData): Promise<never> {
  void _formData;
  const { session } = await requireWebSession();
  await requestGraphQL(session, `mutation PublishDraft($versionId: ID!) { publishRulesetVersion(versionId: $versionId) { id status } }`, { versionId });
  revalidatePath(`/rulesets/${rulesetId}`);
  redirect(`/rulesets/${rulesetId}`);
}

export async function activateVersion(rulesetId: string, versionId: string, _formData: FormData): Promise<never> {
  void _formData;
  const { session } = await requireWebSession();
  await requestGraphQL(session, `mutation ActivateVersion($versionId: ID!) { activateRulesetVersion(versionId: $versionId) { id status } }`, { versionId });
  revalidatePath(`/rulesets/${rulesetId}`);
  redirect(`/rulesets/${rulesetId}`);
}

export async function startDraft(rulesetId: string, definition: unknown, _formData: FormData): Promise<never> {
  void _formData;
  const { session } = await requireWebSession();
  await requestGraphQL(session, createDraftMutation, { rulesetId, definition });
  revalidatePath(`/rulesets/${rulesetId}`);
  redirect(`/rulesets/${rulesetId}`);
}

export async function saveDraft(
  rulesetId: string,
  versionId: string,
  _previousState: DraftSaveState,
  formData: FormData,
): Promise<DraftSaveState> {
  let definition: unknown;
  try {
    definition = JSON.parse(String(formData.get("definition") ?? ""));
  } catch {
    return { status: "error", message: "The generated rule definition could not be read. Review the form and try again.", issues: [] };
  }

  const { session } = await requireWebSession();
  try {
    const validation = await requestGraphQL<{
      validateRuleset: { valid: boolean; issues: ValidationIssue[] };
    }>(session, validateMutation, { definition });
    if (!validation.validateRuleset.valid) {
      return {
        status: "invalid",
        message: "A few details need attention before this draft can be saved.",
        issues: validation.validateRuleset.issues,
      };
    }
    if (String(formData.get("intent") ?? "") === "validate") {
      return { status: "valid", message: "This rule definition is valid. No changes were saved.", issues: [] };
    }
    if (String(formData.get("intent") ?? "") !== "save") {
      return { status: "error", message: "Choose whether to validate or save the draft.", issues: [] };
    }

    await requestGraphQL(session, updateMutation, { versionId, definition });
  } catch (error) {
    if (error instanceof GraphQLRequestError && error.issues.length > 0) {
      return { status: "invalid", message: error.message, issues: error.issues };
    }
    return {
      status: "error",
      message: error instanceof GraphQLRequestError && error.code === "FORBIDDEN"
        ? "You do not have permission to change this draft."
        : error instanceof GraphQLRequestError && error.code === "RULESET_VERSION_NOT_EDITABLE"
          ? "This version is no longer a draft, so it can’t be changed."
          : "Could not save this draft. Check your connection and try again.",
      issues: [],
    };
  }

  revalidatePath(`/rulesets/${rulesetId}`);
  return {
    status: "saved",
    message: "Draft saved. Your changes are ready for review.",
    savedDefinition: JSON.stringify(definition),
    issues: [],
  };
}
