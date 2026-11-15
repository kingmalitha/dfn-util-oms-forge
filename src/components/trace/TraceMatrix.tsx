import { useState } from "react";
import { Check, CircleSlash, Equal, Quote, TriangleAlert } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { CopyButton } from "@/components/PathText";
import { Hint } from "@/components/Hint";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import type { CellState, TierTrace, TraceCell, TraceResult } from "@/lib/trace";
import { cn } from "@/lib/utils";

const TONE: Record<CellState, { text: string; label: string }> = {
  contained: { text: "text-success", label: "Contained" },
  equivalent: { text: "text-warning", label: "Equivalent" },
  mentioned: { text: "text-brand", label: "Mentioned" },
  none: { text: "text-muted-foreground", label: "Not found" },
  error: { text: "text-danger", label: "Error" },
};

function Glyph({ state }: { state: CellState }) {
  const c = "size-3.5 shrink-0";
  if (state === "contained") return <Check className={c} />;
  if (state === "equivalent") return <Equal className={c} />;
  if (state === "mentioned") return <Quote className={c} />;
  if (state === "error") return <TriangleAlert className={c} />;
  return <CircleSlash className={c} />;
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

function TierMatrix({ t }: { t: TierTrace }) {
  const [sel, setSel] = useState<{ seed: string; ref: string } | null>(null);
  const cell: TraceCell | undefined = sel ? t.cells[sel.seed]?.[sel.ref] : undefined;
  const seed = sel ? t.seeds.find((s) => s.id === sel.seed) : undefined;
  const ref = sel ? t.refs.find((r) => r.ref === sel.ref) : undefined;

  return (
    <section aria-label={`${t.role} trace`} className="bg-card flex flex-col border">
      <PanelHeader title={t.role}>
        {t.label && t.label !== t.role && <span className="text-muted-foreground font-mono text-xs">{t.label}</span>}
        {!t.error && !t.notInRepo && <span className="text-muted-foreground text-xs tabular-nums">{t.seeds.length} commit{t.seeds.length === 1 ? "" : "s"}, {t.refs.length} branch{t.refs.length === 1 ? "" : "es"}</span>}
      </PanelHeader>
      {t.error ? (
        <div role="alert" className="text-danger px-5 py-3 text-sm break-words whitespace-pre-wrap">
          {t.error}
        </div>
      ) : t.notInRepo ? (
        <Empty compact className="p-6">
          <EmptyDescription>Not in this repo.</EmptyDescription>
        </Empty>
      ) : t.seeds.length === 0 ? (
        <Empty compact className="p-6">
          <EmptyDescription>No commits found for the query in this repo.</EmptyDescription>
        </Empty>
      ) : t.refs.length === 0 ? (
        <Empty compact className="p-6">
          <EmptyDescription>No branch matches the patterns in this repo.</EmptyDescription>
        </Empty>
      ) : (
        <>
          {t.truncated && <div className="text-warning border-b px-5 py-2 text-xs">The search stopped at 5000 commits; narrow it with Since.</div>}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="text-muted-foreground border-b text-left">
                  <th className="field-label px-4 py-2 font-semibold">Commit</th>
                  <th className="field-label px-4 py-2 font-semibold">Subject</th>
                  <th className="field-label px-4 py-2 font-semibold">Author</th>
                  <th className="field-label px-4 py-2 font-semibold">Date</th>
                  {t.refs.map((r) => (
                    <th key={r.ref} className="field-label px-3 py-2 text-left font-semibold whitespace-nowrap">
                      <span className="font-mono normal-case">{r.label}</span>
                      {r.localOnly && (
                        <Hint label="A local branch with no origin counterpart: not pushed, or the remote branches are out of date.">
                          <span className="text-warning ml-1.5 text-[10px]">local only</span>
                        </Hint>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.seeds.map((s) => (
                  <tr key={s.id} className="border-b last:border-b-0">
                    <td className="px-4 py-2 font-mono whitespace-nowrap">
                      {s.short}
                      <CopyButton text={s.hash} label="Copy full hash" className="ml-1 size-5 align-middle" />
                    </td>
                    <td className="max-w-80 px-4 py-2">
                      <Hint label={s.subject}>
                        <span className="block truncate">{s.subject}</span>
                      </Hint>
                    </td>
                    <td className="text-muted-foreground px-4 py-2 whitespace-nowrap">{s.author}</td>
                    <td className="text-muted-foreground px-4 py-2 whitespace-nowrap tabular-nums">{shortDate(s.date)}</td>
                    {t.refs.map((r) => {
                      const c = t.cells[s.id]?.[r.ref];
                      const on = sel?.seed === s.id && sel.ref === r.ref;
                      if (!c) return <td key={r.ref} className="text-muted-foreground px-3 py-2">-</td>;
                      const tone = TONE[c.state];
                      return (
                        <td key={r.ref} className="px-1 py-1">
                          <button
                            type="button"
                            onClick={() => setSel(on ? null : { seed: s.id, ref: r.ref })}
                            aria-pressed={on}
                            aria-label={`${tone.label}: ${s.short} in ${r.label}`}
                            className={cn(
                              "focus-visible:ring-ring/50 flex h-8 w-full min-w-28 items-center gap-1.5 border px-2 text-left text-[11px] font-semibold tracking-wider whitespace-nowrap uppercase outline-none focus-visible:ring-2",
                              tone.text,
                              on ? "border-foreground" : "border-transparent hover:border-border",
                            )}
                          >
                            <Glyph state={c.state} />
                            {tone.label}
                            {c.state === "equivalent" && c.via && <span className="font-mono text-[10px] font-normal tracking-normal normal-case">as {c.via.short}</span>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sel && cell && seed && ref && (
            <div className="flex flex-col gap-2 border-t px-5 py-4 text-xs" aria-label="Cell details">
              <div className="flex flex-wrap items-center gap-3">
                <span className={cn("flex items-center gap-1.5 font-semibold tracking-wider uppercase", TONE[cell.state].text)}>
                  <Glyph state={cell.state} />
                  {TONE[cell.state].label}
                </span>
                <span className="font-mono">{seed.short}</span>
                <span className="text-muted-foreground">in</span>
                <span className="font-mono">{ref.label}</span>
              </div>
              <div>{cell.method}</div>
              {cell.via && (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="field-label">{cell.state === "equivalent" ? "Equivalent commit" : "Commit"}</span>
                  <span className="font-mono">{cell.via.short}</span>
                  <CopyButton text={cell.via.hash} label="Copy full hash" className="size-5" />
                  <span className="text-muted-foreground min-w-0 truncate">{cell.via.subject}</span>
                </div>
              )}
              {cell.note && <div className="text-muted-foreground">{cell.note}</div>}
              {cell.error && <div className="text-danger break-words whitespace-pre-wrap">{cell.error}</div>}
              <div className="flex flex-col gap-1">
                <span className="field-label">Commands run</span>
                {[...t.seedCommands, ...cell.commands].map((c, i) => (
                  <code key={i} className="text-muted-foreground font-mono break-all">
                    {c}
                  </code>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** One matrix per tier: rows are the commits found, columns the matching branches (local and origin apart). */
export function TraceMatrix({ result }: { result: TraceResult }) {
  return (
    <>
      {result.tiers.map((t) => (
        <TierMatrix key={t.tier} t={t} />
      ))}
    </>
  );
}
