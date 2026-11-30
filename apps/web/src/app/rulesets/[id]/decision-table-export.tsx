"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { serializeDecisionTableCsv } from "./decision-table-csv";

function downloadFile(contents: string, id: string, version: number, extension: string, contentType: string): void {
  const safeId = id.trim().replace(/[^a-z0-9._-]+/gi, "-") || "decision-table";
  const blob = new Blob([contents], { type: contentType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeId}-v${version}.${extension}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function DecisionTableExportButtons({
  definition,
  id,
  version,
  labelPrefix = "Export",
  disabled = false,
}: {
  definition: unknown;
  id: string;
  version: number;
  labelPrefix?: string;
  disabled?: boolean;
}) {
  function exportJson() {
    downloadFile(JSON.stringify(definition, null, 2), id, version, "json", "application/json;charset=utf-8");
  }

  function exportCsv() {
    downloadFile(`\uFEFF${serializeDecisionTableCsv(definition)}`, id, version, "csv", "text/csv;charset=utf-8");
  }

  return (
    <div className="flex flex-wrap gap-osbre-xs">
      <Button disabled={disabled} onClick={exportJson} type="button" variant="outline"><Download aria-hidden="true" /> {labelPrefix} JSON</Button>
      <Button disabled={disabled} onClick={exportCsv} type="button" variant="outline"><Download aria-hidden="true" /> {labelPrefix} CSV</Button>
    </div>
  );
}
