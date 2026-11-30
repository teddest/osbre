import Link from "next/link";
import { ArrowLeft, ArrowRight, CircleAlert, Play } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConsoleHeader } from "@/components/console-header";
import { requireWebSession } from "@/lib/auth/dal";
import { requestGraphQL } from "@/lib/api/graphql";
import { EvaluationWorkbench, type EvaluationTarget } from "./evaluation-workbench";

interface RulesetConnection {
  nodes: Array<{
    id: string;
    key: string;
    name: string;
    activeVersion: { id: string; version: number; status: string } | null;
  }>;
}

const listQuery = `
  query ListEvaluationTargets($first: Int!) {
    rulesets(first: $first) {
      nodes { id key name activeVersion { id version status } }
    }
  }
`;

export default async function EvaluationsPage() {
  const currentSession = await requireWebSession();
  let targets: EvaluationTarget[] = [];
  let loadError = false;

  try {
    const data = await requestGraphQL<{ rulesets: RulesetConnection }>(currentSession.session, listQuery, { first: 100 });
    targets = data.rulesets.nodes
      .filter((ruleset) => ruleset.activeVersion && ruleset.activeVersion.status !== "draft")
      .map((ruleset) => ({
        rulesetId: ruleset.id,
        versionId: ruleset.activeVersion!.id,
        name: ruleset.name,
        key: ruleset.key,
        version: ruleset.activeVersion!.version,
      }));
  } catch {
    loadError = true;
  }

  return (
    <div className="min-h-screen">
      <ConsoleHeader identity={currentSession.session.displayName ?? currentSession.session.subject} />
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-osbre-xl px-osbre-lg py-osbre-2xl">
        <Link className="inline-flex items-center gap-osbre-xs text-osbre-body text-muted-foreground hover:text-foreground" href="/">
          <ArrowLeft aria-hidden="true" className="size-4" />
          Workbench
        </Link>

        <section className="space-y-osbre-xs">
          <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">Workbench / Evaluations</p>
          <div className="flex flex-wrap items-center gap-osbre-sm">
            <h1 className="text-osbre-heading font-semibold">Evaluate rules</h1>
            <Badge variant="outline">Live versions only</Badge>
          </div>
          <p className="max-w-3xl text-osbre-body text-muted-foreground">
            Run input facts against an active immutable ruleset version. Results and the full execution trace are returned from the API.
          </p>
        </section>

        {loadError ? (
          <Card>
            <CardContent className="space-y-osbre-sm py-osbre-xl">
              <h2 className="text-osbre-subheading font-semibold">Evaluation targets are unavailable.</h2>
              <p className="text-osbre-body text-muted-foreground">Check that the API is running and that your account can read rulesets.</p>
              <Link className={buttonVariants({ variant: "outline" })} href="/rulesets">Browse rulesets <ArrowRight aria-hidden="true" /></Link>
            </CardContent>
          </Card>
        ) : targets.length > 0 ? (
          <EvaluationWorkbench targets={targets} />
        ) : (
          <Card>
            <CardHeader>
              <span className="grid size-10 place-items-center rounded-control bg-secondary text-muted-foreground">
                <CircleAlert aria-hidden="true" className="size-4" />
              </span>
              <CardTitle>No active versions to evaluate</CardTitle>
              <CardDescription>Publish and activate a ruleset version before running it with facts.</CardDescription>
            </CardHeader>
            <CardContent>
              <Link className={buttonVariants()} href="/rulesets">Browse rulesets <ArrowRight aria-hidden="true" /></Link>
            </CardContent>
          </Card>
        )}

        {targets.length > 0 && !loadError && (
          <p className="flex items-center gap-osbre-xs text-osbre-small text-muted-foreground">
            <Play aria-hidden="true" className="size-3.5" />
            Evaluations are persisted by the API. Facts and traces may contain sensitive data; only submit data permitted by your organization.
          </p>
        )}
      </main>
    </div>
  );
}
