import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Coffee, History, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { CopyButton } from "@/components/PathText";
import { StatusBadge, STATUS_TONE } from "@/components/status";
import { TestDigest } from "@/components/TestDigest";
import { LogViewer } from "@/components/LogViewer";
import { formatDuration } from "@/components/TierCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { deleteRun, listRuns, loadRunStore, type HistoryStatus, type RunRecord } from "@/lib/history";
import { CUSTOM_MODE, modeArgsText, splitArgs } from "@/lib/maven";
import type { LogStore } from "@/lib/logstore";
import type { TierSelection, TierStatus } from "@/lib/runner";
import { TIER_KEYS, tierLabel, tierRole, type Profile, type Settings, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

interface Props {
  settings: Settings;
  /** Run folder in progress, if any (kept as "running" instead of "interrupted"). */
  liveDir: string;
  /** Load a run's setup into the dashboard and start it. Returns an error message, or null on success. */
  onRerun: (run: RunRecord) => string | null;
}

const COLS = "grid grid-cols-[10rem_minmax(6rem,1fr)_6rem_9rem_repeat(3,4.5rem)_6rem_8rem_6.5rem] items-center gap-3 px-4";

function selectionText(s: TierSelection): string {
  if (s.kind === "all") return "All";
  return s.kind === "from" ? `From ${tierRole(s.tier)}` : `${tierRole(s.tier)} only`;
}

function modeText(settings: Settings, mode: string): string {
  if (mode === CUSTOM_MODE) return "Custom";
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
export function HistoryPage({ settings, liveDir, onRerun }: Props) {
  const [runs, setRuns] = useState<RunRecord[] | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<RunRecord | null>(null);

  const refresh = useCallback(async () => {
    setError("");
    try {
      setRuns(await listRuns(liveDir));
    } catch (e) {
      setRuns([]);
      setError(`Could not read run history: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [liveDir]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (selected) {
    return (
      <RunDetail
        key={selected.dir}
        run={selected}
        settings={settings}
        onBack={() => setSelected(null)}
        onRerun={onRerun}
        onDeleted={() => {
          setSelected(null);
          void refresh();
        }}
      />
    );
  }

  return (
    <section aria-label="Run history" className="bg-card flex min-h-0 flex-1 flex-col overflow-hidden border">
      <div className="flex items-center gap-3 border-b px-5 py-3">
        <h2 className="panel-title">History</h2>
        <span className="text-muted-foreground text-xs tabular-nums">{runs ? `${runs.length} runs` : ""}</span>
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
          {runs?.length === 0 && (
            <div className="text-muted-foreground flex flex-col items-center gap-2 p-10 text-sm">
              <History className="size-6 opacity-60" />
              No saved runs yet.
            </div>
          )}
          {runs?.map((r) => (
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
                {modeText(settings, r.mode)}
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
          ))}
        </div>
      </div>
    </section>
  );
}

interface DetailProps {
  run: RunRecord;
  settings: Settings;
  onBack: () => void;
  onRerun: (run: RunRecord) => string | null;
  onDeleted: () => void;
}

function RunDetail({ run, settings, onBack, onRerun, onDeleted }: DetailProps) {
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
  const profile: Profile | undefined = settings.profiles.find((p) => p.name === run.profile);
  const tierLabels = Object.fromEntries(TIER_KEYS.map((k) => [k, profile ? tierLabel(profile, k) : tierRole(k)])) as Record<TierKey, string>;
  const tierPaths = Object.fromEntries(TIER_KEYS.map((k) => [k, run.tiers[k]?.path ?? profile?.tiers[k].path ?? ""])) as Record<TierKey, string>;
  const modeArgs = useMemo(
    () => (run.mode === CUSTOM_MODE ? splitArgs(run.customArgs ?? "").join(" ") : modeArgsText(settings, run.mode)),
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
          {modeText(settings, run.mode)} · {selectionText(run.selection)} · {formatDuration(runDuration(run))}
        </span>
        {run.javaVersion && (
          <span className="text-muted-foreground flex items-center gap-1 font-mono text-xs">
            <Coffee className="size-3.5" /> {run.javaVersion}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setActionError(onRerun(run) ?? "")}>
            <RotateCcw /> Rerun same
          </Button>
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
        </div>
      </div>
      {actionError && (
        <div role="alert" className="bg-card border-danger/30 text-danger border px-4 py-3 text-sm">
          {actionError}
        </div>
      )}
      <TestDigest tiers={run.tiers} tierKeys={TIER_KEYS} tierLabels={tierLabels} tierPaths={tierPaths} modeArgs={modeArgs} offline={settings.offline} />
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
