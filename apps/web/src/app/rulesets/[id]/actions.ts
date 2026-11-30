"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWebSession } from "@/lib/auth/dal";
import { GraphQLRequestError, requestGraphQL, type ValidationIssue } from "@/lib/api/graphql";

export interface DraftSaveState {
  status: "idle" | "valid" | "saved" | "invalid" | "error";
  message?: string;
  issues: ValidationIssue[];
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

const updateMutation = `
  mutation UpdateDraft($versionId: ID!, $definition: JSON!) {
    updateDraftRulesetVersion(versionId: $versionId, definition: $definition) { id version status }
  }
`;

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
      return { status: "valid", message: "This rule definition is valid. You can save the draft when you’re ready.", issues: [] };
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
  return { status: "saved", message: "Draft saved. Your changes are ready for review.", issues: [] };
}
