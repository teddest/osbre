import Link from "next/link";
import { Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ConsoleHeader({ identity }: { identity: string }) {
  return (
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
        <nav aria-label="Main navigation" className="flex items-center gap-osbre-xs">
          <Link className="rounded-control px-osbre-sm py-osbre-xs text-osbre-body text-muted-foreground hover:bg-secondary hover:text-foreground" href="/rulesets">
            Rulesets
          </Link>
          <Link className="rounded-control px-osbre-sm py-osbre-xs text-osbre-body text-muted-foreground hover:bg-secondary hover:text-foreground" href="/#evaluations">
            Evaluations
          </Link>
          <span className="hidden px-osbre-sm text-osbre-small text-muted-foreground sm:inline">
            {identity}
          </span>
          <form action="/auth/logout" method="post">
            <Button size="sm" variant="outline" type="submit">Sign out</Button>
          </form>
        </nav>
      </div>
    </header>
  );
}
