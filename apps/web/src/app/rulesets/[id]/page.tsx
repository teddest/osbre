import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarDays, CircleDot, Layers3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConsoleHeader } from "@/components/console-header";
import { requireWebSession } from "@/lib/auth/dal";
import { requestGraphQL } from "@/lib/api/graphql";
import { RuleEditor } from "./rule-editor";
import { DecisionTableExportButtons } from "./decision-table-export";
import { DeleteRulesetButton } from "./delete-ruleset-button";
import { RenameRulesetButton } from "./rename-ruleset-button";

interface RulesetVersion {
  id: string;
  version: number;
  status: string;
  definition: unknown;
}

function isDecisionTableDefinition(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && (value as Record<string, unknown>).kind === "decisionTable";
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

const detailQuery = `
  query GetRuleset($id: ID!) {
    ruleset(id: $id) {
      id key name description createdAt
      activeVersion { id version status definition }
      latestVersion { id version status definition }
    }
  }
`;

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

  return (
    <div className="min-h-screen">
      <ConsoleHeader identity={currentSession.session.displayName ?? currentSession.session.subject} />
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-osbre-xl px-osbre-lg py-osbre-2xl">
        <Link className="inline-flex items-center gap-osbre-xs text-osbre-body text-muted-foreground hover:text-foreground" href="/rulesets">
          <ArrowLeft aria-hidden="true" className="size-4" />
          All rulesets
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
            <section className="space-y-osbre-lg">
              <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Workbench / Rulesets / Configure</p>
              <div className="flex flex-wrap items-start justify-between gap-osbre-lg">
                <div className="space-y-osbre-sm">
                  <div className="flex flex-wrap items-center gap-osbre-sm">
                    <h1 className="text-osbre-heading font-semibold">{ruleset.name}</h1>
                    <Badge variant={ruleset.activeVersion ? "info" : "secondary"}>
                      {ruleset.activeVersion ? `Active · v${ruleset.activeVersion.version}` : "No active version"}
                    </Badge>
                  </div>
                  <p className="font-mono text-osbre-small text-muted-foreground">{ruleset.key}</p>
                  {ruleset.description && <p className="max-w-3xl text-osbre-body text-muted-foreground">{ruleset.description}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-osbre-sm">
                  <RenameRulesetButton rulesetId={ruleset.id} currentName={ruleset.name} rulesetKey={ruleset.key} />
                  <DeleteRulesetButton rulesetId={ruleset.id} rulesetName={ruleset.name} />
                  <Link className={buttonVariants({ variant: "outline" })} href="/rulesets">
                    Ruleset library <ArrowRight aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </section>

            <div className="grid gap-osbre-md md:grid-cols-3">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-osbre-sm">
                  <div className="space-y-osbre-xxs"><CardDescription>Working version</CardDescription><CardTitle>{ruleset.latestVersion ? `Version ${ruleset.latestVersion.version}` : "Not created"}</CardTitle></div>
                  <Layers3 aria-hidden="true" className="size-5 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  {ruleset.latestVersion ? <Badge variant={ruleset.latestVersion.status === "active" ? "info" : ruleset.latestVersion.status === "draft" ? "info" : "outline"}>{ruleset.latestVersion.status}</Badge> : <p className="text-osbre-small text-muted-foreground">No version is available.</p>}
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-osbre-sm">
                  <div className="space-y-osbre-xxs"><CardDescription>Live version</CardDescription><CardTitle>{ruleset.activeVersion ? `Version ${ruleset.activeVersion.version}` : "Not active"}</CardTitle></div>
                  <CircleDot aria-hidden="true" className="size-5 text-muted-foreground" />
                </CardHeader>
                <CardContent className="space-y-osbre-sm">
                  <p className="text-osbre-small text-muted-foreground">{ruleset.activeVersion ? "Used for evaluations that select this ruleset." : "Publish and activate a version before using it in evaluations."}</p>
                  {ruleset.activeVersion
                    && ruleset.latestVersion?.id !== ruleset.activeVersion.id
                    && isDecisionTableDefinition(ruleset.activeVersion.definition) && (
                    <DecisionTableExportButtons
                      definition={ruleset.activeVersion.definition}
                      id={ruleset.key}
                      labelPrefix={`Export active v${ruleset.activeVersion.version}`}
                      version={ruleset.activeVersion.version}
                    />
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-osbre-sm">
                  <div className="space-y-osbre-xxs"><CardDescription>Created</CardDescription><CardTitle>{new Date(ruleset.createdAt).toLocaleDateString()}</CardTitle></div>
                  <CalendarDays aria-hidden="true" className="size-5 text-muted-foreground" />
                </CardHeader>
                <CardContent><p className="font-mono text-osbre-small text-muted-foreground">ID · {ruleset.id}</p></CardContent>
              </Card>
            </div>

            {ruleset.latestVersion ? (
              <RuleEditor
                definition={ruleset.latestVersion.definition}
                rulesetId={ruleset.id}
                status={ruleset.latestVersion.status}
                version={ruleset.latestVersion.version}
                versionId={ruleset.latestVersion.id}
              />
            ) : (
              <Card>
                <CardHeader><CardTitle>Build your first rule</CardTitle><CardDescription>Rules guide decisions by matching incoming facts and choosing an action.</CardDescription></CardHeader>
                <CardContent><p className="text-osbre-body text-muted-foreground">This ruleset does not have a version yet. Create a draft to start configuring rules.</p></CardContent>
              </Card>
            )}
          </>
        )}
      </main>
    </div>
  );
}
