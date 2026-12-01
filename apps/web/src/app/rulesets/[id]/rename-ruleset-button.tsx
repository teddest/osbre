"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { renameRuleset, type RenameRulesetState } from "./actions";

const initialState: RenameRulesetState = { status: "idle" };
const fieldClass = "min-h-11 w-full rounded-control border border-input bg-background px-osbre-sm text-osbre-body font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function RenameRulesetButton({ rulesetId, currentName, rulesetKey }: { rulesetId: string; currentName: string; rulesetKey: string }) {
  const [state, formAction, pending] = useActionState(renameRuleset.bind(null, rulesetId), initialState);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(currentName);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [open]);

  return (
    <>
      <Button disabled={pending} onClick={() => { setName(currentName); setOpen(true); }} type="button" variant="outline">
        <Pencil aria-hidden="true" /> Rename
      </Button>
      <dialog
        aria-describedby="rename-ruleset-description"
        aria-labelledby="rename-ruleset-title"
        className="m-auto w-full max-w-lg rounded-card border border-border bg-card p-osbre-lg text-foreground shadow-sm backdrop:bg-foreground/50"
        onCancel={(event) => { event.preventDefault(); dialogRef.current?.close(); setOpen(false); }}
        onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}
        ref={dialogRef}
      >
        <form action={formAction} className="space-y-osbre-md">
          <div className="space-y-osbre-xs">
            <h2 className="text-osbre-subheading font-semibold" id="rename-ruleset-title">Rename ruleset</h2>
            <p className="text-osbre-body text-muted-foreground" id="rename-ruleset-description">
              Change the display name without changing the stable key or any immutable rule versions.
            </p>
          </div>
          <label className="grid gap-osbre-xxs text-osbre-body font-medium">
            Display name
            <input autoFocus className={fieldClass} maxLength={160} name="name" onChange={(event) => setName(event.target.value)} required value={name} />
          </label>
          <p className="text-osbre-small text-muted-foreground">Stable key: <code className="font-mono text-foreground">{rulesetKey}</code></p>
          {state.status === "error" && (
            <p aria-live="polite" className="rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body" role="alert">
              {state.message}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-osbre-sm">
            <Button disabled={pending} onClick={() => dialogRef.current?.close()} type="button" variant="outline">Cancel</Button>
            <Button disabled={pending || name.trim() === currentName} type="submit">
              {pending ? "Renaming…" : "Save name"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
