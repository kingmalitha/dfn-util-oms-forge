import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PanelHeader } from "@/components/PanelHeader";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { formatDuration, formatSeconds } from "@/lib/duration";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { RunRecord } from "@/lib/history";
import { TIER_KEYS, tierRole, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

interface Props {
  /** Saved runs (any order). */
  runs: RunRecord[];
  /** Profile name preselected in the filter. */
  defaultProfile: string;
  /** Readable name of a run's mode. */
  modeLabel: (mode: string) => string;
  /** A point was clicked: open this run's detail. */
  onOpen: (run: RunRecord) => void;
}

const ALL = "__all__";
const COUNTS = ["10", "30", "60", "200"];
const HEIGHT = 200;
const M = { l: 48, r: 12, t: 10, b: 24 };
const GRID = "var(--chart-grid)";
const MUTED = "var(--muted-foreground)";
const LINE = "var(--chart-line)";
// Monochrome shades per tier, bottom to top of each stacked bar.
const TIER_FILL: Record<TierKey, string> = { core: "var(--chart-tier-1)", country: "var(--chart-tier-2)", custom: "var(--chart-tier-3)" };
const TICK_STEPS_S = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];

interface Point {
  run: RunRecord;
  total: number;
  tiers: { k: TierKey; ms: number }[];
}

/** Wall time of a run; falls back to the sum of its tier durations when it has no end time. */
function totalMs(run: RunRecord, tiers: Point["tiers"]): number | undefined {
  if (run.endedAt) return run.endedAt - run.startedAt;
  const sum = tiers.reduce((n, t) => n + t.ms, 0);
  return sum > 0 ? sum : undefined;
}

function tickLabel(ms: number): string {
  if (Math.round(ms / 1000) === 0) return "0";
  return formatSeconds(ms / 1000).replace(/ /g, "");
}

/** Axis step (ms) that gives at most about 4 gridlines. */
function niceStep(maxMs: number): number {
  const s = TICK_STEPS_S.find((x) => maxMs / 1000 / x <= 4);
  if (s !== undefined) return s * 1000;
  // Beyond the table: whole hours, about 4 gridlines.
  return Math.ceil(maxMs / 4 / 3_600_000) * 3_600_000;
}

/** Hand-rolled SVG: stacked per-tier bars, a total line, hover tooltip, click to open the run. */
export function BuildTrendChart({ runs, defaultProfile, modeLabel, onOpen }: Props) {
  const [profile, setProfile] = useState(defaultProfile || ALL);
  const [mode, setMode] = useState(ALL);
  const [onlyPassed, setOnlyPassed] = useState(false);
  const [count, setCount] = useState("30");
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(600);
  const [tipW, setTipW] = useState(200);
  const box = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const profiles = useMemo(() => [...new Set([defaultProfile, ...runs.map((r) => r.profile)].filter(Boolean))], [runs, defaultProfile]);
  const modes = useMemo(() => [...new Set(runs.map((r) => r.mode))], [runs]);

  // Newest `count` runs that match, drawn oldest first (left to right).
  const points = useMemo(() => {
    const out: Point[] = [];
    const sorted = runs.slice().sort((a, b) => b.startedAt - a.startedAt);
    for (const run of sorted) {
      if (out.length >= Number(count)) break;
      if (profile !== ALL && run.profile !== profile) continue;
      if (mode !== ALL && run.mode !== mode) continue;
      if (onlyPassed && run.status !== "passed") continue;
      const tiers = TIER_KEYS.flatMap((k) => {
        const ms = run.tiers[k]?.durationMs;
        return ms === undefined ? [] : [{ k, ms }];
      });
      const total = totalMs(run, tiers);
      if (total !== undefined && total > 0) out.push({ run, total, tiers });
    }
    return out.reverse();
  }, [runs, profile, mode, onlyPassed, count]);

  const n = points.length;
  const maxMs = Math.max(1000, ...points.map((p) => Math.max(p.total, p.tiers.reduce((s, t) => s + t.ms, 0))));
  const step = niceStep(maxMs);
  const yMax = Math.ceil(maxMs / step) * step;
  const ticks = Array.from({ length: Math.min(8, Math.round(yMax / step)) + 1 }, (_, i) => i * step);
  const plotW = Math.max(1, width - M.l - M.r);
  const plotH = HEIGHT - M.t - M.b;
  const slot = plotW / Math.max(1, n);
  const barW = Math.min(28, Math.max(2, slot * 0.6));
  const cx = (i: number) => M.l + (i + 0.5) * slot;
  const y = (v: number) => M.t + plotH * (1 - v / yMax);
  // About 6 evenly spread date labels.
  const labelEvery = Math.max(1, Math.ceil(n / 6));
  const hp = hover !== null ? points[hover] : undefined;

  useLayoutEffect(() => {
    if (tip.current) setTipW(tip.current.offsetWidth);
  }, [hover]);

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const d = e.key === "ArrowLeft" ? -1 : 1;
      setHover((h) => Math.min(n - 1, Math.max(0, (h ?? (d < 0 ? n : -1)) + d)));
    } else if ((e.key === "Enter" || e.key === " ") && hp) {
      e.preventDefault();
      onOpen(hp.run);
    }
  };

  const trigger = "text-muted-foreground min-w-28 max-w-56 border border-accent bg-surface-input px-3 py-0 text-xs";
  return (
    <section aria-label="Build time trend" className="bg-card flex shrink-0 flex-col border">
      <PanelHeader
        title="Build time"
        actions={
          <>
          <Select value={profile} onValueChange={setProfile}>
            <SelectTrigger size="sm" aria-label="Profile filter" className={trigger}>
              <SelectValue className="min-w-0 truncate" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All profiles</SelectItem>
              {profiles.map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={mode} onValueChange={setMode}>
            <SelectTrigger size="sm" aria-label="Mode filter" className={trigger}>
              <SelectValue className="min-w-0 truncate" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All modes</SelectItem>
              {modes.map((m) => (
                <SelectItem key={m} value={m}>
                  {modeLabel(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={count} onValueChange={setCount}>
            <SelectTrigger size="sm" aria-label="Number of runs" className={cn(trigger, "min-w-24")}>
              <SelectValue className="min-w-0 truncate" />
            </SelectTrigger>
            <SelectContent>
              {COUNTS.map((c) => (
                <SelectItem key={c} value={c}>
                  Last {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <label className="field-label flex items-center gap-2">
            <Switch checked={onlyPassed} onCheckedChange={setOnlyPassed} aria-label="Only passed runs" />
            Only passed
          </label>
          </>
        }
      />
      <div className="field-label flex flex-wrap items-center gap-x-4 gap-y-1 px-5 pt-3">
        {TIER_KEYS.map((k) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="inline-block size-2" style={{ background: TIER_FILL[k] }} />
            {tierRole(k)}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-px w-3" style={{ background: LINE }} />
          Total
        </span>
        <span className="flex items-center gap-1.5">
          <span className="bg-danger inline-block size-2 rounded-full" />
          Failed
        </span>
        <span className="ml-auto font-mono normal-case tracking-normal tabular-nums">{n} {n === 1 ? "run" : "runs"}</span>
      </div>
      <div ref={box} className="relative px-5 pb-3" style={{ height: HEIGHT + 12 }} onMouseLeave={() => setHover(null)}>
        {n === 0 ? (
          <Empty compact style={{ height: HEIGHT }}>
            <EmptyDescription>No runs with timings match these filters.</EmptyDescription>
          </Empty>
        ) : (
          <svg width={width} height={HEIGHT} className="-mx-5 block overflow-visible font-mono select-none">
            <g
              role="group"
              tabIndex={0}
              aria-label={`Build duration per run, ${n} ${n === 1 ? "run" : "runs"}. Arrow keys move between runs, Enter opens the run.`}
              className="outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
              onKeyDown={onKey}
              onFocus={() => setHover((h) => h ?? n - 1)}
              onBlur={() => setHover(null)}
            >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.l} x2={M.l + plotW} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
                <text x={M.l - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize={10} fill={MUTED}>
                  {tickLabel(t)}
                </text>
              </g>
            ))}
            {points.map((p, i) =>
              i % labelEvery === 0 ? (
                <text key={p.run.dir} x={cx(i)} y={HEIGHT - 8} textAnchor="middle" fontSize={10} letterSpacing="0.12em" fill={MUTED}>
                  {new Date(p.run.startedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }).toUpperCase()}
                </text>
              ) : null,
            )}
            {points.map((p, i) => {
              let acc = 0;
              return (
                <g key={p.run.dir}>
                  {hover === i && <rect x={M.l + i * slot} y={M.t} width={slot} height={plotH} fill="var(--foreground)" fillOpacity={0.05} />}
                  {p.tiers.map((t) => {
                    const top = y(acc + t.ms);
                    const h = y(acc) - top;
                    acc += t.ms;
                    return <rect key={t.k} x={cx(i) - barW / 2} y={top} width={barW} height={Math.max(0, h)} fill={TIER_FILL[t.k]} />;
                  })}
                </g>
              );
            })}
            {n > 1 && <polyline points={points.map((p, i) => `${cx(i)},${y(p.total)}`).join(" ")} fill="none" stroke={LINE} strokeWidth={1.25} strokeOpacity={0.8} />}
            {points.map((p, i) => (
              <circle
                key={p.run.dir}
                cx={cx(i)}
                cy={y(p.total)}
                r={p.run.status === "failed" ? 4 : hover === i ? 3.5 : 2.5}
                fill={p.run.status === "failed" ? "var(--danger)" : LINE}
              />
            ))}
            {points.map((p, i) => (
              <rect
                key={p.run.dir}
                x={M.l + i * slot}
                y={M.t}
                width={slot}
                height={plotH}
                fill="transparent"
                className="cursor-pointer"
                aria-hidden
                onMouseEnter={() => setHover(i)}
                onClick={() => onOpen(p.run)}
              />
            ))}
            </g>
          </svg>
        )}
        {hp && hover !== null && (
          <div
            ref={tip}
            className="pointer-events-none absolute top-2 z-10 max-w-72 border border-surface-line bg-surface-active px-2.5 py-2 text-xs text-nav-active shadow-md shadow-black/40"
            style={{ left: Math.max(8, Math.min(width - tipW - 8, cx(hover) > width / 2 ? cx(hover) - 28 - tipW : cx(hover) + 28)) }}
          >
            <div className="font-mono tabular-nums">{new Date(hp.run.startedAt).toLocaleString()}</div>
            <div className="text-muted-foreground">
              <span className="block truncate">{modeLabel(hp.run.mode)}</span> <span className={hp.run.status === "failed" ? "text-danger" : hp.run.status === "passed" ? "text-success" : "text-warning"}>{hp.run.status}</span>
            </div>
            <div className="mt-1 grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 font-mono tabular-nums">
              {hp.tiers.map((t) => (
                <div key={t.k} className="contents">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="inline-block size-2" style={{ background: TIER_FILL[t.k] }} />
                    {tierRole(t.k)}
                  </span>
                  <span className="text-right">{formatDuration(t.ms)}</span>
                </div>
              ))}
              <span className="text-muted-foreground">TOTAL</span>
              <span className="text-right font-semibold">{formatDuration(hp.total)}</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
