import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Workflow } from "lucide-react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getServerSession } from "@/lib/auth/session";

export default async function SignInPage() {
  const session = await getServerSession();
  if (session) redirect("/");

  return (
    <main className="flex min-h-screen items-center justify-center px-osbre-lg py-osbre-2xl">
      <Card className="w-full max-w-lg">
        <CardHeader className="gap-osbre-md">
          <span className="grid size-10 place-items-center rounded-control bg-primary text-primary-foreground">
            <Workflow aria-hidden="true" className="size-4" />
          </span>
          <div className="space-y-osbre-xxs">
            <p className="font-mono text-osbre-eyebrow font-medium uppercase text-muted-foreground">
              OSBRE / Workbench
            </p>
            <CardTitle className="text-osbre-heading">Sign in to OSBRE</CardTitle>
            <CardDescription>
              Continue with your organization&apos;s identity provider to access the rules workbench.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-osbre-md">
          <Link
            className="inline-flex min-h-11 w-full items-center justify-center gap-osbre-xs rounded-control bg-primary px-osbre-md text-osbre-body font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            href="/auth/login"
          >
            Continue to sign in
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
          <p className="text-osbre-small text-muted-foreground">
            Your identity provider will verify your sign-in, then return you to this console.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
