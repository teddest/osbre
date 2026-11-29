import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, Braces, ListChecks } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ConsoleHeader } from "@/components/console-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWebSession } from "@/lib/auth/dal";
import { requestGraphQL } from "@/lib/api/graphql";

interface RulesetVersion {
  id: string;
  version: number;
  status: string;
  definition: unknown;
}

interface RulesetDetails {
  id: string;
  key: string;
  name: string;
  description: string | null;
  createdAt: string;
  activeVersion: RulesetVersion | null;
  latestVersion: RulesetVersion | null;
}

interface RuleSummary {
  id: string;
  priority: number | null;
  actions: string[];
}

const detailQuery = `
  query GetRuleset($id: ID!) {
    ruleset(id: $id) {
      id key name description createdAt
      activeVersion { id version status }
      latestVersion { id version status definition }
    }
  }
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function summarizeRules(definition: unknown): RuleSummary[] {
  if (!isRecord(definition) || !Array.isArray(definition.rules)) return [];
  return definition.rules.flatMap((value) => {
    if (!isRecord(value)) return [];
    return [{
      id: typeof value.id === "string" ? value.id : "Unnamed rule",
      priority: typeof value.priority === "number" ? value.priority : null,
      actions: Array.isArray(value.actions)
        ? value.actions.flatMap((action) => isRecord(action) && typeof action.type === "string" ? [action.type] : [])
        : [],
    }];
  });
}

export default async function RulesetDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const currentSession = await requireWebSession();
  const { id } = await params;
  let ruleset: RulesetDetails | null = null;
  let loadError = false;

  try {
    const data = await requestGraphQL<{ ruleset: RulesetDetails | null }>(currentSession.session, detailQuery, { id });
    ruleset = data.ruleset;
  } catch {
    loadError = true;
  }

  if (!loadError && !ruleset) notFound();
  const ruleSummaries = ruleset?.latestVersion ? summarizeRules(ruleset.latestVersion.definition) : [];

  return (
    <div className="min-h-screen">
      <ConsoleHeader identity={currentSession.session.displayName ?? currentSession.session.subject} />
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-osbre-xl px-osbre-lg py-osbre-2xl">
        <Link className="inline-flex items-center gap-osbre-xs text-osbre-body text-muted-foreground hover:text-foreground" href="/rulesets">
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to rulesets
        </Link>

        {loadError ? (
          <Card>
            <CardContent className="space-y-osbre-sm py-osbre-xl">
              <h1 className="text-osbre-subheading font-semibold">Ruleset details are unavailable.</h1>
              <p className="text-osbre-body text-muted-foreground">Check that the API is running and try again.</p>
              <Link className={buttonVariants({ variant: "outline" })} href="/rulesets">Return to rulesets</Link>
            </CardContent>
          </Card>
        ) : ruleset && (
          <>
            <section className="space-y-osbre-sm">
              <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Workbench / Rulesets / Detail</p>
              <div className="flex flex-wrap items-start justify-between gap-osbre-md">
                <div className="space-y-osbre-xs">
                  <div className="flex flex-wrap items-center gap-osbre-sm">
                    <h1 className="text-osbre-heading font-semibold">{ruleset.name}</h1>
                    <Badge variant={ruleset.activeVersion ? "info" : "secondary"}>
                      {ruleset.activeVersion ? `Active v${ruleset.activeVersion.version}` : "No active version"}
                    </Badge>
                  </div>
                  <p className="font-mono text-osbre-small text-muted-foreground">{ruleset.key}</p>
                  {ruleset.description && <p className="max-w-3xl text-osbre-body text-muted-foreground">{ruleset.description}</p>}
                </div>
                <Link className={buttonVariants({ variant: "outline" })} href="/rulesets">
                  All rulesets <ArrowRight aria-hidden="true" />
                </Link>
              </div>
            </section>

            <div className="grid gap-osbre-md md:grid-cols-3">
              <Card>
                <CardHeader>
                  <CardDescription>Latest version</CardDescription>
                  <CardTitle>{ruleset.latestVersion ? `Version ${ruleset.latestVersion.version}` : "Not created"}</CardTitle>
                </CardHeader>
                <CardContent>
                  {ruleset.latestVersion ? <Badge variant={ruleset.latestVersion.status === "active" ? "info" : "outline"}>{ruleset.latestVersion.status}</Badge> : <p className="text-osbre-small text-muted-foreground">No version is available.</p>}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardDescription>Active version</CardDescription>
                  <CardTitle>{ruleset.activeVersion ? `Version ${ruleset.activeVersion.version}` : "Not active"}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-osbre-small text-muted-foreground">
                    {ruleset.activeVersion ? "Used by evaluations that select the active ruleset." : "Publish and activate a version before evaluating against this ruleset."}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardDescription>Created</CardDescription>
                  <CardTitle>{new Date(ruleset.createdAt).toLocaleDateString()}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="font-mono text-osbre-small text-muted-foreground">{ruleset.id}</p>
                </CardContent>
              </Card>
            </div>

            {ruleset.latestVersion ? (
              <Card>
                <CardHeader>
                  <div className="flex items-center gap-osbre-sm">
                    <ListChecks aria-hidden="true" className="size-5 text-muted-foreground" />
                    <CardTitle>Rules in version {ruleset.latestVersion.version}</CardTitle>
                  </div>
                  <CardDescription>
                    {ruleSummaries.length} rule{ruleSummaries.length === 1 ? "" : "s"} in this immutable version.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-osbre-md">
                  {ruleSummaries.length > 0 ? (
                    <ul className="divide-y divide-border rounded-card border border-border">
                      {ruleSummaries.map((rule) => (
                        <li className="flex flex-wrap items-center justify-between gap-osbre-sm p-osbre-md" key={rule.id}>
                          <div className="space-y-osbre-xxs">
                            <p className="font-mono text-osbre-body font-medium">{rule.id}</p>
                            <p className="text-osbre-small text-muted-foreground">
                              {rule.actions.length > 0 ? rule.actions.join(", ") : "No command actions"}
                            </p>
                          </div>
                          {rule.priority !== null && <Badge variant="outline">Priority {rule.priority}</Badge>}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-osbre-body text-muted-foreground">This version does not contain any rules.</p>
                  )}
                  <details className="rounded-control border border-border bg-background">
                    <summary className="flex cursor-pointer items-center gap-osbre-xs p-osbre-md text-osbre-body font-medium">
                      <Braces aria-hidden="true" className="size-4" />
                      View definition JSON
                    </summary>
                    <pre className="overflow-x-auto border-t border-border p-osbre-md font-mono text-osbre-small leading-relaxed">{JSON.stringify(ruleset.latestVersion.definition, null, 2)}</pre>
                  </details>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="py-osbre-xl">
                  <p className="font-medium">No ruleset version yet</p>
                  <p className="mt-osbre-xs text-osbre-body text-muted-foreground">Create a draft to add the first business rules.</p>
                </CardContent>
              </Card>
            )}
          </>
        )}
      </main>
    </div>
  );
}
