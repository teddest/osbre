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

const MAX_GRAPHQL_RESPONSE_BYTES = 4_194_304;

async function readBoundedJson(response: Response): Promise<unknown> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null && /^\d+$/.test(declaredLength) && Number(declaredLength) > MAX_GRAPHQL_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new RangeError("GraphQL response exceeds limit");
  }
  if (!response.body) throw new SyntaxError("GraphQL response body is empty");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_GRAPHQL_RESPONSE_BYTES) {
        await reader.cancel();
        throw new RangeError("GraphQL response exceeds limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)) as unknown;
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
    const loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(configuredUrl.hostname.toLowerCase());
    if (
      !["http:", "https:"].includes(configuredUrl.protocol) ||
      configuredUrl.username ||
      configuredUrl.password ||
      (configuredUrl.protocol !== "https:" && !loopback)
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
    const decoded = await readBoundedJson(response);
    if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) throw new SyntaxError("Expected a JSON object");
    payload = decoded as GraphQLResponse<T>;
  } catch {
    throw new GraphQLRequestError("The API returned an unreadable or oversized response");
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
