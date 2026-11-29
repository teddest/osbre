import Link from "next/link";
import { Activity, ArrowRight, Blocks, Workflow } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { getServerSession } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const workspaces = [
  {
    id: "rulesets",
    title: "Rulesets",
    description: "Browse immutable versions and prepare JSON rule definitions.",
    icon: Blocks,
  },
  {
    id: "evaluations",
    title: "Evaluations",
    description: "Run facts against a selected version and inspect the result.",
    icon: Activity,
  },
];

export default async function HomePage() {
  const currentSession = await getServerSession().catch(() => null);

  return (
    <div className="min-h-screen">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center justify-between gap-osbre-sm px-osbre-lg py-osbre-xs">
          <Link aria-label="OSBRE Console home" className="inline-flex items-center gap-osbre-sm" href="/">
            <span className="grid size-9 place-items-center rounded-control bg-primary text-primary-foreground">
              <Workflow aria-hidden="true" className="size-4" />
            </span>
            <span className="flex flex-col leading-tight">
              <span className="text-osbre-body font-semibold tracking-tight">OSBRE</span>
              <span className="font-mono text-osbre-small text-muted-foreground">RULE WORKBENCH</span>
            </span>
          </Link>
          <nav aria-label="Page sections" className="flex items-center gap-osbre-xs">
            <Link className="rounded-control px-osbre-sm py-osbre-xs text-osbre-body text-muted-foreground hover:bg-secondary hover:text-foreground" href="#rulesets">
              Rulesets
            </Link>
            <Link className="rounded-control px-osbre-sm py-osbre-xs text-osbre-body text-muted-foreground hover:bg-secondary hover:text-foreground" href="#evaluations">
              Evaluations
            </Link>
            {currentSession ? (
              <>
                <span className="px-osbre-sm text-osbre-small text-muted-foreground">
                  {currentSession.session.displayName ?? currentSession.session.subject}
                </span>
                <form action="/auth/logout" method="post">
                  <Button size="sm" variant="outline" type="submit">Sign out</Button>
                </form>
              </>
            ) : (
              <Link className="rounded-control bg-primary px-osbre-md py-osbre-xs text-osbre-body font-medium text-primary-foreground hover:opacity-90" href="/auth/login">
                Sign in
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-col gap-osbre-2xl px-osbre-lg py-osbre-2xl">
        <section className="max-w-3xl space-y-osbre-xs">
          <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">
            OSBRE / Workbench
          </p>
          <div className="flex flex-wrap items-center gap-osbre-sm">
            <h1 className="text-osbre-heading font-semibold">Rules, clearly.</h1>
            <Badge variant="outline">Scaffold</Badge>
          </div>
          <p className="max-w-2xl text-osbre-body text-muted-foreground">
            A focused workspace for authoring versioned rules and understanding deterministic evaluations.
            API-backed workflows are the next step.
          </p>
        </section>

        <section aria-label="Workbench areas" className="grid gap-osbre-md md:grid-cols-2">
          {workspaces.map(({ id, title, description, icon: Icon }) => (
            <Card className="transition-colors hover:border-foreground/20" id={id} key={id}>
              <CardHeader>
                <span className="grid size-10 place-items-center rounded-control bg-secondary text-foreground">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <CardTitle>{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent>
                <CardFooter className="-mx-osbre-lg -mb-osbre-lg justify-between border-t border-border pt-osbre-md">
                  <span className="font-mono text-osbre-small text-muted-foreground">Not connected</span>
                  <Button disabled size="sm" variant="outline">
                    Coming soon <ArrowRight aria-hidden="true" />
                  </Button>
                </CardFooter>
              </CardContent>
            </Card>
          ))}
        </section>

        <Card className="border-dashed">
          <CardContent className="flex flex-col gap-osbre-xs py-osbre-lg sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-osbre-xxs">
              <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">
                Integration
              </p>
              <CardTitle>Built around the OSBRE API</CardTitle>
              <CardDescription>
                The same-origin GraphQL proxy is ready. Rule definitions remain data-only, and the API owns validation and evaluation.
              </CardDescription>
            </div>
            <Badge variant="secondary">API workflows pending</Badge>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
