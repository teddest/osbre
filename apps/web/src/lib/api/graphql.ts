import type { WebSession } from "@/lib/auth/session";

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}

interface GraphQLErrorPayload {
  message?: string;
  extensions?: {
    code?: string;
    issues?: ValidationIssue[];
  };
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: GraphQLErrorPayload[];
}

export class GraphQLRequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly issues: ValidationIssue[] = [],
  ) {
    super(message);
    this.name = "GraphQLRequestError";
  }
}

export async function requestGraphQL<T>(
  session: WebSession,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const apiOrigin = process.env.OSBRE_API_URL;
  if (!apiOrigin) throw new GraphQLRequestError("The API is not configured");

  let apiUrl: URL;
  try {
    const configuredUrl = new URL(apiOrigin);
    if (
      !["http:", "https:"].includes(configuredUrl.protocol) ||
      configuredUrl.username ||
      configuredUrl.password ||
      (process.env.NODE_ENV === "production" && configuredUrl.protocol !== "https:")
    ) throw new Error("Invalid API URL");
    apiUrl = new URL("/graphql", configuredUrl);
  } catch {
    throw new GraphQLRequestError("The API URL configuration is invalid");
  }

  let response: Response;
  try {
    response = await fetch(apiUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new GraphQLRequestError("The API could not be reached");
  }

  let payload: GraphQLResponse<T>;
  try {
    payload = await response.json() as GraphQLResponse<T>;
  } catch {
    throw new GraphQLRequestError("The API returned an unreadable response");
  }

  const firstError = payload.errors?.[0];
  if (!response.ok || firstError) {
    throw new GraphQLRequestError(
      firstError?.message ?? "The API request failed",
      firstError?.extensions?.code,
      Array.isArray(firstError?.extensions?.issues) ? firstError.extensions.issues : [],
    );
  }
  if (payload.data === undefined) throw new GraphQLRequestError("The API returned no data");
  return payload.data;
}
