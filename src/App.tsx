import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowLeft, ChevronRight, Coffee, FolderOpen, History as HistoryIcon, RefreshCw, Settings as SettingsIcon, Square } from "lucide-react";
import { TitleBar } from "@/components/TitleBar";
import { TierCard } from "@/components/TierCard";
import { RunControls } from "@/components/RunControls";
import { LogViewer } from "@/components/LogViewer";
import { TestDigest } from "@/components/TestDigest";
import { SettingsPage } from "@/components/SettingsPage";
import { HistoryPage } from "@/components/HistoryPage";
import { VersionDialog } from "@/components/VersionDialog";
import { CopyButton } from "@/components/PathText";
import { StatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useBuild } from "@/lib/useBuild";
import { lastTierDuration, listRuns, type RunRecord } from "@/lib/history";
import { selectedTiers, type TierSelection } from "@/lib/runner";
import { reportHasProblems } from "@/lib/versionCheck";
import { getActiveProfile, tierLabel, tierPath, tierRole, type TierKey } from "@/lib/settings";
import { CUSTOM_MODE, buildMavenArgs, formatCommand, modeArgsText, splitArgs, type BuildMode } from "@/lib/maven";
import { cn } from "@/lib/utils";

function App() {
  const b = useBuild();
  const [mode, setMode] = useState<BuildMode>("");
  const [customArgs, setCustomArgs] = useState("");
  const [selection, setSelection] = useState<TierSelection>({ kind: "all" });
  const [skipPackaging, setSkipPackaging] = useState(false);
  const [pastRuns, setPastRuns] = useState<RunRecord[]>([]);
  const [page, setPage] = useState<"dashboard" | "settings" | "history">("dashboard");
  const [now, setNow] = useState(Date.now());
  const [dialog, setDialog] = useState<"prerun" | "details" | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  // A "Rerun same" waiting for the dashboard state (profile, mode, selection) to apply.
  const [pendingRerun, setPendingRerun] = useState<{ profileId: string; mode: BuildMode; selection: TierSelection } | null>(null);
  const attemptRunRef = useRef<(sel: TierSelection) => Promise<void>>(async () => {});
  const { check, running } = b;
  const selKey = JSON.stringify(selection);
  const runningRef = useRef(running);
  runningRef.current = running;
  useEffect(() => {
    if (!running) setConfirmClose(false);
  }, [running]);

  // Block every close path (title bar X, Alt+F4, taskbar) while a build runs; ask first.
  useEffect(() => {
    const un = getCurrentWindow().onCloseRequested((e) => {
      if (!runningRef.current) return;
      e.preventDefault();
      setConfirmClose(true);
    });
    return () => void un.then((f) => f());
  }, []);

  const stopAndClose = async () => {
    setClosing(true);
    try {
      await Promise.race([b.cancel(), new Promise((r) => setTimeout(r, 5000))]);
    } finally {
      // destroy() skips the close-requested handler, so it cannot loop.
      await getCurrentWindow().destroy();
    }
  };

  useEffect(() => {
    if (!b.running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [b.running]);

  // Start a pending rerun once the dashboard shows the run's profile, mode and selection.
  const activeProfileId = b.settings?.activeProfileId;
  useEffect(() => {
    if (!pendingRerun || running || page !== "dashboard") return;
    if (activeProfileId !== pendingRerun.profileId || mode !== pendingRerun.mode || selKey !== JSON.stringify(pendingRerun.selection)) return;
    setPendingRerun(null);
    void attemptRunRef.current(pendingRerun.selection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRerun, running, page, activeProfileId, mode, selKey]);

  // Saved runs feed the "last time" text on the tier cards; reload after each run and when returning to the dashboard.
  useEffect(() => {
    if (running || page !== "dashboard") return;
    listRuns("", 50).then(setPastRuns, () => setPastRuns([]));
  }, [running, page]);

  // Refresh git and version state on load, when the profile/selection changes, and on window focus.
  useEffect(() => {
    if (!b.settings || running) return;
    void check(selection);
    const onFocus = () => void check(selection);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // `selection` is covered by selKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check, running, selKey]);

  if (!b.settings) {
    return (
      <>
        <TitleBar />
        <main className="text-muted-foreground p-6 text-sm">{b.error || "Loading settings..."}</main>
      </>
    );
  }
  const profile = getActiveProfile(b.settings);
  const modes = b.settings.buildModes;
  // Fall back to the first configured mode if the selection no longer exists.
  const activeMode = mode === CUSTOM_MODE || modes.some((m) => m.id === mode) ? mode : (modes[0]?.id ?? CUSTOM_MODE);
  const previewArgs = (k: TierKey) =>
    buildMavenArgs(b.settings!, activeMode, profile.tiers[k].extraArgs, customArgs, {
      skipModules: skipPackaging ? profile.tiers[k].skipModules : [],
      threads: profile.tiers[k].threads,
    });
  const previews = Object.fromEntries(b.tierKeys.map((k) => [k, formatCommand(previewArgs(k))])) as Record<TierKey, string>;
  const lastMs = Object.fromEntries(b.tierKeys.map((k) => [k, lastTierDuration(pastRuns, profile.name, k, previews[k])])) as Record<TierKey, number | undefined>;
  const ranMode = b.ranOptions?.mode ?? activeMode;
  const rerunModeArgs = ranMode === CUSTOM_MODE ? splitArgs(b.ranOptions?.customArgs ?? "").join(" ") : modeArgsText(b.settings, ranMode);
  // Labels and paths come from profile data, never hard-coded.
  const tierLabels = Object.fromEntries(b.tierKeys.map((k) => [k, tierLabel(profile, k)])) as Record<TierKey, string>;
  const tierPaths = Object.fromEntries(b.tierKeys.map((k) => [k, tierPath(profile, k)])) as Record<TierKey, string>;
  const selected = selectedTiers(selection);
  const noFolders = b.tierKeys.every((k) => !tierPaths[k]);
  const inSettings = page === "settings";
  const inHistory = page === "history";

  // Pre-run check: refresh, and stop at the dialog when anything was found.
  const attemptRun = async (sel: TierSelection) => {
    const r = await check(sel);
    if (r && reportHasProblems(r)) {
      setDialog("prerun");
      return;
    }
    void b.start({ mode: activeMode, customArgs, selection: sel, skipPackaging });
  };
  attemptRunRef.current = attemptRun;
  // History "Rerun same": restore the run's setup on the dashboard; the effect above then starts it.
  const rerun = (run: RunRecord): string | null => {
    const p = b.settings!.profiles.find((x) => x.name === run.profile);
    if (!p) return `Profile "${run.profile}" no longer exists.`;
    if (run.mode !== CUSTOM_MODE && !modes.some((m) => m.id === run.mode)) return `Build mode "${run.mode}" no longer exists.`;
    void b.updateSettings({ activeProfileId: p.id });
    setMode(run.mode);
    setCustomArgs(run.customArgs ?? "");
    setSelection(run.selection);
    setSkipPackaging(run.skipPackaging ?? false);
    setPendingRerun({ profileId: p.id, mode: run.mode, selection: run.selection });
    setPage("dashboard");
    return null;
  };
  const runFrom = (tier: TierKey) => {
    const sel: TierSelection = { kind: "from", tier };
    setDialog(null);
    setSelection(sel);
    void attemptRun(sel);
  };
  // GIT CHECK button: run the full check, then show the result.
  const gitCheck = async () => {
    const r = await check(selection);
    if (r) setDialog("details");
  };

  const javaBadge = b.java?.error ? (
    <Badge variant="danger" title={b.java.error} className="font-mono">
      <Coffee /> {b.jdk?.name ?? "No JDK"}: check failed
    </Badge>
  ) : (
    <Badge variant="neutral" title="JDK used by this profile (details in Settings)" className="font-mono">
      <Coffee /> {b.jdk?.name ?? "No JDK"} {b.java ? b.java.version : "checking..."}
    </Badge>
  );

  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col">
      <TitleBar />
      <main className="mx-auto flex min-h-0 w-full max-w-[1500px] flex-1 flex-col gap-4 p-6">
        <header className="flex items-center gap-3">
          <span id="workspace-label" className="field-label">
            Workspace
          </span>
          <Select
            value={profile.id}
            onValueChange={(v) => void b.updateSettings({ activeProfileId: v })}
            disabled={b.running || inSettings || inHistory}
          >
            <SelectTrigger aria-label="Active profile" className="h-8 min-w-36 text-xs font-semibold tracking-wider uppercase">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {b.settings.profiles.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name || "(unnamed)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={b.running || b.checking || noFolders || inSettings || inHistory} onClick={() => void gitCheck()}>
              <RefreshCw className={cn(b.checking && "animate-spin")} /> GIT
            </Button>
            {javaBadge}
            <Button size="sm" variant={inHistory ? "secondary" : "ghost"} disabled={b.running} onClick={() => setPage(inHistory ? "dashboard" : "history")}>
              {inHistory ? <ArrowLeft /> : <HistoryIcon />}
              {inHistory ? "Back to builds" : "History"}
            </Button>
            <Button
              size="sm"
              variant={inSettings ? "secondary" : "ghost"}
              disabled={b.running}
              onClick={() => setPage(inSettings ? "dashboard" : "settings")}
            >
              {inSettings ? <ArrowLeft /> : <SettingsIcon />}
              {inSettings ? "Back to builds" : "Settings"}
            </Button>
          </div>
        </header>

        {inSettings ? (
          <SettingsPage key={JSON.stringify(b.settings)} settings={b.settings} onSave={b.updateSettings} />
        ) : inHistory ? (
          <HistoryPage settings={b.settings} liveDir={running ? b.runDir : ""} onRerun={rerun} />
        ) : (
          <>
            {noFolders && (
              <div className="bg-card border-warning/30 text-warning flex items-center gap-3 border px-4 py-3 text-sm">
                <FolderOpen className="size-4 shrink-0" />
                <span className="flex-1">No tier folders are set for this profile. Choose them in Settings before running a build.</span>
                <Button size="sm" variant="outline" onClick={() => setPage("settings")}>
                  Open settings
                </Button>
              </div>
            )}

            {/* Tier chain: the build order, with connectors that take the upstream tier's state. */}
            <div className="flex items-stretch gap-0" role="list" aria-label="Tier build order">
              {b.tierKeys.map((k, i) => {
                const upstream = i > 0 ? b.tiers[b.tierKeys[i - 1]]?.status : undefined;
                return (
                  <div key={k} role="listitem" className="flex min-w-0 flex-1 items-stretch">
                    {i > 0 && (
                      <div className="flex w-9 shrink-0 items-center justify-center" aria-hidden>
                        <div
                          className={cn(
                            "h-px flex-1 transition-colors",
                            upstream === "passed" ? "bg-success/70" : upstream === "failed" ? "bg-danger/60" : "bg-foreground/20",
                          )}
                        />
                        <ChevronRight
                          className={cn(
                            "-ml-1 size-4 shrink-0",
                            upstream === "passed" ? "text-success" : upstream === "failed" ? "text-danger" : "text-muted-foreground",
                          )}
                        />
                      </div>
                    )}
                    <TierCard
                      label={tierLabels[k]}
                      path={tierPaths[k]}
                      role={tierRole(k)}
                      selected={selected.includes(k)}
                      result={b.tiers[k]}
                      git={b.report?.git[k]}
                      now={now}
                      lastMs={lastMs[k]}
                    />
                  </div>
                );
              })}
            </div>

            <RunControls
              tierKeys={b.tierKeys}
              tierLabels={tierLabels}
              modes={modes}
              mode={activeMode}
              onMode={setMode}
              previews={previews}
              selectedTiers={selected}
              customArgs={customArgs}
              onCustomArgs={setCustomArgs}
              selection={selection}
              onSelection={setSelection}
              continueOnFailure={b.settings.continueOnFailure}
              onContinueOnFailure={(v) => void b.updateSettings({ continueOnFailure: v })}
              skipPackaging={skipPackaging}
              onSkipPackaging={setSkipPackaging}
              skipModules={Object.fromEntries(b.tierKeys.map((k) => [k, profile.tiers[k].skipModules])) as Record<TierKey, string[]>}
              running={b.running}
              runningTier={b.tierKeys.find((k) => b.tiers[k]?.status === "running")}
              onStart={() => void attemptRun(selection)}
              onStop={b.cancel}
            />

            {b.error && (
              <div role="alert" className="bg-card border-danger/30 text-danger border px-4 py-3 text-sm">
                {b.error}
              </div>
            )}
            {b.result && (
              <div className="text-muted-foreground flex items-center gap-2 text-xs">
                <StatusBadge status={b.result.status} />
                {b.runDir && (
                  <>
                    <span>Logs saved to</span>
                    <span className="min-w-0 truncate font-mono" title={b.runDir}>
                      {b.runDir}
                    </span>
                    <CopyButton text={b.runDir} label="Copy run folder path" />
                  </>
                )}
              </div>
            )}

            <TestDigest tiers={b.tiers} tierKeys={b.tierKeys} tierLabels={tierLabels} tierPaths={tierPaths} modeArgs={rerunModeArgs} offline={b.settings.offline} />

            <LogViewer store={b.store} tierKeys={b.tierKeys} tierLabels={tierLabels} />
          </>
        )}
        <VersionDialog
          open={dialog !== null}
          mode={dialog ?? "details"}
          report={b.report}
          onCancel={() => setDialog(null)}
          onRunAnyway={() => {
            setDialog(null);
            void b.start({ mode: activeMode, customArgs, selection, skipPackaging });
          }}
          onRunFrom={runFrom}
        />
        <Dialog open={confirmClose && b.running} onOpenChange={(o) => !closing && setConfirmClose(o)}>
          <DialogContent className="max-w-md" showClose={false}>
            <DialogHeader>
              <DialogTitle>Close OMS Forge?</DialogTitle>
              <DialogDescription>
                A build is running. Close OMS Forge? This stops the Maven process tree
                {(() => {
                  const t = b.tierKeys.find((k) => b.tiers[k]?.status === "running");
                  return t ? ` for ${tierRole(t)}` : "";
                })()}
                ; remaining tiers are skipped.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={closing} onClick={() => setConfirmClose(false)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={closing} onClick={() => void stopAndClose()}>
                <Square className="fill-current" /> Stop and close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
      </div>
    </TooltipProvider>
  );
}

export default App;
