import Link from "next/link";
import { ArrowLeft, ArrowRight, Plus, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConsoleHeader } from "@/components/console-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireWebSession } from "@/lib/auth/dal";
import { requestGraphQL } from "@/lib/api/graphql";

interface RulesetSummary {
  id: string;
  key: string;
  name: string;
  description: string | null;
  activeVersionId: string | null;
  createdAt: string;
}

interface RulesetConnection {
  nodes: RulesetSummary[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

const listQuery = `
  query ListRulesets($first: Int!, $after: String, $search: String) {
    rulesets(first: $first, after: $after, search: $search) {
      nodes { id key name description activeVersionId createdAt }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

function queryValue(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export default async function RulesetsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const currentSession = await requireWebSession();
  const params = await searchParams;
  const search = (queryValue(params.search) ?? "").trim().slice(0, 100);
  const after = queryValue(params.after) ?? null;
  const created = queryValue(params.created) === "1";

  let connection: RulesetConnection | null = null;
  let loadError = false;
  try {
    const data = await requestGraphQL<{ rulesets: RulesetConnection }>(currentSession.session, listQuery, {
      first: 20,
      after,
      search: search || null,
    });
    connection = data.rulesets;
  } catch {
    loadError = true;
  }

  const nextHref = connection?.pageInfo.endCursor
    ? `/rulesets?${new URLSearchParams({ ...(search ? { search } : {}), after: connection.pageInfo.endCursor }).toString()}`
    : undefined;

  return (
    <div className="min-h-screen">
      <ConsoleHeader identity={currentSession.session.displayName ?? currentSession.session.subject} />
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-osbre-xl px-osbre-lg py-osbre-2xl">
        <div className="flex flex-wrap items-end justify-between gap-osbre-md">
          <div className="space-y-osbre-xs">
            <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Workbench / Rulesets</p>
            <h1 className="text-osbre-heading font-semibold">Rulesets</h1>
            <p className="max-w-2xl text-osbre-body text-muted-foreground">
              Manage versioned business rules. Draft definitions are validated by the API before they are saved.
            </p>
          </div>
          <Link className={buttonVariants()} href="/rulesets/new"><Plus aria-hidden="true" /> New ruleset</Link>
        </div>

        {created && (
          <div role="status" className="rounded-control border border-osbre-link/30 bg-osbre-link-soft/40 p-osbre-md text-osbre-body">
            Draft created. It is ready for review and publication.
          </div>
        )}

        <form action="/rulesets" className="flex flex-wrap items-end gap-osbre-sm" method="get">
          <label className="grid min-w-60 flex-1 gap-osbre-xxs text-osbre-small font-medium" htmlFor="ruleset-search">
            Search rulesets
            <input
              className="min-h-11 rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring"
              id="ruleset-search"
              maxLength={100}
              name="search"
              placeholder="Search by name or key"
              type="search"
              defaultValue={search}
            />
          </label>
          <Button size="sm" variant="outline" type="submit"><Search aria-hidden="true" /> Search</Button>
          {search && <Link className={buttonVariants({ size: "sm", variant: "ghost" })} href="/rulesets">Clear</Link>}
        </form>

        {loadError ? (
          <Card>
            <CardContent className="py-osbre-xl">
              <p className="font-medium">Rulesets are unavailable right now.</p>
              <p className="mt-osbre-xs text-osbre-body text-muted-foreground">Check that the API is running and try again.</p>
            </CardContent>
          </Card>
        ) : connection && connection.nodes.length > 0 ? (
          <Card>
            <ul aria-label="Ruleset results" className="divide-y divide-border">
              {connection.nodes.map((ruleset) => (
                <li className="flex flex-wrap items-center justify-between gap-osbre-md p-osbre-lg" key={ruleset.id}>
                  <div className="min-w-0 flex-1 space-y-osbre-xxs">
                    <div className="flex flex-wrap items-center gap-osbre-sm">
                      <h2 className="text-osbre-subheading font-semibold">
                        <Link className="hover:text-osbre-link" href={`/rulesets/${ruleset.id}`}>{ruleset.name}</Link>
                      </h2>
                      <Badge variant={ruleset.activeVersionId ? "default" : "secondary"}>
                        {ruleset.activeVersionId ? "Active" : "Draft only"}
                      </Badge>
                    </div>
                    <p className="font-mono text-osbre-small text-muted-foreground">{ruleset.key}</p>
                    {ruleset.description && <p className="text-osbre-body text-muted-foreground">{ruleset.description}</p>}
                  </div>
                  <div className="flex items-center gap-osbre-md">
                    <time className="text-osbre-small text-muted-foreground" dateTime={ruleset.createdAt}>
                      {new Date(ruleset.createdAt).toLocaleDateString()}
                    </time>
                    <Link className="inline-flex items-center gap-osbre-xxs text-osbre-small font-medium text-osbre-link hover:underline" href={`/rulesets/${ruleset.id}`}>
                      View details <ArrowRight aria-hidden="true" className="size-4" />
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
            {connection.pageInfo.hasNextPage && nextHref && (
              <div className="flex justify-end border-t border-border p-osbre-md">
                <Link className={buttonVariants({ size: "sm", variant: "outline" })} href={nextHref}>Next page <ArrowRight aria-hidden="true" /></Link>
              </div>
            )}
          </Card>
        ) : (
          <Card>
            <CardContent className="flex flex-col items-start gap-osbre-sm py-osbre-2xl">
              <Badge variant="outline">No results</Badge>
              <div className="space-y-osbre-xxs">
                <h2 className="text-osbre-subheading font-semibold">{search ? "No matching rulesets" : "Your ruleset library is empty"}</h2>
                <p className="max-w-2xl text-osbre-body text-muted-foreground">
                  {search
                    ? "Try a different name or key, or clear the search."
                    : "Local development seeds example pricing, shipping, and expense-approval rules. Start the stack or run the demo seed command to add them."}
                </p>
              </div>
              <div className="flex flex-wrap gap-osbre-sm">
                {search && <Link className={buttonVariants({ variant: "outline" })} href="/rulesets"><ArrowLeft aria-hidden="true" /> Clear search</Link>}
                <Link className={buttonVariants()} href="/rulesets/new"><Plus aria-hidden="true" /> Create ruleset</Link>
              </div>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
