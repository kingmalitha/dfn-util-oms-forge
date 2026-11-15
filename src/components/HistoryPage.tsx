import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Coffee, History, RefreshCw, RotateCcw, Rocket, Trash2 } from "lucide-react";
import { BuildTrendChart } from "@/components/BuildTrendChart";
import { ExportZipButton } from "@/components/ExportZipButton";
import { CopyButton } from "@/components/PathText";
import { StatusBadge, STATUS_TONE } from "@/components/status";
import { SlowestTests, TestModuleBars, TestTierBars } from "@/components/TestCharts";
import { RerunFailedBar } from "@/components/RerunFailed";
import { TestDigest, type TestFilter } from "@/components/TestDigest";
import { LogViewer } from "@/components/LogViewer";
import { formatDuration } from "@/components/TierCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TablePager, usePaged } from "@/components/ui/table-pager";
import { deleteRun, listRuns, loadRunStore, previousTierRun, type HistoryStatus, type RunRecord } from "@/lib/history";
import { CUSTOM_MODE, TEST_MODE, modeArgsText, splitArgs } from "@/lib/maven";
import { failuresByTier, itModeArgs, type RerunOptions } from "@/lib/rerunFailed";
import { listReleases, type ReleaseRecord, type ReleaseStatus } from "@/lib/release";
import type { LogStore } from "@/lib/logstore";
import type { TierSelection, TierStatus } from "@/lib/runner";
import { TIER_KEYS, getActiveProfile, profileByName, tierLabel, tierRole, type Profile, type Settings, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

interface Props {
  settings: Settings;
  /** Run folder in progress, if any (kept as "running" instead of "interrupted"). */
  liveDir: string;
  /** Release in progress, if any (kept as running instead of interrupted). */
  liveRelease?: string;
  /** Load a run's setup into the dashboard and start it. Returns an error message, or null on success. */
  onRerun: (run: RunRecord) => string | null;
  /** A run is going: "Rerun same" is disabled. */
  busy?: boolean;
}

const COLS = "grid grid-cols-[10rem_minmax(6rem,1fr)_6rem_9rem_repeat(3,4.5rem)_6rem_8rem_6.5rem] items-center gap-3 px-4";

function selectionText(s: TierSelection): string {
  if (s.kind === "all") return "All";
  return s.kind === "from" ? `From ${tierRole(s.tier)}` : `${tierRole(s.tier)} only`;
}

function modeText(settings: Settings, mode: string, kind?: RunRecord["kind"]): string {
  if (kind === "failed-rerun") return "Failed rerun";
  if (mode === CUSTOM_MODE) return "Custom";
  if (mode === TEST_MODE) return "Test";
  return settings.buildModes.find((m) => m.id === mode)?.name || mode || "-";
}

/** Dot state of one tier in a finished or interrupted run. */
function tierDotStatus(run: RunRecord, k: TierKey): TierStatus {
  const s = run.tiers[k]?.status ?? "idle";
  return s === "running" && run.status === "interrupted" ? "cancelled" : s;
}

function RunStatus({ status }: { status: HistoryStatus }) {
  if (status === "interrupted") {
    return <span className="text-warning text-[10px] font-semibold tracking-widest uppercase">Interrupted</span>;
  }
  return <StatusBadge status={status} />;
}

function runDuration(r: RunRecord): number | undefined {
  return r.endedAt ? r.endedAt - r.startedAt : undefined;
}

/** Saved runs: a dense table, and a detail view with the saved logs. */
export function HistoryPage({ settings, liveDir, liveRelease = "", onRerun, busy }: Props) {
  const [runs, setRuns] = useState<RunRecord[] | null>(null);
  const [releases, setReleases] = useState<ReleaseRecord[]>([]);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<RunRecord | null>(null);

  const refresh = useCallback(async () => {
    setError("");
    try {
      setRuns(await listRuns(liveDir));
      setReleases(await listReleases(liveRelease).catch(() => []));
    } catch (e) {
      setRuns([]);
      setError(`Could not read run history: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [liveDir, liveRelease]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Release steps are listed under their release row, not as separate runs.
  const rows: ({ kind: "run"; at: number; run: RunRecord } | { kind: "release"; at: number; rec: ReleaseRecord })[] = [
    ...(runs ?? []).filter((r) => !r.release).map((run) => ({ kind: "run" as const, at: run.startedAt, run })),
    ...releases.map((rec) => ({ kind: "release" as const, at: rec.startedAt, rec })),
  ].sort((a, b) => b.at - a.at);
  const paged = usePaged(rows, rows.length);

  if (selected) {
    return (
      <RunDetail
        key={selected.dir}
        run={selected}
        allRuns={runs ?? []}
        settings={settings}
        onBack={() => setSelected(null)}
        onRerun={onRerun}
        busy={busy}
        onDeleted={() => {
          setSelected(null);
          void refresh();
        }}
      />
    );
  }

  return (
    <>
    {runs && runs.length > 0 && (
      <BuildTrendChart runs={runs} defaultProfile={getActiveProfile(settings).name} modeLabel={(m) => modeText(settings, m)} onOpen={setSelected} />
    )}
    <section aria-label="Run history" className="bg-card flex min-h-72 flex-1 flex-col overflow-hidden border">
      <div className="flex items-center gap-3 border-b px-5 py-3">
        <h2 className="panel-title">History</h2>
        <span className="text-muted-foreground text-xs tabular-nums">{runs ? `${rows.length} runs` : ""}</span>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => void refresh()}>
          <RefreshCw /> Refresh
        </Button>
      </div>
      {error && (
        <div role="alert" className="text-danger border-b px-5 py-2 text-sm">
          {error}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="min-w-[60rem]">
          <div className={cn(COLS, "field-label bg-card sticky top-0 z-10 border-b py-2")}>
            <span>Time</span>
            <span>Profile</span>
            <span>Mode</span>
            <span>Tiers</span>
            {TIER_KEYS.map((k) => (
              <span key={k}>{tierRole(k)}</span>
            ))}
            <span>Result</span>
            <span>Duration</span>
            <span>JDK</span>
          </div>
          {runs === null && <div className="text-muted-foreground p-6 text-sm">Loading...</div>}
          {runs && rows.length === 0 && (
            <div className="text-muted-foreground flex flex-col items-center gap-2 p-10 text-sm">
              <History className="size-6 opacity-60" />
              No saved runs yet.
            </div>
          )}
          {paged.slice.map((row) => {
            if (row.kind === "release") return <ReleaseRow key={row.rec.id} rec={row.rec} runs={runs ?? []} onOpenRun={setSelected} />;
            const r = row.run;
            return (
            <button
              key={r.dir}
              type="button"
              onClick={() => setSelected(r)}
              className={cn(COLS, "hover:bg-secondary focus-visible:ring-ring/50 w-full border-b py-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset")}
            >
              <span className="tabular-nums">{new Date(r.startedAt).toLocaleString()}</span>
              <span className="truncate" title={r.profile}>
                {r.profile || "-"}
              </span>
              <span className="truncate" title={r.mode === CUSTOM_MODE ? r.customArgs : undefined}>
                {modeText(settings, r.mode, r.kind)}
              </span>
              <span className="truncate">{selectionText(r.selection)}</span>
              {TIER_KEYS.map((k) => {
                const s = tierDotStatus(r, k);
                return (
                  <span key={k} className="flex items-center gap-1.5" title={`${tierRole(k)}: ${s}`}>
                    <span className={cn("size-2.5 rounded-full", STATUS_TONE[s].dot)} />
                    <span className="text-muted-foreground tabular-nums">{formatDuration(r.tiers[k]?.durationMs)}</span>
                  </span>
                );
              })}
              <RunStatus status={r.status} />
              <span className="tabular-nums">{formatDuration(runDuration(r))}</span>
              <span className="text-muted-foreground truncate font-mono" title={r.javaVersion}>
                {r.javaVersion?.replace(/^.*version "?|"$/g, "") ?? "-"}
              </span>
            </button>
            );
          })}
        </div>
      </div>
      <TablePager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />
    </section>
    </>
  );
}

const RELEASE_LABEL: Record<ReleaseStatus, { label: string; tone: string }> = {
  running: { label: "Running", tone: "text-brand" },
  awaiting: { label: "Waiting", tone: "text-warning" },
  failed: { label: "Failed", tone: "text-danger" },
  cancelled: { label: "Cancelled", tone: "text-warning" },
  interrupted: { label: "Interrupted", tone: "text-warning" },
  released: { label: "Released", tone: "text-success" },
  "released-with-failures": { label: "With failures", tone: "text-warning" },
};

/** Status of one tier across a release's steps: failed beats cancelled beats running beats passed. */
function tierStatusOf(rec: ReleaseRecord, k: TierKey): TierStatus {
  const st = rec.steps.filter((s) => s.tier === k);
  if (st.length === 0) return "idle";
  for (const s of ["failed", "cancelled", "running"] as const) if (st.some((x) => x.status === s)) return s;
  return st.every((x) => x.status === "passed") ? "passed" : "idle";
}

/** One release as a row that expands into its steps; a step opens its run (if the run folder still exists). */
function ReleaseRow({ rec, runs, onOpenRun }: { rec: ReleaseRecord; runs: RunRecord[]; onOpenRun: (r: RunRecord) => void }) {
  const [open, setOpen] = useState(false);
  const o = RELEASE_LABEL[rec.status];
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="border-b">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(COLS, "hover:bg-secondary focus-visible:ring-ring/50 w-full py-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset")}
      >
        <span className="flex items-center gap-1.5 tabular-nums">
          <Chevron className="size-3.5 shrink-0" />
          {new Date(rec.startedAt).toLocaleString()}
        </span>
        <span className="truncate" title={rec.profile}>
          {rec.profile || "-"}
        </span>
        <span className="flex items-center gap-1.5">
          <Rocket className="size-3.5" /> Release
        </span>
        <span className="truncate font-mono" title={rec.version}>
          {rec.version}
        </span>
        {TIER_KEYS.map((k) => {
          const s = tierStatusOf(rec, k);
          const ms = rec.steps.filter((x) => x.tier === k).reduce((n, x) => n + (x.durationMs ?? 0), 0);
          return (
            <span key={k} className="flex items-center gap-1.5" title={`${tierRole(k)}: ${s}`}>
              <span className={cn("size-2.5 rounded-full", STATUS_TONE[s].dot)} />
              <span className="text-muted-foreground tabular-nums">{formatDuration(ms || undefined)}</span>
            </span>
          );
        })}
        <span className={cn("text-[10px] font-semibold tracking-widest uppercase", o.tone)}>{o.label}</span>
        <span className="tabular-nums">{formatDuration(rec.endedAt ? rec.endedAt - rec.startedAt : undefined)}</span>
        <span className="text-muted-foreground truncate font-mono" title={rec.javaVersion}>
          {rec.javaVersion?.replace(/^.*version "?|"$/g, "") ?? "-"}
        </span>
      </button>
      {open && (
        <div className="bg-secondary/30 py-1">
          {rec.steps.map((s) => {
            const run = s.runDir ? runs.find((r) => r.dir === s.runDir) : undefined;
            return (
              <button
                key={s.index}
                type="button"
                disabled={!run}
                title={run ? "Open this step's run" : "The run folder was pruned or is not available"}
                onClick={() => run && onOpenRun(run)}
                className="hover:bg-secondary flex w-full items-center gap-4 px-4 py-1.5 pl-12 text-left text-xs outline-none disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className="text-muted-foreground w-5 tabular-nums">{s.index + 1}</span>
                <span className="flex w-40 items-center gap-1.5">
                  <span className={cn("size-2.5 rounded-full", STATUS_TONE[s.status].dot)} />
                  {tierRole(s.tier)} {s.modeName}
                </span>
                <span className="text-muted-foreground w-16 tabular-nums">{formatDuration(s.durationMs)}</span>
                <span className="text-muted-foreground tabular-nums">
                  {s.tests ? `${s.tests.run} tests, ${s.tests.failures} failed, ${s.tests.errors} errors, ${s.tests.skipped} skipped` : ""}
                </span>
                {s.accepted && <span className="text-warning text-[10px] font-semibold tracking-widest uppercase">Accepted</span>}
              </button>
            );
          })}
          {rec.overrides.map((x, i) => (
            <div key={i} className="text-warning px-4 py-1 pl-12 text-xs">
              {x.kind === "continue" ? "Continued anyway" : "Packaged anyway"} at step {x.step + 1}: {x.reason}
            </div>
          ))}
          <div className="text-muted-foreground flex items-center gap-2 px-4 py-1 pl-12 text-xs">
            <span className="min-w-0 truncate font-mono" title={rec.dir}>
              {rec.dir}
            </span>
            <CopyButton text={rec.dir} label="Copy release folder path" />
          </div>
        </div>
      )}
    </div>
  );
}

/** Test charts of a run plus its failed-test list; clicking a chart segment or module row filters the list. */
function RunTestResults({ run, tierLabels, tierPaths, modeArgs, offline, rerunOpts, ide }: { run: RunRecord; tierLabels: Record<TierKey, string>; tierPaths: Record<TierKey, string>; modeArgs: string; offline: boolean; rerunOpts: (tier: TierKey, alsoMake: boolean) => RerunOptions; ide: Settings["ide"] }) {
  const [filter, setFilter] = useState<TestFilter | undefined>();
  const failures = failuresByTier(run.tiers, TIER_KEYS);
  return (
    <>
      {failures.length > 0 && <RerunFailedBar failures={failures} tierPaths={tierPaths} optsFor={rerunOpts} />}
      <TestTierBars tiers={run.tiers} tierKeys={TIER_KEYS} tierLabels={tierLabels} tierPaths={tierPaths} onFilter={setFilter} />
      <TestModuleBars tiers={run.tiers} tierKeys={TIER_KEYS} tierLabels={tierLabels} onFilter={setFilter} />
      <SlowestTests tiers={run.tiers} tierKeys={TIER_KEYS} tierLabels={tierLabels} />
      <TestDigest
        tiers={run.tiers}
        tierKeys={TIER_KEYS}
        tierLabels={tierLabels}
        tierPaths={tierPaths}
        modeArgs={modeArgs}
        offline={offline}
        ide={ide}
        filter={filter}
        onClearFilter={() => setFilter(undefined)}
      />
    </>
  );
}

function formatSeconds(s?: number): string {
  if (s === undefined) return "-";
  return s >= 60 ? `${Math.floor(s / 60)}m ${(s % 60).toFixed(0)}s` : `${s.toFixed(1)}s`;
}

/** Per-module Reactor Summary times of each tier, with the change against the previous comparable run. */
function ModuleTimes({ run, allRuns, tierLabels }: { run: RunRecord; allRuns: RunRecord[]; tierLabels: Record<TierKey, string> }) {
  const tiers = TIER_KEYS.filter((k) => (run.tiers[k]?.modules?.length ?? 0) > 0);
  if (tiers.length === 0) return null;
  return (
    <section aria-label="Module times" className="bg-card border">
      <div className="border-b px-5 py-2">
        <h2 className="panel-title">Module times</h2>
        <p className="text-muted-foreground mt-0.5 text-xs">Change is against the previous run with the same profile, mode and tier command.</p>
      </div>
      {tiers.map((k) => {
        const mods = run.tiers[k]!.modules!;
        const prev = previousTierRun(allRuns, run, k);
        const prevBy = new Map((prev?.modules ?? []).map((m) => [m.name, m.seconds]));
        const total = mods.reduce((n, m) => n + (m.seconds ?? 0), 0);
        const prevTotal = prev?.modules?.reduce((n, m) => n + (m.seconds ?? 0), 0);
        return (
          <details key={k} className="border-b last:border-b-0">
            <summary className="flex cursor-pointer items-center gap-3 px-5 py-2 text-xs">
              <span className="font-semibold tracking-wider uppercase">{tierRole(k)}</span>
              <span className="text-muted-foreground truncate">{tierLabels[k]}</span>
              <span className="text-muted-foreground ml-auto tabular-nums">
                {mods.length} modules · {formatSeconds(total)}
                {prevTotal !== undefined && <DeltaText now={total} before={prevTotal} />}
              </span>
            </summary>
            <div className="max-h-72 overflow-auto px-5 pb-3 text-xs">
              <div className="grid grid-cols-[minmax(10rem,1fr)_6rem_6rem_9rem] gap-3 py-1">
                <span className="field-label">Module</span>
                <span className="field-label">Result</span>
                <span className="field-label text-right">Time</span>
                <span className="field-label text-right">vs previous</span>
              </div>
              {mods.map((m) => (
                <div key={m.name} className="grid grid-cols-[minmax(10rem,1fr)_6rem_6rem_9rem] gap-3 py-0.5">
                  <span className="truncate font-mono" title={m.name}>
                    {m.name}
                  </span>
                  <span className={m.status === "SUCCESS" ? "text-muted-foreground" : m.status === "FAILURE" ? "text-danger" : "text-warning"}>{m.status}</span>
                  <span className="text-right tabular-nums">{formatSeconds(m.seconds)}</span>
                  <span className="text-right tabular-nums">
                    {m.seconds !== undefined && prevBy.get(m.name) !== undefined ? (
                      <DeltaText now={m.seconds} before={prevBy.get(m.name)!} />
                    ) : (
                      <span className="text-muted-foreground">{prev ? "new" : "-"}</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </details>
        );
      })}
    </section>
  );
}

/** Signed change in seconds and percent; small changes (under 1 s and 5 %) are shown as unchanged. */
function DeltaText({ now, before }: { now: number; before: number }) {
  const d = now - before;
  const pct = before > 0 ? (d / before) * 100 : 0;
  if (Math.abs(d) < 1 && Math.abs(pct) < 5) return <span className="text-muted-foreground"> ±0</span>;
  return (
    <span className={d > 0 ? "text-warning" : "text-success"}>
      {" "}
      {d > 0 ? "+" : "-"}
      {formatSeconds(Math.abs(d))} ({d > 0 ? "+" : "-"}
      {Math.abs(pct).toFixed(0)}%)
    </span>
  );
}

interface DetailProps {
  run: RunRecord;
  /** All listed runs, to find the previous comparable run for module deltas. */
  allRuns: RunRecord[];
  settings: Settings;
  onBack: () => void;
  onRerun: (run: RunRecord) => string | null;
  busy?: boolean;
  onDeleted: () => void;
}

function RunDetail({ run, allRuns, settings, onBack, onRerun, busy, onDeleted }: DetailProps) {
  const [store, setStore] = useState<LogStore | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Logs are read only when the detail opens, one tier file at a time.
  useEffect(() => {
    const signal = { aborted: false };
    loadRunStore(run.dir, signal).then(
      (s) => !signal.aborted && setStore(s),
      (e) => !signal.aborted && setLoadError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      signal.aborted = true;
    };
  }, [run.dir]);

  // Labels and paths come from the run's profile when it still exists.
  const profile: Profile | undefined = profileByName(settings, run.profile);
  const tierLabels = Object.fromEntries(TIER_KEYS.map((k) => [k, profile ? tierLabel(profile, k) : tierRole(k)])) as Record<TierKey, string>;
  const tierPaths = Object.fromEntries(TIER_KEYS.map((k) => [k, run.tiers[k]?.path ?? profile?.tiers[k].path ?? ""])) as Record<TierKey, string>;
  const modeArgs = useMemo(
    () => (run.mode === CUSTOM_MODE || run.mode === TEST_MODE ? splitArgs(run.customArgs ?? "").join(" ") : modeArgsText(settings, run.mode)),
    [run, settings],
  );

  const doDelete = async () => {
    setDeleting(true);
    try {
      await deleteRun(run.dir);
      onDeleted();
    } catch (e) {
      setConfirmDelete(false);
      setActionError(`Could not delete the run: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="bg-card flex flex-wrap items-center gap-x-5 gap-y-2 border px-5 py-3">
        <Button size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeft /> History
        </Button>
        <RunStatus status={run.status} />
        <span className="text-xs tabular-nums">{new Date(run.startedAt).toLocaleString()}</span>
        <span className="text-xs font-semibold tracking-wider uppercase">{run.profile || "-"}</span>
        <span className="text-muted-foreground text-xs">
          {modeText(settings, run.mode, run.kind)} · {selectionText(run.selection)} · {formatDuration(runDuration(run))}
        </span>
        {run.javaVersion && (
          <span className="text-muted-foreground flex items-center gap-1 font-mono text-xs">
            <Coffee className="size-3.5" /> {run.javaVersion}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} title={busy ? "A run is in progress" : undefined} onClick={() => setActionError(onRerun(run) ?? "")}>
            <RotateCcw /> Rerun same
          </Button>
          <ExportZipButton run={run} />
          <Button size="sm" variant="destructive" onClick={() => setConfirmDelete(true)}>
            <Trash2 /> Delete
          </Button>
        </div>
        <div className="text-muted-foreground flex w-full min-w-0 items-center gap-2 text-xs">
          <span>Run folder</span>
          <span className="min-w-0 truncate font-mono" title={run.dir}>
            {run.dir}
          </span>
          <CopyButton text={run.dir} label="Copy run folder path" />
          {run.mode === CUSTOM_MODE && run.customArgs && <span className="ml-auto truncate font-mono">args: {run.customArgs}</span>}
          {run.modules && (
            <span className="ml-auto truncate font-mono">
              -pl {TIER_KEYS.filter((k) => run.modules?.[k]).map((k) => `${tierRole(k)}: ${run.modules![k]!.join(",")}`).join(" | ")}
              {run.alsoMake === false ? "" : " -am"}
            </span>
          )}
        </div>
      </div>
      {actionError && (
        <div role="alert" className="bg-card border-danger/30 text-danger border px-4 py-3 text-sm">
          {actionError}
        </div>
      )}
      <ModuleTimes run={run} allRuns={allRuns} tierLabels={tierLabels} />
      <RunTestResults
        key={run.dir}
        run={run}
        tierLabels={tierLabels}
        tierPaths={tierPaths}
        modeArgs={modeArgs}
        offline={settings.offline}
        ide={settings.ide}
        rerunOpts={(tier, alsoMake) => ({
          alsoMake,
          offline: settings.offline,
          buildBase: settings.buildBase,
          modeArgs,
          itArgs: itModeArgs(settings.buildModes),
          extraArgs: profile?.tiers[tier].extraArgs ?? "",
        })}
      />
      {store ? (
        <LogViewer
          store={store}
          tierKeys={TIER_KEYS}
          tierLabels={tierLabels}
          initialFollow={false}
          emptyText="No log was saved for this run."
        />
      ) : (
        <div className="bg-card text-muted-foreground min-h-40 flex-1 border p-6 text-sm">
          {loadError ? <span className="text-danger">Could not read the logs: {loadError}</span> : "Loading logs..."}
        </div>
      )}
      <Dialog open={confirmDelete} onOpenChange={(o) => !deleting && setConfirmDelete(o)}>
        <DialogContent className="max-w-md" showClose={false}>
          <DialogHeader>
            <DialogTitle>Delete this run?</DialogTitle>
            <DialogDescription>
              The run folder with its logs and any collected crash files is removed from disk. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void doDelete()}>
              <Trash2 /> Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
