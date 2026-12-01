"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { CircleAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteRuleset, type DeleteRulesetState } from "./actions";

const initialState: DeleteRulesetState = { status: "idle" };

export function DeleteRulesetButton({ rulesetId, rulesetName }: { rulesetId: string; rulesetName: string }) {
  const [state, formAction, pending] = useActionState(deleteRuleset.bind(null, rulesetId), initialState);
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [open]);

  return (
    <>
      <Button disabled={pending} onClick={() => setOpen(true)} type="button" variant="destructive">
        <Trash2 aria-hidden="true" /> Delete ruleset
      </Button>
      <dialog
        aria-describedby="delete-ruleset-description"
        aria-labelledby="delete-ruleset-title"
        className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-card border border-border bg-card p-osbre-lg text-foreground shadow-xl backdrop:bg-foreground/50"
        onCancel={(event) => { event.preventDefault(); dialogRef.current?.close(); setOpen(false); }}
        onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}
        ref={dialogRef}
      >
        <form action={formAction} className="space-y-osbre-md">
          <div className="flex items-start gap-osbre-sm">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-osbre-error" />
            <div className="space-y-osbre-xs">
              <h2 className="text-osbre-subheading font-semibold" id="delete-ruleset-title">Delete “{rulesetName}”?</h2>
              <p className="text-osbre-body text-muted-foreground" id="delete-ruleset-description">
                This permanently removes the ruleset and its immutable versions. Saved audit events are retained. Deletion is blocked if evaluations reference this ruleset so their history is not lost.
              </p>
            </div>
          </div>
          {state.status === "error" && (
            <p aria-live="polite" className="rounded-control border border-osbre-error/30 bg-osbre-error/5 p-osbre-md text-osbre-body" role="alert">
              {state.message}
            </p>
          )}
          <input name="confirmation" type="hidden" value="delete" />
          <div className="flex flex-wrap justify-end gap-osbre-sm">
            <Button disabled={pending} onClick={() => dialogRef.current?.close()} type="button" variant="outline">Cancel</Button>
            <Button disabled={pending} type="submit" variant="destructive">
              {pending ? "Deleting…" : "Delete ruleset"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
