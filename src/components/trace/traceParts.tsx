import { Check, CircleSlash, Equal, Quote, TriangleAlert } from "lucide-react";
import { CopyButton } from "@/components/PathText";
import type { CellState, TierTrace, TraceCell, TraceSeed } from "@/lib/trace";
import { cn } from "@/lib/utils";

export const TONE: Record<CellState, { text: string; label: string }> = {
  contained: { text: "text-success", label: "Contained" },
  equivalent: { text: "text-warning", label: "Equivalent" },
  mentioned: { text: "text-brand", label: "Mentioned" },
  none: { text: "text-muted-foreground", label: "Not found" },
  error: { text: "text-danger", label: "Error" },
};

export function Glyph({ state }: { state: CellState }) {
  const c = "size-3.5 shrink-0";
  if (state === "contained") return <Check className={c} />;
  if (state === "equivalent") return <Equal className={c} />;
  if (state === "mentioned") return <Quote className={c} />;
  if (state === "error") return <TriangleAlert className={c} />;
  return <CircleSlash className={c} />;
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

/** Method, matching commit, notes and the commands behind one verdict. */
export function CellDetail({ t, seed, cell, label, localDiffers }: { t: TierTrace; seed: TraceSeed; cell: TraceCell; label: string; localDiffers?: boolean }) {
  return (
    <div className="flex flex-col gap-2 text-xs" aria-label="Cell details">
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn("flex items-center gap-1.5 font-semibold tracking-wider uppercase", TONE[cell.state].text)}>
          <Glyph state={cell.state} />
          {TONE[cell.state].label}
        </span>
        <span className="font-mono">{seed.short}</span>
        <span className="text-muted-foreground">in</span>
        <span className="font-mono">{label}</span>
      </div>
      <div>{cell.method}</div>
      {cell.via && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="field-label">{cell.state === "equivalent" ? "Equivalent commit" : "Commit"}</span>
          <span className="font-mono">{cell.via.short}</span>
          <CopyButton text={cell.via.hash} label="Copy full hash" className="size-6" />
          <span className="text-muted-foreground min-w-0 truncate">{cell.via.subject}</span>
        </div>
      )}
      {cell.note && <div className="text-muted-foreground">{cell.note}</div>}
      {localDiffers && <div className="text-muted-foreground">Local differs from origin (the verdict uses origin).</div>}
      {cell.error && <div className="text-danger break-words whitespace-pre-wrap">{cell.error}</div>}
      <div className="text-muted-foreground">
        Tier total {(t.ms / 1000).toFixed(1)} s, {t.gitCalls} git calls.
        {t.cherryRuns.length > 0 && ` Cherry-mark runs: ${t.cherryRuns.length}, slowest ${(Math.max(...t.cherryRuns.map((r) => r.ms)) / 1000).toFixed(1)} s (${t.cherryRuns.reduce((a, r) => (r.ms > a.ms ? r : a)).range}).`}
        {t.allMode && t.searched !== undefined && ` Searched ${t.searched.toLocaleString()} branches.`}
      </div>
      <div className="flex flex-col gap-1">
        <span className="field-label">Commands run</span>
        {[...t.seedCommands, ...cell.commands].map((c, i) => (
          <code key={i} className="text-muted-foreground font-mono break-all">
            {c}
          </code>
        ))}
      </div>
    </div>
  );
}
