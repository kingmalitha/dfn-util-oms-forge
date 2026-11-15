import { useMemo, useState, type ReactNode } from "react";
import { PanelHeader } from "@/components/PanelHeader";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { TestFilter } from "@/components/TestDigest";
import { formatDuration } from "@/lib/duration";
import type { ModuleStat, SlowTest } from "@/lib/reports";
import type { TierResult } from "@/lib/runner";
import { tierRole, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/Hint";

const TOP = 10;
const ALL = "__all__";
const SHOW_CAP = 200;

type TierMap = Partial<Record<TierKey, TierResult>>;

interface Counts {
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
}

type SegKey = "passed" | "failed" | "errors" | "skipped";
const SEG_STYLE: Record<SegKey, { bg: string; name: string }> = {
  passed: { bg: "bg-success", name: "passed" },
  failed: { bg: "bg-danger", name: "failed" },
  errors: { bg: "bg-warning", name: "errors" },
  skipped: { bg: "bg-muted-foreground/50", name: "skipped" },
};

const fmt = (n?: number) => (n ?? 0).toLocaleString();
const passedOf = (c: Counts) => Math.max(0, (c.tests ?? 0) - (c.failures ?? 0) - (c.errors ?? 0) - (c.skipped ?? 0));
const segments = (c: Counts): [SegKey, number][] => [
  ["passed", passedOf(c)],
  ["failed", c.failures ?? 0],
  ["errors", c.errors ?? 0],
  ["skipped", c.skipped ?? 0],
];
const countsText = (c: Counts) => `${fmt(c.tests)} run · ${fmt(c.failures)} failed · ${fmt(c.errors)} errors · ${fmt(c.skipped)} skipped`;
const pct = (n: number, total: number) => {
  if (!(total > 0)) return "0%";
  const p = (n / total) * 100;
  if (n > 0 && p < 0.1) return "<0.1%";
  return `${p.toFixed(n === total || n === 0 ? 0 : 1)}%`;
};
const moduleName = (m: string) => m || "(root)";

interface BarProps {
  counts: Counts;
  /** Bar length as a share of its row (module chart: tests relative to the largest module). */
  widthPct?: number;
  thin?: boolean;
  /** Called when a failed or errors segment is clicked; omit for a non-interactive bar. */
  onSelect?: () => void;
  name: string;
}

/** One stacked bar: segments grow in proportion to their counts, each at least 2px when non-zero, with a hover tooltip. */
function StackedBar({ counts, widthPct = 100, thin, onSelect, name }: BarProps) {
  return (
    <div className={cn("bg-secondary flex w-full", thin ? "h-2" : "h-3.5")}>
      <div className="flex h-full" style={{ width: `${widthPct}%` }}>
        {(() => {
          const segs = segments(counts).filter(([, n]) => n > 0);
          return segs.map(([key, n], idx) => {
          const s = SEG_STYLE[key];
          const clickable = !!onSelect && (key === "failed" || key === "errors");
          const label = `${name}: ${fmt(n)} ${s.name} (${pct(n, counts.tests)})`;
          const cls = cn("group relative h-full min-w-[2px] outline-none", s.bg);
          const edge = idx === 0 ? "left-0" : idx === segs.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2";
          const tip = (
            <span
              role="tooltip"
              className={cn("pointer-events-none absolute bottom-full z-10 mb-1.5 hidden border border-surface-line bg-surface-active px-2.5 py-1.5 text-xs whitespace-nowrap text-nav-active tabular-nums shadow-md shadow-black/40 group-hover:block group-focus-visible:block", edge)}
            >
              <span className="text-muted-foreground block max-w-[20rem] truncate">{name}</span>
              {fmt(n)} {s.name} · {pct(n, counts.tests)} of {fmt(counts.tests)}
            </span>
          );
          return clickable ? (
            <button
              key={key}
              type="button"
              aria-label={`${label}. Show in failed tests`}
              onClick={onSelect}
              className={cn(cls, "cursor-pointer focus-visible:ring-2 focus-visible:ring-white/60 motion-safe:transition-opacity hover:opacity-80")}
              style={{ flexGrow: n, flexBasis: 0 }}
            >
              {tip}
            </button>
          ) : (
            <span key={key} aria-label={label} className={cls} style={{ flexGrow: n, flexBasis: 0 }}>
              {tip}
            </span>
          );
          });
        })()}
      </div>
    </div>
  );
}

function Panel({ title, label, children, header }: { title: string; label: string; children: ReactNode; header?: ReactNode }) {
  return (
    <section aria-label={label} className="bg-card flex shrink-0 flex-col border">
      <PanelHeader title={title} actions={header} />
      {children}
    </section>
  );
}

interface TierBarsProps {
  tiers: TierMap;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  /** Absolute tier folders, shown in the row tooltip. */
  tierPaths?: Record<TierKey, string>;
  /** Compact variant for the Build page: no panel header, thinner bars. */
  compact?: boolean;
  /** A failed or errors segment was clicked. */
  onFilter?: (f: TestFilter) => void;
}

/** True when any tier of the run has test reports. */
export function hasTestData(tiers: TierMap, tierKeys: readonly TierKey[]): boolean {
  return tierKeys.some((k) => (tiers[k]?.digest?.tests ?? 0) > 0);
}

/** Passed / failed / errors / skipped per tier as 100%-wide stacked bars. */
export function TestTierBars({ tiers, tierKeys, tierLabels, tierPaths, compact, onFilter }: TierBarsProps) {
  const rows = (
    <ul className={cn("flex flex-col", compact ? "gap-1.5" : "gap-3 px-5 py-4")}>
      {tierKeys.map((k) => {
        const d = tiers[k]?.digest;
        const title = tierPaths?.[k] || tierLabels[k];
        const has = !!d && (d.tests ?? 0) > 0;
        return (
          <li key={k} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-xs min-[720px]:grid-cols-[4.5rem_minmax(0,1fr)_auto]">
            <Hint label={title}>
              <span className="field-label">
                {tierRole(k)}
              </span>
            </Hint>
            {has ? (
              <>
                <StackedBar counts={d} thin={compact} name={`${tierRole(k)} (${tierLabels[k]})`} onSelect={onFilter ? () => onFilter({ tier: k }) : undefined} />
                <span className="text-muted-foreground col-start-2 tabular-nums min-[720px]:col-start-3">{countsText(d)}</span>
              </>
            ) : (
              <span className="text-muted-foreground col-span-1 min-[720px]:col-span-2">no test reports</span>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (compact) return <div aria-label="Test results per tier">{rows}</div>;
  return (
    <Panel title="Test results" label="Test results per tier">
      {rows}
    </Panel>
  );
}

interface ModuleBarsProps {
  tiers: TierMap;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  /** A module row was clicked. */
  onFilter?: (f: TestFilter) => void;
}

interface ModuleRow extends ModuleStat {
  tier: TierKey;
}

/** Ranked per-module bars: worst first, top 10 or all, optionally for one tier. */
export function TestModuleBars({ tiers, tierKeys, tierLabels, onFilter }: ModuleBarsProps) {
  const [tab, setTab] = useState<string>(ALL);
  const [showAll, setShowAll] = useState(false);
  const [more, setMore] = useState(1);

  const all = useMemo<ModuleRow[]>(
    () => tierKeys.flatMap((k) => (tiers[k]?.digest?.modules ?? []).map((m) => ({ ...m, tier: k }))),
    [tiers, tierKeys],
  );
  const tabTiers = tierKeys.filter((k) => all.some((r) => r.tier === k));
  const active = tab === ALL || tabTiers.includes(tab as TierKey) ? tab : ALL;

  const rows = useMemo(
    () =>
      all
        .filter((r) => active === ALL || r.tier === active)
        .sort(
          (a, b) =>
            (b.failures ?? 0) + (b.errors ?? 0) - ((a.failures ?? 0) + (a.errors ?? 0)) || (b.skipped ?? 0) - (a.skipped ?? 0) || (b.tests ?? 0) - (a.tests ?? 0) || (a.module ?? "").localeCompare(b.module ?? ""),
        ),
    [all, active],
  );
  const shown = showAll ? rows.slice(0, SHOW_CAP * more) : rows.slice(0, TOP);
  const max = rows.reduce((m, r) => Math.max(m, r.tests ?? 0), 1);

  const header =
    all.length > 0 ? (
      <Tabs value={active} onValueChange={setTab}>
        <TabsList className="h-8">
          <TabsTrigger value={ALL} className="px-3 py-0.5">
            All
          </TabsTrigger>
          {tabTiers.map((k) => (
            <Hint key={k} label={tierLabels[k]}>
              <TabsTrigger value={k} className="px-3 py-0.5">
                {tierRole(k)}
              </TabsTrigger>
            </Hint>
          ))}
        </TabsList>
      </Tabs>
    ) : undefined;

  return (
    <Panel title="Tests per module" label="Tests per module" header={header}>
      {all.length === 0 ? (
        <div className="p-5">
          <Empty className="p-5">
            <EmptyHeader>
              <EmptyDescription>No module breakdown for this run</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      ) : (
        <div className="flex flex-col gap-1 px-5 py-4">
          <div className={cn("flex flex-col gap-1", showAll && "max-h-[28rem] overflow-y-auto")}>
          {shown.map((r) => {
            const name = active === ALL ? `${tierRole(r.tier)} ${moduleName(r.module)}` : moduleName(r.module);
            const full = `${tierRole(r.tier)} (${tierLabels[r.tier]}) ${moduleName(r.module)}`;
            const label = `${full}: ${fmt(r.tests)} tests, ${fmt(passedOf(r))} passed, ${fmt(r.failures)} failed, ${fmt(r.errors)} errors, ${fmt(r.skipped)} skipped`;
            return (
              <button
                key={`${r.tier}/${r.module}`}
                type="button"
                aria-label={`${label}. Filter failed tests`}
                onClick={onFilter ? () => onFilter({ tier: r.tier, module: r.module }) : undefined}
                className="hover:bg-secondary grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] items-center gap-3 px-2 py-1 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <Hint label={full}>
                  <span className="truncate font-mono">
                    {name}
                  </span>
                </Hint>
                <StackedBar counts={r} widthPct={((r.tests ?? 0) / max) * 100} name={full} />
                <span className="text-muted-foreground min-w-44 text-right whitespace-nowrap tabular-nums">
                  {fmt(r.tests)} run
                  {(r.failures ?? 0) + (r.errors ?? 0) > 0 && <span className="text-danger"> · {fmt((r.failures ?? 0) + (r.errors ?? 0))} failed</span>}
                  {(r.skipped ?? 0) > 0 && ` · ${fmt(r.skipped)} skipped`}
                </span>
              </button>
            );
          })}
          </div>
          {showAll && rows.length > shown.length && (
            <button
              type="button"
              onClick={() => setMore((v) => v + 1)}
              className="text-muted-foreground hover:text-foreground self-start px-2 py-1 text-xs outline-none hover:underline focus-visible:underline"
            >
              Show more ({rows.length - shown.length} left)
            </button>
          )}
          {rows.length > TOP && (
            <button
              type="button"
              onClick={() => {
                setShowAll((v) => !v);
                setMore(1);
              }}
              className="text-muted-foreground hover:text-foreground self-start px-2 py-1 text-xs outline-none hover:underline focus-visible:underline"
            >
              {showAll ? `Show top ${TOP}` : `Show all (${rows.length})`}
            </button>
          )}
        </div>
      )}
    </Panel>
  );
}

interface SlowestProps {
  tiers: TierMap;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
}

interface SlowRow {
  key: string;
  tier: TierKey;
  module: string;
  className: string;
  method: string;
  timeMs: number;
  status: SlowTest["status"];
  /** Testcases summed into this row (classes mode). */
  count: number;
}

/** Sub-second times in ms, under 10s with one decimal, otherwise as formatDuration. */
function fmtTime(ms: number): string {
  if (!Number.isFinite(ms)) return "-";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  return formatDuration(ms);
}

const STATUS_RANK: Record<SlowTest["status"], number> = { passed: 0, skipped: 1, failed: 2 };
const simpleName = (c: string) => c.split(".").pop() || c;

/** Ranked bars of the slowest tests (or classes, summing their stored testcases), optionally for one tier. */
export function SlowestTests({ tiers, tierKeys, tierLabels }: SlowestProps) {
  const [tab, setTab] = useState<string>(ALL);
  const [by, setBy] = useState<"tests" | "classes">("tests");

  const all = useMemo(
    () => tierKeys.flatMap((k) => (tiers[k]?.digest?.slowest ?? []).map((t, i): SlowRow => ({ key: `${k}/${i}`, tier: k, ...t, count: 1 }))),
    [tiers, tierKeys],
  );
  const tabTiers = tierKeys.filter((k) => all.some((r) => r.tier === k));
  const active = tab === ALL || tabTiers.includes(tab as TierKey) ? tab : ALL;

  const rows = useMemo(() => {
    const scoped = all.filter((r) => active === ALL || r.tier === active);
    if (by === "tests") return scoped.sort((a, b) => b.timeMs - a.timeMs).slice(0, TOP);
    const m = new Map<string, SlowRow>();
    for (const r of scoped) {
      const id = `${r.tier}|${r.module}|${r.className}`;
      const c = m.get(id);
      if (!c) m.set(id, { ...r, key: id, method: "" });
      else {
        c.timeMs += r.timeMs;
        c.count++;
        if (STATUS_RANK[r.status] > STATUS_RANK[c.status]) c.status = r.status;
      }
    }
    return [...m.values()].sort((a, b) => b.timeMs - a.timeMs).slice(0, TOP);
  }, [all, active, by]);
  const max = rows.reduce((m, r) => Math.max(m, r.timeMs || 0), 1);

  const header =
    all.length > 0 ? (
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={by} onValueChange={(v) => setBy(v as "tests" | "classes")}>
          <TabsList className="h-8" aria-label="Group by">
            <TabsTrigger value="tests" className="px-3 py-0.5">
              Tests
            </TabsTrigger>
            <TabsTrigger value="classes" className="px-3 py-0.5">
              Classes
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Tabs value={active} onValueChange={setTab}>
          <TabsList className="h-8">
            <TabsTrigger value={ALL} className="px-3 py-0.5">
              All
            </TabsTrigger>
            {tabTiers.map((k) => (
              <Hint key={k} label={tierLabels[k]}>
                <TabsTrigger value={k} className="px-3 py-0.5">
                  {tierRole(k)}
                </TabsTrigger>
              </Hint>
            ))}
          </TabsList>
        </Tabs>
      </div>
    ) : undefined;

  return (
    <Panel title="Slowest tests" label="Slowest tests" header={header}>
      {all.length === 0 ? (
        <div className="p-5">
          <Empty className="p-5">
            <EmptyHeader>
              <EmptyDescription>No per-test timings for this run (older runs did not store them)</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      ) : (
        <ul className="flex flex-col gap-1 px-5 py-4">
          {rows.map((r, i) => {
            const cls = simpleName(r.className);
            const name = by === "tests" ? `${cls}.${r.method}` : cls;
            const full = by === "tests" ? `${r.className}.${r.method}` : r.className;
            const where = `${active === ALL ? `${tierRole(r.tier)} ` : ""}${moduleName(r.module)}`;
            const extra = by === "classes" ? ` · ${r.count} test${r.count === 1 ? "" : "s"}` : "";
            const label = `${i + 1}. ${full}, ${tierRole(r.tier)} ${moduleName(r.module)}, ${fmtTime(r.timeMs)}${r.status === "passed" ? "" : `, ${r.status}`}`;
            return (
              <Hint key={r.key} label={`${full}
${tierRole(r.tier)} (${tierLabels[r.tier]}) ${moduleName(r.module)}${extra}`}>
                <li
                  aria-label={label}
                  className="hover:bg-secondary grid grid-cols-[minmax(0,16rem)_minmax(0,1fr)_4.5rem] items-center gap-3 px-2 py-1 text-xs"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-1.5">
                      {r.status !== "passed" && (
                        <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", r.status === "failed" ? "bg-danger" : "bg-muted-foreground/50")} />
                      )}
                      <span className="truncate font-mono">{name}</span>
                    </span>
                    <span className="text-muted-foreground truncate">
                      {where}
                      {extra}
                    </span>
                  </span>
                  <span className="bg-secondary flex h-3.5 w-full" aria-hidden>
                    <span className="bg-muted-foreground/60 h-full" style={{ width: `${(r.timeMs / max) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums">{fmtTime(r.timeMs)}</span>
                </li>
              </Hint>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
