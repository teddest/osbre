import Link from "next/link";
import { Activity, ArrowRight, Blocks } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ConsoleHeader } from "@/components/console-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireWebSession } from "@/lib/auth/dal";

const workspaces = [
  {
    id: "rulesets",
    title: "Rulesets",
    description: "Browse business rules, validate definitions, and create versioned drafts.",
    icon: Blocks,
  },
  {
    id: "evaluations",
    title: "Evaluations",
    description: "Run facts against an active ruleset version and inspect the result.",
    icon: Activity,
  },
];

export default async function HomePage() {
  const currentSession = await requireWebSession();

  return (
    <div className="min-h-screen">
      <ConsoleHeader identity={currentSession.session.displayName ?? currentSession.session.subject} />

      <main className="mx-auto flex w-full max-w-7xl flex-col gap-osbre-2xl px-osbre-lg py-osbre-2xl">
        <section className="max-w-3xl space-y-osbre-xs">
          <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">
            OSBRE / Workbench
          </p>
          <div className="flex flex-wrap items-center gap-osbre-sm">
            <h1 className="text-osbre-heading font-semibold">Rules, clearly.</h1>
            <Badge variant="outline">Workbench</Badge>
          </div>
          <p className="max-w-2xl text-osbre-body text-muted-foreground">
            Author versioned business rules and build confidence in deterministic decisions.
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
                  {id === "rulesets" ? (
                    <>
                      <span className="font-mono text-osbre-small text-muted-foreground">API connected</span>
                      <Link className={buttonVariants({ size: "sm", variant: "outline" })} href="/rulesets">
                        Browse rulesets <ArrowRight aria-hidden="true" />
                      </Link>
                    </>
                  ) : (
                    <>
                      <span className="font-mono text-osbre-small text-muted-foreground">API connected</span>
                      <Link className={buttonVariants({ size: "sm", variant: "outline" })} href="/evaluations">
                        Run evaluation <ArrowRight aria-hidden="true" />
                      </Link>
                    </>
                  )}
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
                Ruleset workflows and persisted evaluations use the authenticated GraphQL API.
              </CardDescription>
            </div>
            <Link className={buttonVariants({ variant: "outline" })} href="/evaluations">Open evaluations <ArrowRight aria-hidden="true" /></Link>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
