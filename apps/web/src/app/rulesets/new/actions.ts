"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWebSession } from "@/lib/auth/dal";
import { GraphQLRequestError, requestGraphQL, type ValidationIssue } from "@/lib/api/graphql";

export interface RulesetFormState {
  status: "idle" | "valid" | "invalid" | "error";
  message?: string;
  issues: ValidationIssue[];
}

const validateMutation = `
  mutation ValidateRuleset($definition: JSON!) {
    validateRuleset(definition: $definition) {
      valid
      issues { path code message }
    }
  }
`;

const createMutation = `
  mutation CreateRuleset($input: CreateRulesetInput!) {
    createRuleset(input: $input) { id rulesetId version status }
  }
`;

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function submitRuleset(
  _previousState: RulesetFormState,
  formData: FormData,
): Promise<RulesetFormState> {
  const intent = field(formData, "intent");
  const key = field(formData, "key");
  const name = field(formData, "name");
  const description = field(formData, "description");
  const definitionText = field(formData, "definition");

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key) || key.length > 128) {
    return { status: "error", message: "Use a lowercase key with letters, numbers, and hyphens (up to 128 characters).", issues: [] };
  }
  if (!name || name.length > 160) {
    return { status: "error", message: "Enter a name (up to 160 characters).", issues: [] };
  }
  if (description.length > 500) {
    return { status: "error", message: "Keep the description under 500 characters.", issues: [] };
  }

  let definition: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(definitionText);
    if (!isRecord(parsed)) throw new Error("The rule definition must be a JSON object.");
    definition = { ...parsed, id: key, version: 1, operatorVersion: "v1" };
  } catch {
    return { status: "error", message: "The generated ruleset definition could not be read. Review the form or re-import the decision table.", issues: [] };
  }

  const { session } = await requireWebSession();
  try {
    const validation = await requestGraphQL<{
      validateRuleset: { valid: boolean; issues: ValidationIssue[] };
    }>(session, validateMutation, { definition });

    if (!validation.validateRuleset.valid) {
      return {
        status: "invalid",
        message: "Fix the rule definition issues before creating this ruleset.",
        issues: validation.validateRuleset.issues,
      };
    }
    if (intent === "validate") {
      return { status: "valid", message: "Definition is valid. You can now create the draft.", issues: [] };
    }
    if (intent !== "create") {
      return { status: "error", message: "Choose whether to validate or create the draft.", issues: [] };
    }

    await requestGraphQL(session, createMutation, {
      input: {
        key,
        name,
        ...(description ? { description } : {}),
        definition,
      },
    });
  } catch (error) {
    if (error instanceof GraphQLRequestError && error.issues.length > 0) {
      return {
        status: "invalid",
        message: error.message,
        issues: error.issues,
      };
    }
    return {
      status: "error",
      message: error instanceof GraphQLRequestError && error.code === "UNAUTHENTICATED"
        ? "Your session has expired. Sign in again and retry."
        : error instanceof GraphQLRequestError && error.code === "FORBIDDEN"
          ? "You do not have permission to create rulesets."
          : "Could not save this ruleset. Check that its key is unique, then try again.",
      issues: [],
    };
  }

  revalidatePath("/rulesets");
  redirect("/rulesets?created=1");
}
