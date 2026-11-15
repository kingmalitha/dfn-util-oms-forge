import { Fragment, useEffect, useMemo, useState } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { ChevronDown, ChevronRight, Ellipsis } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { CopyButton } from "@/components/PathText";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TIER_KEYS, tierRole } from "@/lib/settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CommitMatrix } from "@/components/trace/TraceMatrix";
import { CellDetail, shortDate } from "@/components/trace/traceParts";
import {
  DOT_CHAR,
  branchEntries,
  commonPrefix,
  dotKind,
  excludedBy,
  rowStatus,
  shortBranchName,
  tierHealth,
  toMarkdown,
  type BranchEntry,
  type DotKind,
  type TierTrace,
  type TraceOpts,
  type TraceResult,
  type TraceRow,
  type TraceSeed,
} from "@/lib/trace";
import { cn } from "@/lib/utils";

const PAGE = 15;
const DOT_TONE: Record<DotKind, string> = { contained: "text-success", equivalent: "text-warning", missing: "text-muted-foreground", unchecked: "text-muted-foreground", error: "text-danger" };
const DOT_WORD: Record<DotKind, string> = { contained: "contained", equivalent: "equivalent (same patch, other hash)", missing: "missing", unchecked: "not checked", error: "error" };
const HEALTH_DOT = { ok: "bg-success", missing: "bg-warning", error: "bg-danger", empty: "" } as const;

/** "MM-DD" this year, "YYYY-MM-DD" otherwise. */
function tipDate(sec: number): string {
  if (!sec) return "-";
  const d = new Date(sec * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return d.getFullYear() === new Date().getFullYear() ? `${p(d.getMonth() + 1)}-${p(d.getDate())}` : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

interface Props {
  result: TraceResult;
  options: TraceOpts;
  /** A trace or cherry check is running. */
  busy: boolean;
  onCherry: (t: TierTrace) => void;
}

/** The result: tier selector, then per tier a Branches tab (which branches contain the change) and a Commits tab (what was traced). */
export function ResultPanel({ result, options, busy, onCherry }: Props) {
  const hasResults = (t: TierTrace) => t.seeds.length > 0 || !!t.error;
  const first = (result.tiers.find((t) => t.seeds.length > 0) ?? result.tiers.find(hasResults) ?? result.tiers[0])?.tier;
  const runId = result.ranAt.getTime();
  const [tab, setTab] = useState<string>(first ?? "");
  const [inner, setInner] = useState<"branches" | "commits">("branches");
  // Per commit: true = counted, false = excluded; unset = the automatic prefix rule decides.
  const [manual, setManual] = useState<Record<string, boolean>>({});
  const [matrix, setMatrix] = useState(false);
  useEffect(() => {
    setTab(first ?? "");
    setInner("branches");
    setManual({});
    setMatrix(false);
    // A new run resets the view; a cherry check on the same run keeps it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  const auto = (s: TraceSeed) => excludedBy(s.subject, options.excludePrefixes);
  const counted = (s: TraceSeed) => manual[s.id] ?? !auto(s);
  const excludedAll = useMemo(() => new Set(result.tiers.flatMap((t) => t.seeds.filter((s) => !(manual[s.id] ?? !excludedBy(s.subject, options.excludePrefixes))).map((s) => s.id))), [result, manual, options.excludePrefixes]);

  const t = result.tiers.find((x) => x.tier === tab) ?? result.tiers[0];
  const included = t ? t.seeds.filter(counted) : [];
  const entries = useMemo(() => (t ? sortEntries(branchEntries(t).filter((e) => !t.allMode || included.some((s) => e.primary.cells[s.id].state !== "none")), included) : []), [t, included]);
  if (!t) return null;
  const skipped = t.seeds.filter((s) => !counted(s));
  const skippedPrefixes = [...new Set(skipped.map(auto).filter((p): p is string => !!p))];
  const showCherry = t.allMode && t.seeds.length > 0;

  return (
    <section aria-label="Trace result" className="bg-card flex flex-col border">
      <PanelHeader
        title="Result"
        actions={
          <>
            <div className="flex" role="group" aria-label="Tier">
              {TIER_KEYS.map((k) => {
                const x = result.tiers.find((y) => y.tier === k);
                if (!x) {
                  return (
                    <Hint key={k} label="Not searched — enable the tier and trace again" wrap>
                      <button type="button" disabled aria-label={`${tierRole(k)} (not searched)`} className="-ml-px flex h-7 items-center gap-2 border border-border px-3 text-[11px] font-semibold tracking-wider uppercase opacity-40 first:ml-0">
                        {tierRole(k)}
                      </button>
                    </Hint>
                  );
                }
                const on = x.tier === t.tier;
                const h = tierHealth(x);
                return (
                  <Hint key={k} label={x.label && x.label !== x.role ? x.label : undefined}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => setTab(k)}
                      className={cn(
                        "focus-visible:ring-ring/50 -ml-px flex h-7 items-center gap-2 border px-3 text-[11px] font-semibold tracking-wider uppercase outline-none first:ml-0 focus-visible:ring-2",
                        on ? "border-foreground text-foreground relative z-10" : "border-border text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {x.role}
                      <span className="font-mono text-[10px]">{x.seeds.length}</span>
                      {HEALTH_DOT[h] && <span className={cn("size-1.5 rounded-full", HEALTH_DOT[h])} role="img" aria-label={h === "ok" ? "All contained" : h === "missing" ? "Some missing" : "Error"} />}
                    </button>
                  </Hint>
                );
              })}
            </div>
            <CopyButton text={toMarkdown(result, excludedAll)} label="Copy as Markdown" />
            {showCherry && (
              <PopoverPrimitive.Root>
                <Hint label="More" wrap>
                  <PopoverPrimitive.Trigger asChild>
                    <Button size="icon" variant="outline" aria-label="More actions">
                      <Ellipsis />
                    </Button>
                  </PopoverPrimitive.Trigger>
                </Hint>
                <PopoverPrimitive.Portal>
                  <PopoverPrimitive.Content align="end" sideOffset={4} className="bg-popover text-popover-foreground z-50 flex w-72 flex-col border p-1 shadow-none outline-none">
                    <PopoverPrimitive.Close asChild>
                      <Button variant="ghost" size="sm" className="justify-start" disabled={busy} onClick={() => onCherry(t)}>
                        Check cherry-picks (recent branches)
                      </Button>
                    </PopoverPrimitive.Close>
                  </PopoverPrimitive.Content>
                </PopoverPrimitive.Portal>
              </PopoverPrimitive.Root>
            )}
          </>
        }
      >
        <span className="text-muted-foreground font-mono text-xs">{result.query}</span>
      </PanelHeader>

      {t.truncated && <div className="text-warning border-b px-5 py-2 text-xs">The search stopped at 5000 commits; narrow it with Since.</div>}
      {t.error ? (
        <div role="alert" className="text-danger px-5 py-3 text-sm break-words whitespace-pre-wrap">
          {t.error}
        </div>
      ) : t.notInRepo ? (
        <div className="text-muted-foreground px-5 py-6 text-xs">Not in this repo.</div>
      ) : t.seeds.length === 0 ? (
        <div className="text-muted-foreground px-5 py-6 text-xs">No commits found for the query in this repo.</div>
      ) : (
        <Tabs value={inner} onValueChange={(v) => setInner(v as "branches" | "commits")} className="gap-0">
          <TabsList variant="line" className="h-auto w-full justify-start gap-1 border-b px-3 pt-2 pb-1">
            <TabsTrigger value="branches" className="flex-none">
              Branches ({entries.length})
            </TabsTrigger>
            <TabsTrigger value="commits" className="flex-none">
              Commits ({t.seeds.length})
            </TabsTrigger>
          </TabsList>
          <TabsContent value="branches">
            {skipped.length > 0 && (
              <div className="text-muted-foreground border-b px-5 py-2 text-xs">
                {skipped.length} commit{skipped.length === 1 ? "" : "s"} excluded from status{skippedPrefixes.length > 0 ? ` (${skippedPrefixes.join(", ")})` : ""} —{" "}
                <button type="button" onClick={() => setInner("commits")} className="text-foreground underline-offset-4 outline-none hover:underline focus-visible:underline">
                  change in Commits
                </button>
              </div>
            )}
            <BranchList t={t} entries={entries} included={included} />
          </TabsContent>
          <TabsContent value="commits">
            <CommitList seeds={t.seeds} manual={manual} counted={counted} auto={auto} onToggle={(s, v) => setManual((m) => ({ ...m, [s.id]: v }))} />
            <div className="border-t px-5 py-2">
              <Button size="sm" variant="outline" disabled={t.rows.length === 0} onClick={() => setMatrix((v) => !v)}>
                {matrix ? "Hide commit matrix" : "Show commit matrix"}
              </Button>
            </div>
            {matrix && (
              <div className="border-t">
                <CommitMatrix t={t} />
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}
    </section>
  );
}

const STATUS_RANK = { all: 0, partial: 1, none: 2 } as const;
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Flat order: branches with hits first (all, then partial, then none); inside that development, hotfix newest first, others A-Z. */
function sortEntries(list: BranchEntry[], included: TraceSeed[]): BranchEntry[] {
  const rank = (e: BranchEntry) => (e.group === "development" ? 0 : e.group === "hotfix" ? 1 : 2);
  const st = new Map(list.map((e) => [e, STATUS_RANK[rowStatus(included, e.primary).kind]] as const));
  return [...list].sort((a, b) => st.get(a)! - st.get(b)! || rank(a) - rank(b) || (rank(a) === 1 ? natural(b.name, a.name) : natural(a.name, b.name)));
}

function CommitList({ seeds, manual, counted, auto, onToggle }: { seeds: TraceSeed[]; manual: Record<string, boolean>; counted: (s: TraceSeed) => boolean; auto: (s: TraceSeed) => string | undefined; onToggle: (s: TraceSeed, v: boolean) => void }) {
  return (
    <div className="border-b">
      <div className="field-label px-5 pt-3 pb-1">Commits</div>
      <ul className="flex flex-col pb-2">
        {seeds.map((s, i) => {
          const on = counted(s);
          const prefix = auto(s);
          return (
            <li key={s.id} className={cn("grid grid-cols-[1.25rem_1.75rem_auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-5 py-1 text-xs", !on && "opacity-50")}>
              <input type="checkbox" className="accent-foreground size-3.5" checked={on} aria-label={`Count commit ${i + 1} in status`} onChange={(e) => onToggle(s, e.target.checked)} />
              <span className="bg-surface-input flex h-5 min-w-5 items-center justify-center border px-1 font-mono text-[10px] tabular-nums">{i + 1}</span>
              <span className="font-mono whitespace-nowrap">
                {s.short}
                <CopyButton text={s.hash} label="Copy full hash" className="ml-1 size-5 align-middle" />
              </span>
              <Hint label={s.subject}>
                <span className="min-w-0 truncate">{s.subject}</span>
              </Hint>
              <span className="text-muted-foreground whitespace-nowrap tabular-nums">{shortDate(s.date)}</span>
              <span className="text-muted-foreground w-36 text-[10px] tracking-wider whitespace-nowrap uppercase">{on ? "" : prefix && manual[s.id] === undefined ? `auto-excluded (${prefix})` : "excluded"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BranchList({ t, entries, included }: { t: TierTrace; entries: BranchEntry[]; included: TraceSeed[] }) {
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const prefix = useMemo(() => commonPrefix(entries.map((e) => ({ name: e.name, local: false, remote: false }))), [entries]);
  const term = q.trim().toLowerCase();
  const visible = term ? entries.filter((e) => e.name.toLowerCase().includes(term)) : entries;

  const toggle = (name: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b px-5 py-2">
        <Input
          variant="box"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setShown(PAGE);
          }}
          placeholder="Search branches"
          aria-label="Search branch names"
          className="max-w-64 text-xs"
        />
      </div>
      {visible.length === 0 && <div className="text-muted-foreground px-5 py-6 text-xs">{entries.length === 0 ? "Not found in any branch" : "No branches match the search."}</div>}
      {visible.slice(0, shown).map((e) => (
        <BranchRow key={e.name} e={e} t={t} included={included} prefix={prefix} open={open.has(e.name)} onToggle={() => toggle(e.name)} />
      ))}
      {visible.length > shown && (
        <div className="border-b px-5 py-2">
          <Button size="sm" variant="outline" onClick={() => setShown((n) => n + PAGE)}>
            Show more ({visible.length - shown} left)
          </Button>
        </div>
      )}
    </div>
  );
}

function BranchRow({ e, t, included, prefix, open, onToggle }: { e: BranchEntry; t: TierTrace; included: TraceSeed[]; prefix: string; open: boolean; onToggle: () => void }) {
  const st = rowStatus(included, e.primary);
  const n = st.contained + st.equivalent;
  const status = included.length === 0 ? "-" : st.kind === "none" ? "None" : st.kind === "all" ? `All ${st.n}` : `${n} of ${st.n}`;
  const statusTone = included.length === 0 || st.kind === "none" ? "text-muted-foreground" : st.kind === "all" ? "text-success" : "text-warning";
  // The local branch differs when it points elsewhere than origin and a counted commit gets another verdict there.
  const localDiffers = !!e.local && !!e.origin && e.local.tip !== e.origin.tip && included.some((s) => e.local!.cells[s.id].state !== e.origin!.cells[s.id].state);
  const rows: { row: TraceRow; label: string }[] = [{ row: e.primary, label: e.primary.label }];
  if (localDiffers && e.local) rows.push({ row: e.local, label: e.local.label });

  return (
    <Fragment>
      <div className="grid min-h-9 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_5.5rem_3rem_4.5rem] items-center gap-3 border-b px-5 py-1 text-xs">
        <button type="button" aria-expanded={open} onClick={onToggle} className="focus-visible:ring-ring/50 flex min-w-0 items-center gap-1.5 text-left outline-none focus-visible:ring-2">
          {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
          <Hint label={e.name}>
            <span className="truncate font-mono">{shortBranchName(e.name, prefix)}</span>
          </Hint>
        </button>
        <div className="flex flex-wrap items-center gap-x-1.5">
          {included.map((s) => {
            const c = e.primary.cells[s.id];
            const k = dotKind(c);
            const idx = t.seeds.indexOf(s) + 1;
            return (
              <Hint key={s.id} label={`#${idx} ${s.short} ${s.subject}: ${DOT_WORD[k]}`}>
                <span className={cn("font-mono text-sm leading-none", DOT_TONE[k])}>{DOT_CHAR[k]}</span>
              </Hint>
            );
          })}
        </div>
        <span className={cn("font-semibold whitespace-nowrap", statusTone)}>{status}</span>
        <span className="flex items-center gap-1 font-mono text-[10px] font-semibold">
          {e.local && (
            <Hint label={localDiffers ? "Local branch differs from origin (other verdicts for a counted commit; shown when expanded)" : "Local branch exists"}>
              <span className={localDiffers ? "text-warning" : "text-muted-foreground"}>L</span>
            </Hint>
          )}
          {e.origin && (
            <Hint label="Origin branch exists (the verdicts use it)">
              <span className="text-muted-foreground">O</span>
            </Hint>
          )}
        </span>
        <span className="text-muted-foreground text-right whitespace-nowrap tabular-nums">{tipDate(e.primary.tipDate)}</span>
      </div>
      {open && (
        <div className="bg-surface-input flex flex-col gap-4 border-b px-5 py-3">
          {included.map((s) => (
            <div key={s.id} className="flex flex-col gap-3">
              {rows.map(({ row, label }) => (
                <div key={row.ref} className="flex flex-col gap-1">
                  <span className="text-muted-foreground truncate text-xs">
                    #{t.seeds.indexOf(s) + 1} {s.subject}
                  </span>
                  <CellDetail t={t} seed={s} cell={row.cells[s.id]} label={label} />
                </div>
              ))}
            </div>
          ))}
          {included.length === 0 && <span className="text-muted-foreground text-xs">No counted commits.</span>}
        </div>
      )}
    </Fragment>
  );
}
