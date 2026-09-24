export type ApplicationErrorCode =
  | "RULESET_NOT_FOUND"
  | "RULESET_VERSION_NOT_FOUND"
  | "RULESET_VERSION_NOT_PUBLISHABLE"
  | "RULESET_VERSION_NOT_ACTIVATABLE"
  | "RULESET_VERSION_NOT_EVALUATABLE"
  | "NO_ACTIVE_RULESET_VERSION"
  | "EVALUATION_NOT_FOUND";

export class ApplicationError extends Error {
  constructor(
    readonly code: ApplicationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ApplicationError";
  }
}
