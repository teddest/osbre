import { ConsoleHeader } from "@/components/console-header";
import { requireWebSession } from "@/lib/auth/dal";
import { RulesetForm } from "./ruleset-form";

export default async function NewRulesetPage() {
  const currentSession = await requireWebSession();

  return (
    <div className="min-h-screen">
      <ConsoleHeader identity={currentSession.session.displayName ?? currentSession.session.subject} />
      <main className="mx-auto flex w-full max-w-7xl flex-col px-osbre-lg py-osbre-2xl">
        <RulesetForm />
      </main>
    </div>
  );
}
