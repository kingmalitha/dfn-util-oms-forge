import { useState } from "react";
import { CopyButton } from "@/components/PathText";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { CellDetail, Glyph, TONE, shortDate } from "@/components/trace/traceParts";
import type { TierTrace } from "@/lib/trace";
import { cn } from "@/lib/utils";

const MAX_COLS = 15;

/** The commit matrix of one tier: rows are commits, columns are branches (one per name), cells are the verdicts. */
export function CommitMatrix({ t }: { t: TierTrace }) {
  const [showAll, setShowAll] = useState(false);
  const [sel, setSel] = useState<{ seed: string; ref: string } | null>(null);
  const cols = t.allMode && !showAll ? t.refs.slice(0, MAX_COLS) : t.refs;
  const cell = sel ? t.cells[sel.seed]?.[sel.ref] : undefined;
  const seed = sel ? t.seeds.find((s) => s.id === sel.seed) : undefined;
  const ref = sel ? t.refs.find((r) => r.ref === sel.ref) : undefined;

  if (t.refs.length === 0) return <div className="text-muted-foreground px-5 py-6 text-xs">No branches to show.</div>;
  return (
    <div className="flex flex-col">
      {t.allMode && t.refs.length > MAX_COLS && (
        <div className="border-b px-5 py-2">
          <Button size="sm" variant="outline" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Show fewer branches" : `+${t.refs.length - MAX_COLS} more branches`}
          </Button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="text-muted-foreground border-b text-left">
              <th className="field-label px-4 py-2 font-semibold">Commit</th>
              <th className="field-label px-4 py-2 font-semibold">Subject</th>
              <th className="field-label px-4 py-2 font-semibold">Author</th>
              <th className="field-label px-4 py-2 font-semibold">Date</th>
              {cols.map((r) => (
                <th key={r.ref} className="field-label px-3 py-2 text-left font-semibold whitespace-nowrap">
                  <span className="font-mono normal-case">{r.label}</span>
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
                {cols.map((r) => {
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
        <div className="border-t px-5 py-4">
          <CellDetail t={t} seed={seed} cell={cell} label={ref.label} localDiffers={ref.localDiffers} />
        </div>
      )}
    </div>
  );
}
