import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AlertCircle, ArrowRight, Blocks, Bot, ChevronRight, Coffee, Copy, FlaskConical, FolderOpen, GitCommitHorizontal, Hammer, HardDrive, History, Layers, Maximize2, Play, RefreshCw, RotateCcw, Rocket, ScrollText, Search, Settings, Square } from "lucide-react";
import { TitleBar } from "@/components/TitleBar";
import { TierCard } from "@/components/TierCard";
import { RunControls } from "@/components/RunControls";
import { LogViewer } from "@/components/LogViewer";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TestDigest, type TestFilter } from "@/components/TestDigest";
import { hasTestData, SlowestTests, TestModuleBars, TestTierBars } from "@/components/TestCharts";
import { TestsPage } from "@/components/TestsPage";
import { Sidebar, type Page } from "@/components/Sidebar";
import { ExportZipButton } from "@/components/ExportZipButton";
import { RerunFailedBar, RerunOutcomes, StaleUpstreamDialog } from "@/components/RerunFailed";
import { SettingsPage } from "@/components/SettingsPage";
import { SETTINGS_GROUPS } from "@/components/settings/registry";
import { HistoryPage } from "@/components/HistoryPage";
import { ReleasePage } from "@/components/ReleasePage";
import { NotesPage } from "@/components/NotesPage";
import { ArtifactsPage } from "@/components/ArtifactsPage";
import { TracePage } from "@/components/trace/TracePage";
import { IntegrationsPage } from "@/components/IntegrationsPage";
import { McpApprovalDialog } from "@/components/McpApprovalDialog";
import { VersionDialog } from "@/components/VersionDialog";
import { WorkspaceWizard } from "@/components/WorkspaceWizard";
import { CommandPalette, type PaletteCommand } from "@/components/CommandPalette";
import { CopyButton, RevealButton } from "@/components/PathText";
import { UploadEarButton } from "@/components/UploadEarButton";
import { earFreshSince, findEar } from "@/lib/winscp";
import { StatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { audit } from "@/lib/audit";
import { useBuild, type StartOptions } from "@/lib/useBuild";
import { useRelease } from "@/lib/useRelease";
import { useMcpServer } from "@/lib/mcp/useMcpServer";
import type { ToolHost } from "@/lib/mcp/tools";
import { testArgs, type TestTarget } from "@/lib/reports";
import { checkUpstream, collectOutcomes, failuresByTier, itModeArgs, itTierArgs, rerunTierArgs, type RerunOptions, type RerunOutcome, type TierFailures, type UpstreamCheck } from "@/lib/rerunFailed";
import { listRuns, type RunRecord } from "@/lib/history";
import { selectedTiers, type TierSelection } from "@/lib/runner";
import { reportHasProblems } from "@/lib/versionCheck";
import { getActiveProfile, isIntegrationEnabled, tierLabel, tierPath, tierRole, type TierKey } from "@/lib/settings";
import { CUSTOM_MODE, TEST_MODE, buildMavenArgs, formatCommand, modeArgsText, perfArgsFor, splitArgs, type BuildMode } from "@/lib/maven";
import { UploadDialog } from "@/components/UploadDialog";
import { UploadPanel } from "@/components/UploadPanel";
import { cancelUpload, openUpload, uploadRunning, useUploadPanelShown, useUploadRunning } from "@/lib/uploadStore";
import { hideSplash, showSplashError } from "@/lib/splash";
import { checkForUpdateOnStartup } from "@/lib/updater";
import { UpdateBanner } from "@/components/UpdateBanner";
import { dispatchLogAction, focusById, onOpenApp } from "@/lib/uiBus";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/Hint";

const ADD_WORKSPACE = "__add_workspace__";

function App() {
  const b = useBuild();
  const [wizard, setWizard] = useState(false);
  const rel = useRelease(b);
  // A palette request for the Release page ("Start release", "Resume release").
  const [releaseIntent, setReleaseIntent] = useState<{ kind: "start" | "resume"; n: number } | undefined>();
  const [mode, setMode] = useState<BuildMode>("");
  const [customArgs, setCustomArgs] = useState("");
  const [selection, setSelection] = useState<TierSelection>({ kind: "all" });
  // Per run, not saved: modules picked per tier (-pl), with -am on by default.
  const [moduleSel, setModuleSel] = useState<Partial<Record<TierKey, string[]>>>({});
  const [alsoMake, setAlsoMake] = useState(true);
  // The run waiting behind the pre-run popup ("Run anyway").
  const [pendingStart, setPendingStart] = useState<StartOptions | null>(null);
  // A re-run of failed tests waiting behind the pre-run popup, and the upstream-changed dialog of one.
  const pendingThunk = useRef<(() => void) | null>(null);
  const [stalePlan, setStalePlan] = useState<{ failures: TierFailures[]; alsoMake: boolean; check: UpstreamCheck } | null>(null);
  const [rerunOutcomes, setRerunOutcomes] = useState<RerunOutcome[]>([]);
  // The open page survives a reload (F5 / Ctrl+R) but not an app restart: kept in sessionStorage.
  const [page, setPage] = useState<Page>(() => {
    const p = sessionStorage.getItem("omsforge.page");
    return p && ["build", "tests", "history", "release", "notes", "integrations", "artifacts", "trace", "settings"].includes(p) ? (p as Page) : "build";
  });
  useEffect(() => {
    sessionStorage.setItem("omsforge.page", page);
  }, [page]);
  // A request to open one integration's detail (palette "Go to MCP"); cleared by any other navigation.
  const [integrationRequest, setIntegrationRequest] = useState<{ id: string; n: number } | undefined>();
  const navigate = useCallback((p: Page, detail?: string) => {
    setIntegrationRequest(p === "integrations" && detail ? (r) => ({ id: detail, n: (r?.n ?? 0) + 1 }) : undefined);
    setPage(p);
  }, []);
  useEffect(() => onOpenApp((id) => navigate("integrations", id)), [navigate]);
  const [now, setNow] = useState(Date.now());
  const [dialog, setDialog] = useState<"prerun" | "details" | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const uploading = useUploadRunning();
  const panelShown = useUploadPanelShown();
  // Ctrl+R / F5 reload the webview; while a build, release or upload is live, ask first (a reload orphans the Maven process).
  const busyRef = useRef(false);
  busyRef.current = b.running || rel.live;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const reload = e.key === "F5" || ((e.ctrlKey || e.metaKey) && (e.key === "r" || e.key === "R"));
      if (!reload || !(busyRef.current || uploadRunning())) return;
      e.preventDefault();
      e.stopPropagation();
      setConfirmReload(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const [settingsTab, setSettingsTab] = useState<{ tab: string; section?: string; n: number } | undefined>();
  // A "Rerun same" waiting for the dashboard state (profile, mode, selection) to apply.
  const [pendingRerun, setPendingRerun] = useState<{ profileId: string; mode: BuildMode; selection: TierSelection; extra: Partial<StartOptions> } | null>(null);
  const attemptRunRef = useRef<(sel: TierSelection, extra?: Partial<StartOptions>) => Promise<void>>(async () => {});
  const { check, running } = b;
  // Build page stepper: 0 = BUILD LOG, 1 = RESULT. A run start opens the log; a finished run opens the result.
  const [buildStep, setBuildStep] = useState(0);
  const [testFilter, setTestFilter] = useState<TestFilter | undefined>();
  // Tests page stepper: 0 = SELECT, 1 = OUTPUT, 2 = RESULTS. Survives a reload like the page.
  const [testsStep, setTestsStep] = useState(() => {
    const s = Number(sessionStorage.getItem("omsforge.testsStep"));
    return s === 1 || s === 2 ? s : 0;
  });
  useEffect(() => {
    sessionStorage.setItem("omsforge.testsStep", String(testsStep));
  }, [testsStep]);
  const wasRunning = useRef(false);
  // Shown on the Build result line when "upload after success" found no new EAR.
  const [earNote, setEarNote] = useState("");
  // Only a run started on the Tests page moves the Tests step; a build from the Build page leaves it alone.
  const testsRun = useRef(false);
  const resultReady = !!b.result || !!b.error;
  useEffect(() => {
    const ended = wasRunning.current && !running;
    if (running) {
      setBuildStep(0);
      setTestFilter(undefined);
      setEarNote("");
      testsRun.current = page === "tests";
      if (testsRun.current) setTestsStep(1);
    } else if (ended && resultReady) {
      setBuildStep(1);
      if (testsRun.current) setTestsStep(2);
    }
    wasRunning.current = running;
    // "Upload after success": when a run ends with a fresh EAR, open the upload window and start it.
    const s = b.settings;
    const o = b.ranOptions;
    if (ended && s && s.winscp.uploadAfterBuild && o && !o.noAutoUpload) {
      const prof = getActiveProfile(s);
      const since = earFreshSince(s, b.result, o);
      if (prof.uploads.targets.length > 0 && since !== undefined) {
        void findEar(prof, since).then((f) => {
          if (f) openUpload({ settings: s, profile: prof, file: f, auto: true, onOpenApps: () => navigate("integrations", "winscp") });
          else setEarNote("No new EAR found, nothing uploaded.");
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  // Log actions need the log mounted and visible: switch to BUILD LOG, then dispatch.
  const logAction = (a: Parameters<typeof dispatchLogAction>[0]) => {
    setBuildStep(0);
    setTimeout(() => dispatchLogAction(a), 50);
  };
  const selKey = JSON.stringify(selection);
  const runningRef = useRef(running);
  runningRef.current = running;
  // What the MCP tools use of the app (refreshed every render); a build Claude requested runs through the same path as the Run button.
  const mcpHost = useRef<ToolHost | null>(null);
  mcpHost.current = {
    settings: () => b.settings!,
    busy: () => runningRef.current,
    status: () => ({ running: b.running, runDir: b.runDir, tiers: b.tiers }),
    cancel: () => b.cancel(),
    startBuild: async (o) => {
      if (runningRef.current) return { kind: "busy" };
      const r = await check(o.selection);
      if (r && reportHasProblems(r)) {
        const text = r.issues
          .filter((i) => i.severity === "error")
          .map((i) => `${i.link}: ${i.title}${i.expected ? ` (expected ${i.expected}, found ${i.found ?? "none"})` : ""}`)
          .join("; ");
        return { kind: "blocked", message: text };
      }
      setPage("build");
      setMode(o.mode);
      setSelection(o.selection);
      setModuleSel(o.modules ?? {});
      const out = await b.exclusive(() => b.runOne({ ...o, noAutoUpload: true }));
      if (out === undefined) return { kind: "busy" };
      if (out === null) return { kind: "error", message: "the run could not start (see the Build page)" };
      return { kind: "done", runDir: out.dir };
    },
  };
  useMcpServer(b.settings?.mcp.enabled ?? false, b.settings?.mcp.port ?? 47821, mcpHost);
  useEffect(() => {
    if (!running) setConfirmStop(false);
    if (!running && !uploading) setConfirmClose(false);
  }, [running, uploading]);

  // Block every close path (title bar X, Alt+F4, taskbar) while a build runs; ask first.
  useEffect(() => {
    const un = getCurrentWindow().onCloseRequested((e) => {
      if (!runningRef.current && !uploadRunning()) return;
      e.preventDefault();
      setConfirmClose(true);
    });
    return () => void un.then((f) => f());
  }, []);

  const stopAndClose = async () => {
    setClosing(true);
    try {
      await Promise.race([Promise.all([b.cancel(), cancelUpload()]), new Promise((r) => setTimeout(r, 5000))]);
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
    if (!pendingRerun || running || page !== "build") return;
    if (activeProfileId !== pendingRerun.profileId || mode !== pendingRerun.mode || selKey !== JSON.stringify(pendingRerun.selection)) return;
    setPendingRerun(null);
    void attemptRunRef.current(pendingRerun.selection, pendingRerun.extra);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRerun, running, page, activeProfileId, mode, selKey]);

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

  // Settings loaded: fade the splash. Settings failed: show the error on the splash.
  const settingsLoaded = !!b.settings;
  const loadError = !b.settings ? b.error : "";
  useEffect(() => {
    if (settingsLoaded) hideSplash();
    else if (loadError) showSplashError(loadError);
  }, [settingsLoaded, loadError]);

  // Look for a new version once per launch, after settings have loaded (the splash is gone by then).
  const checkUpdates = b.settings?.checkUpdates;
  useEffect(() => {
    if (checkUpdates) checkForUpdateOnStartup();
  }, [checkUpdates]);

  if (!b.settings) {
    return (
      <>
        <TitleBar />
        <main className="text-muted-foreground p-6 text-sm">{b.error}</main>
      </>
    );
  }
  const profile = getActiveProfile(b.settings);
  const modes = b.settings.buildModes;
  const uploadAfterOffer = isIntegrationEnabled(b.settings, "winscp") && profile.uploads.targets.length > 0;
  // Fall back to the first configured mode if the selection no longer exists.
  const activeMode = mode === CUSTOM_MODE || modes.some((m) => m.id === mode) ? mode : (modes[0]?.id ?? CUSTOM_MODE);
  const previewArgs = (k: TierKey) =>
    buildMavenArgs(
      b.settings!,
      activeMode,
      profile.tiers[k].extraArgs,
      customArgs,
      perfArgsFor(profile.tiers[k], { modules: moduleSel[k], alsoMake }),
    );
  const previews = Object.fromEntries(b.tierKeys.map((k) => [k, formatCommand(previewArgs(k))])) as Record<TierKey, string>;
  // The EAR is fresh after a passed run that built Custom with packaging (not a test run, not a module subset).
  const earSince = b.running ? undefined : earFreshSince(b.settings, b.result, b.ranOptions);
  const earFresh = earSince !== undefined;
  const ranMode = b.ranOptions?.mode ?? activeMode;
  const rerunModeArgs = ranMode === CUSTOM_MODE || ranMode === TEST_MODE ? splitArgs(b.ranOptions?.customArgs ?? "").join(" ") : modeArgsText(b.settings, ranMode);
  // Labels and paths come from profile data, never hard-coded.
  const tierLabels = Object.fromEntries(b.tierKeys.map((k) => [k, tierLabel(profile, k)])) as Record<TierKey, string>;
  const tierPaths = Object.fromEntries(b.tierKeys.map((k) => [k, tierPath(profile, k)])) as Record<TierKey, string>;
  const selected = selectedTiers(selection);
  const noFolders = b.tierKeys.every((k) => !tierPaths[k]);
  const failedTestCount = b.tierKeys.reduce((n, k) => n + (b.tiers[k]?.digest?.failed.length ?? 0), 0);
  const vmCrashed = b.tierKeys.some((k) => b.tiers[k]?.crashed);
  const testFailures = failedTestCount > 0 || vmCrashed;
  const tierExtraArgs = Object.fromEntries(b.tierKeys.map((k) => [k, profile.tiers[k].extraArgs])) as Record<TierKey, string>;

  // The run screen's current setup as start options (modules only for the tiers in the selection).
  const baseOptions = (sel: TierSelection): StartOptions => ({
    mode: activeMode,
    customArgs,
    selection: sel,
    modules: Object.fromEntries(selectedTiers(sel).map((k) => [k, moduleSel[k] ?? []])),
    alsoMake,
  });
  // Pre-run check: refresh, and stop at the dialog when anything was found.
  const attemptStart = async (o: StartOptions) => {
    const r = await check(o.selection);
    if (r && reportHasProblems(r)) {
      setPendingStart(o);
      setDialog("prerun");
      return;
    }
    void b.start(o);
  };
  const attemptRun = (sel: TierSelection, extra: Partial<StartOptions> = {}) => attemptStart({ ...baseOptions(sel), ...extra });
  attemptRunRef.current = attemptRun;
  // Single test: tier, module and test id; IT tests use the IT mode's profile args.
  const runTest = (tier: TierKey, t: TestTarget) => {
    const itArgs = modes.find((m) => /-P\S*(integration|\bit\b)/i.test(m.args))?.args ?? "";
    const modeArgs = t.source === "failsafe" ? itArgs : "";
    void attemptStart({
      mode: TEST_MODE,
      customArgs: modeArgs,
      selection: { kind: "single", tier },
      argsOverride: {
        [tier]: testArgs(t, modeArgs, b.settings!.offline, t.source === "failsafe" && !itTierArgs(modes) ? "" : profile.tiers[tier].extraArgs),
      },
    });
  };

  // Re-run only the failed tests of the latest run: one command per tier with failures (see lib/rerunFailed.ts).
  const rerunOptsFor = (tier: TierKey, alsoMake: boolean): RerunOptions => ({
    alsoMake,
    offline: b.settings!.offline,
    buildBase: b.settings!.buildBase,
    modeArgs: rerunModeArgs,
    itArgs: itModeArgs(modes),
    itTierArgs: itTierArgs(modes),
    extraArgs: profile.tiers[tier].extraArgs,
  });
  const failures = failuresByTier(b.tiers, b.tierKeys);
  const executeRerun = async (fs: TierFailures[], alsoMake: boolean, buildTiers: TierKey[]) => {
    const optsFor = rerunOptsFor;
    const customArgs = rerunModeArgs;
    const gateSel: TierSelection = { kind: "from", tier: buildTiers[0] ?? fs[0].tier };
    const go = async () => {
      setRerunOutcomes([]);
      await b.exclusive(async () => {
        // Build the out-of-date upstream tiers first (normal run of the current mode), stop if one fails.
        for (const t of buildTiers) {
          const out = await b.runOne({ ...baseOptions({ kind: "single", tier: t }), modules: {} });
          if (!out || out.res.status !== "passed") return;
        }
        const argsOverride = Object.fromEntries(fs.map((f) => [f.tier, rerunTierArgs(f.tests, optsFor(f.tier, alsoMake))]));
        const since = Date.now();
        const out = await b.runOne({ mode: TEST_MODE, customArgs, selection: { kind: "from", tier: fs[0].tier }, argsOverride, kind: "failed-rerun" });
        if (!out) return;
        const items: RerunOutcome[] = [];
        for (const f of fs) items.push(...(await collectOutcomes(tierPaths[f.tier], f.tier, f.tests, since).catch(() => [])));
        setRerunOutcomes(items);
      });
    };
    const r = await check(gateSel);
    if (r && reportHasProblems(r)) {
      pendingThunk.current = () => void go();
      setDialog("prerun");
      return;
    }
    await go();
  };
  const startRerunFailed = async (alsoMake: boolean) => {
    if (failures.length === 0) return;
    const runs = await listRuns("", 50).catch(() => []);
    const chk = await checkUpstream(profile, runs, failures.map((f) => f.tier)).catch(() => ({ stale: [], buildTiers: [] }) as UpstreamCheck);
    if (chk.stale.length > 0) {
      setStalePlan({ failures, alsoMake, check: chk });
      return;
    }
    await executeRerun(failures, alsoMake, []);
  };
  const rerunBar = failures.length > 0 && (
    <RerunFailedBar failures={failures} tierPaths={tierPaths} optsFor={rerunOptsFor} onRun={(am) => void startRerunFailed(am)} busy={b.running} />
  );
  const buildStepTabs = (
    <Tabs value={String(buildStep)} onValueChange={(v) => setBuildStep(Number(v))}>
      <TabsList size="sm" aria-label="Build view">
        <TabsTrigger value="0">Log</TabsTrigger>
        <TabsTrigger value="1" disabled={!resultReady && buildStep !== 1}>
          Result
          {b.result && <span className={cn("size-2 rounded-full", b.result.status === "passed" ? "bg-success" : b.result.status === "failed" ? "bg-danger" : "bg-warning")} aria-hidden />}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
  const rerunResult = <RerunOutcomes outcomes={rerunOutcomes} />;

  // History "Rerun same": restore the run's setup on the dashboard; the effect above then starts it.
  const rerun = (run: RunRecord): string | null => {
    const p = b.settings!.profiles.find((x) => x.name === run.profile);
    if (!p) return `Profile "${run.profile}" no longer exists.`;
    const isTest = run.mode === TEST_MODE;
    if (!isTest && run.mode !== CUSTOM_MODE && !modes.some((m) => m.id === run.mode)) return `Build mode "${run.mode}" no longer exists.`;
    void b.updateSettings({ activeProfileId: p.id });
    if (!isTest) {
      setMode(run.mode);
      setCustomArgs(run.customArgs ?? "");
    }
    setSelection(run.selection);
    setModuleSel(run.modules ?? {});
    setAlsoMake(run.alsoMake ?? true);
    setPendingRerun({
      profileId: p.id,
      mode: isTest ? mode : run.mode,
      selection: run.selection,
      extra: {
        argsOverride: run.argsOverride,
        ...(isTest ? { mode: TEST_MODE, customArgs: run.customArgs ?? "" } : {}),
      },
    });
    setPage("build");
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

  // Command palette entries. Run commands are hidden while a run is going; Stop shows only then.
  // Every run goes through attemptStart, so the pre-run version gate still applies.
  const hasLog = page === "build" || page === "tests";
  const palette: PaletteCommand[] = [
    { id: "nav-build", group: "Navigation", label: "Go to Build", icon: Hammer, shortcut: "Ctrl+1", run: () => setPage("build") },
    { id: "nav-tests", group: "Navigation", label: "Go to Tests", icon: FlaskConical, shortcut: "Ctrl+2", run: () => setPage("tests") },
    { id: "nav-history", group: "Navigation", label: "Go to History", icon: History, shortcut: "Ctrl+3", run: () => setPage("history") },
    { id: "nav-release", group: "Navigation", label: "Go to Release", icon: Rocket, shortcut: "Ctrl+4", run: () => setPage("release") },
    { id: "nav-notes", group: "Navigation", label: "Go to Release notes", icon: ScrollText, shortcut: "Ctrl+5", keywords: ["note", "word", "jira", "changelog"], run: () => setPage("notes") },
    { id: "nav-artifacts", group: "Navigation", label: "Go to Artifacts", icon: HardDrive, shortcut: "Ctrl+6", keywords: ["disk", "cleanup", "snapshot", "m2", "clean"], run: () => setPage("artifacts") },
    { id: "nav-integrations", group: "Navigation", label: "Go to Apps", icon: Blocks, shortcut: "Ctrl+7", keywords: ["integrations", "jira", "winscp", "email", "token"], run: () => setPage("integrations") },
    { id: "nav-trace", group: "Navigation", label: "Go to Trace", icon: GitCommitHorizontal, shortcut: "Ctrl+8", keywords: ["jira", "commit", "cherry-pick", "branch", "hotfix", "contained"], run: () => setPage("trace") },
    { id: "nav-mcp", group: "Navigation", label: "Go to MCP", icon: Bot, keywords: ["claude", "server", "agent", "integration"], run: () => navigate("integrations", "mcp") },
    { id: "nav-settings", group: "Navigation", label: "Go to Settings", icon: Settings, shortcut: "Ctrl+9", run: () => setPage("settings") },
  ];
  if (!running) {
    const allTiers: TierSelection = { kind: "all" };
    for (const m of modes) {
      palette.push({
        id: `run-${m.id}`,
        group: "Run",
        label: `Run ${m.name || "(unnamed)"} on all tiers`,
        icon: Play,
        run: () => {
          setPage("build");
          setMode(m.id);
          setSelection(allTiers);
          void attemptStart({ ...baseOptions(allTiers), mode: m.id });
        },
      });
    }
    palette.push({
      id: "run-custom",
      group: "Run",
      label: "Run Custom (focus the arguments field)",
      icon: Play,
      keywords: ["args", "arguments"],
      run: () => {
        setPage("build");
        setMode(CUSTOM_MODE);
        focusById("custom-args");
      },
    });
    for (const k of b.tierKeys.slice(1)) {
      palette.push({
        id: `from-${k}`,
        group: "Run",
        label: `Run from ${tierRole(k)}`,
        icon: ArrowRight,
        run: () => {
          setPage("build");
          runFrom(k);
        },
      });
    }
    for (const k of b.tierKeys) {
      palette.push({
        id: `only-${k}`,
        group: "Run",
        label: `Run only ${tierRole(k)} with the current mode`,
        icon: Play,
        run: () => {
          const sel: TierSelection = { kind: "single", tier: k };
          setPage("build");
          setSelection(sel);
          void attemptRun(sel);
        },
      });
    }
    if (b.ranOptions) {
      palette.push({
        id: "rerun-last",
        group: "Run",
        label: "Rerun last",
        icon: RotateCcw,
        run: () => {
          setPage(b.ranOptions!.mode === TEST_MODE ? "tests" : "build");
          void attemptStart(b.ranOptions!);
        },
      });
    }
  } else {
    palette.push({ id: "stop", group: "Run", label: "Stop build", icon: Square, run: () => setConfirmStop(true) });
  }
  if (!running) {
    palette.push({
      id: "release-start",
      group: "Release",
      label: "New release",
      icon: Rocket,
      keywords: ["ear", "evidence", "package"],
      run: () => {
        setReleaseIntent((r) => ({ kind: "start", n: (r?.n ?? 0) + 1 }));
        setPage("release");
      },
    });
    if (rel.resumable) {
      palette.push({
        id: "release-resume",
        group: "Release",
        label: `Resume release ${rel.resumable.label}`,
        icon: RotateCcw,
        run: () => {
          setReleaseIntent((r) => ({ kind: "resume", n: (r?.n ?? 0) + 1 }));
          setPage("release");
        },
      });
    }
  }
  if (!running && !b.checking && !noFolders) {
    palette.push({ id: "git-check", group: "Git and versions", label: "GIT check", icon: RefreshCw, keywords: ["version", "status"], run: () => void gitCheck() });
  }
  if (!running) {
    for (const p of b.settings.profiles.filter((x) => x.id !== profile.id)) {
      palette.push({
        id: `profile-${p.id}`,
        group: "Workspace",
        label: `Switch to ${p.name || "(unnamed)"}`,
        icon: Layers,
        keywords: ["profile"],
        run: () => {
          setModuleSel({});
          void b.updateSettings({ activeProfileId: p.id });
        },
      });
    }
    palette.push({
      id: "run-test",
      group: "Tests",
      label: "Run test...",
      icon: FlaskConical,
      keywords: ["class", "method"],
      run: () => {
        setPage("tests");
        setTestsStep(0);
        focusById("test-class");
      },
    });
  }
  if (hasLog) {
    palette.push(
      { id: "log-max", group: "Log", label: "Toggle maximize log", icon: Maximize2, run: () => logAction("toggle-maximize") },
      { id: "log-error", group: "Log", label: "Jump to first error", icon: AlertCircle, run: () => logAction("first-error") },
      { id: "log-find", group: "Log", label: "Find in log", icon: Search, run: () => logAction("focus-search") },
    );
  }
  if (b.runDir) {
    palette.push({ id: "copy-run-dir", group: "Misc", label: "Copy last run folder path", icon: Copy, run: () => void navigator.clipboard.writeText(b.runDir) });
  }
  for (const g of SETTINGS_GROUPS) {
    const open = (section?: string) => () => {
      setSettingsTab((s) => ({ tab: g.id, section, n: (s?.n ?? 0) + 1 }));
      setPage("settings");
    };
    palette.push({ id: `settings-${g.id}`, group: "Settings", label: g.label, icon: Settings, keywords: ["settings"], run: open() });
    if (g.sections.length > 1) {
      for (const s of g.sections) {
        palette.push({ id: `settings-${g.id}-${s.id}`, group: "Settings", label: `${g.label} › ${s.label}`, icon: Settings, keywords: ["settings"], run: open(s.id) });
      }
    }
  }

  const javaBadge = b.java?.error ? (
    <Badge variant="danger" className="font-mono">
      <Coffee />
      <Hint label={b.java.error}>
        <span className="max-w-64 truncate">
          {b.jdk?.name ?? "No JDK"}: check failed
        </span>
      </Hint>
    </Badge>
  ) : (
    <Badge variant="neutral" className="text-muted-foreground border-accent bg-transparent font-mono">
      <Coffee />
      <Hint label="JDK used by this profile (details in Settings)">
        <span className="max-w-64 truncate">
          {b.jdk?.name ?? "No JDK"} {b.java ? b.java.version : "checking..."}
        </span>
      </Hint>
    </Badge>
  );

  return (
    <>
      <div className="flex h-screen flex-col">
      <TitleBar>
          <span data-tauri-drag-region id="workspace-label" className="field-label">
            Workspace
          </span>
          <Select
            value={profile.id}
            onValueChange={(v) => {
              if (v === ADD_WORKSPACE) {
                setWizard(true);
                return;
              }
              setModuleSel({});
              void b.updateSettings({ activeProfileId: v });
            }}
            disabled={b.running}
          >
            <SelectTrigger
              aria-label="Active profile"
              size="sm"
              className="text-muted-foreground min-w-36 max-w-56 border border-accent bg-surface-input px-3 py-0 text-xs font-semibold tracking-wider uppercase *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {b.settings.profiles.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name || "(unnamed)"}
                </SelectItem>
              ))}
              <SelectItem value={ADD_WORKSPACE}>Add workspace...</SelectItem>
            </SelectContent>
          </Select>
          <div data-tauri-drag-region className="h-full flex-1" />
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Search or run (Ctrl+K)"
            className="focus-visible:ring-ring/50 flex h-8 w-72 min-w-0 xl:w-96 2xl:w-[32rem] shrink items-center gap-2 border border-accent bg-surface-input px-3 text-xs text-muted-foreground outline-none transition-colors hover:border-ring hover:text-foreground focus-visible:ring-2 max-lg:hidden"
          >
            <Search className="size-3.5 shrink-0" />
            <span className="flex-1 truncate text-left">Search or run...</span>
            <span className="font-mono text-[10px] tracking-wider">Ctrl K</span>
          </button>
          <div data-tauri-drag-region className="h-full flex-1" />
          <div className="flex items-center gap-2">
            {javaBadge}
          </div>
      </TitleBar>
      <UpdateBanner busy={b.running || rel.live} />
      <div className="flex min-h-0 flex-1">
      <Sidebar page={page} onPage={navigate} running={b.running} testFailures={testFailures} releasing={rel.live} />
      {/* `relative`: the maximized log fills this area (right of the sidebar, below the top bar). */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        <UploadPanel />

        <main className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn("mx-auto flex w-full max-w-[1500px] flex-col gap-4 p-6", panelShown && "pb-40", page === "history" || page === "settings" || (page === "build" && buildStep === 0) || (page === "tests" && testsStep === 1) ? "h-full" : "min-h-full")}>
        {page === "settings" ? (
          <SettingsPage settings={b.settings} onSave={b.updateSettings} tabRequest={settingsTab} busy={b.running || rel.live} />
        ) : page === "history" ? (
          <HistoryPage settings={b.settings} liveDir={running ? b.runDir : ""} liveRelease={rel.live ? (rel.record?.id ?? "") : ""} onRerun={rerun} busy={b.running} onOpenApps={() => navigate("integrations", "winscp")} />
        ) : page === "release" ? (
          <ReleasePage
            settings={b.settings}
            rel={rel}
            running={b.running}
            store={b.store}
            tierKeys={b.tierKeys}
            tierLabels={tierLabels}
            onEdit={() => {
              setSettingsTab((s) => ({ tab: "release", n: (s?.n ?? 0) + 1 }));
              setPage("settings");
            }}
            onGitSettings={() => {
              setSettingsTab((s) => ({ tab: "git", n: (s?.n ?? 0) + 1 }));
              setPage("settings");
            }}
            onStop={() => setConfirmStop(true)}
            onSaveSettings={b.updateSettings}
            intent={releaseIntent}
          />
        ) : page === "artifacts" ? (
          <ArtifactsPage settings={b.settings} busy={b.running || rel.live} onSave={b.updateSettings} />
        ) : page === "trace" ? (
          <TracePage settings={b.settings} />
        ) : page === "integrations" ? (
          <IntegrationsPage settings={b.settings} onSave={b.updateSettings} detailRequest={integrationRequest} />
        ) : page === "notes" ? (
          <NotesPage
            settings={b.settings}
            records={rel.records}
            onSaveSettings={b.updateSettings}
            onOpenSettings={() => {
              setSettingsTab((s) => ({ tab: "release", n: (s?.n ?? 0) + 1 }));
              setPage("settings");
            }}
          />
        ) : page === "tests" ? (
          <TestsPage
            store={b.store}
            tiers={b.tiers}
            tierKeys={b.tierKeys}
            tierLabels={tierLabels}
            tierPaths={tierPaths}
            modeArgs={rerunModeArgs}
            offline={b.settings.offline}
            tierExtraArgs={tierExtraArgs}
            onRunTest={runTest}
            busy={b.running}
            ide={b.settings.ide}
            rerun={rerunResult}
            rerunBar={rerunBar}
            step={testsStep}
            onStep={setTestsStep}
            runningTier={b.tierKeys.find((k) => b.tiers[k]?.status === "running")}
            now={now}
            onStop={() => setConfirmStop(true)}
            failedCount={failedTestCount}
            hasResult={resultReady}
            passed={!testFailures && b.result?.status === "passed"}
            filter={testFilter}
            onFilter={setTestFilter}
          />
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
                    />
                  </div>
                );
              })}
            </div>

            <RunControls
              profile={profile}
              onSmartApply={(sel, mods) => {
                setSelection(sel);
                setModuleSel(mods);
              }}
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
              uploadAfter={uploadAfterOffer ? { checked: b.settings.winscp.uploadAfterBuild, onChange: (v) => void b.updateSettings({ winscp: { ...b.settings!.winscp, uploadAfterBuild: v } }) } : undefined}
              tierPaths={tierPaths}
              moduleSel={moduleSel}
              onModules={(k, v) => setModuleSel((s) => ({ ...s, [k]: v }))}
              alsoMake={alsoMake}
              onAlsoMake={setAlsoMake}
              running={b.running}
              runningTier={b.tierKeys.find((k) => b.tiers[k]?.status === "running")}
              onStart={() => void attemptRun(selection)}
              onStop={b.cancel}
            />

            <div className={cn("min-h-72 flex-1 flex-col", buildStep === 0 ? "flex" : "hidden")}>
              <LogViewer store={b.store} tierKeys={b.tierKeys} tierLabels={tierLabels} headerExtra={buildStepTabs} />
            </div>

            {buildStep === 1 && (
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-3">
                  <span className="panel-title">Build</span>
                  {buildStepTabs}
                </div>
                {!resultReady && (
                  <div className="bg-card text-muted-foreground border px-5 py-8 text-center text-sm">Run a build to see results</div>
                )}
                {b.error && (
                  <div role="alert" className="bg-card border-danger/30 text-danger max-h-48 overflow-auto border px-4 py-3 text-sm break-words whitespace-pre-wrap">
                    {b.error}
                  </div>
                )}
                {b.result && (
                  <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                    <StatusBadge status={b.result.status} />
                    {b.runDir && (
                      <>
                        <span>Logs saved to</span>
                        <Hint label={b.runDir}>
                          <span className="min-w-0 truncate font-mono">
                            {b.runDir}
                          </span>
                        </Hint>
                        <span className="flex shrink-0 items-center gap-2">
                          <CopyButton text={b.runDir} label="Copy run folder path" />
                          <RevealButton path={b.runDir} label="Show run folder in Explorer" />
                          {!b.running && <ExportZipButton dir={b.runDir} iconOnly />}
                        </span>
                      </>
                    )}
                    {earFresh && !b.running && (
                      <span className="ml-auto">
                        <UploadEarButton
                          settings={b.settings}
                          profile={profile}
                          onOpenApps={() => navigate("integrations", "winscp")}
                          resolve={async () => {
                            const f = await findEar(profile, earSince ?? Number.MAX_SAFE_INTEGER);
                            return f ? { file: f } : { error: "No fresh EAR was found in the Custom tier." };
                          }}
                        />
                      </span>
                    )}
                    {earNote && <span className="text-warning">{earNote}</span>}
                  </div>
                )}
                {testFailures && (
                  <button
                    type="button"
                    onClick={() => {
                      setTestsStep(2);
                      setPage("tests");
                    }}
                    className="text-danger flex items-center gap-2 self-start text-xs outline-none hover:underline focus-visible:underline"
                  >
                    <span>{failedTestCount > 0 ? `${failedTestCount} failed test${failedTestCount === 1 ? "" : "s"}` : "Forked VM crash"}</span>
                    <span className="text-muted-foreground">·</span>
                    <span className="flex items-center gap-1">
                      View in Tests <ArrowRight className="size-3.5" />
                    </span>
                  </button>
                )}
                {b.result && hasTestData(b.tiers, b.tierKeys) && (
                  <>
                    <TestTierBars tiers={b.tiers} tierKeys={b.tierKeys} tierLabels={tierLabels} tierPaths={tierPaths} onFilter={setTestFilter} />
                    <TestModuleBars tiers={b.tiers} tierKeys={b.tierKeys} tierLabels={tierLabels} onFilter={setTestFilter} />
                    <SlowestTests tiers={b.tiers} tierKeys={b.tierKeys} tierLabels={tierLabels} />
                  </>
                )}
                {b.result && (
                  <section aria-label="Failed tests panel" className="bg-card flex shrink-0 flex-col gap-3 border p-5">
                    <h2 className="panel-title">Failed tests</h2>
                    {rerunBar}
                    <TestDigest
                      tiers={b.tiers}
                      tierKeys={b.tierKeys}
                      tierLabels={tierLabels}
                      tierPaths={tierPaths}
                      modeArgs={rerunModeArgs}
                      offline={b.settings.offline}
                      tierExtraArgs={tierExtraArgs}
                      onRunTest={runTest}
                      busy={b.running}
                      ide={b.settings.ide}
                      emptyText="No failed tests in this run."
                      filter={testFilter}
                      onClearFilter={() => setTestFilter(undefined)}
                      className="max-h-72 border-0 p-0"
                    />
                  </section>
                )}
                {b.result && rerunResult}
              </div>
            )}
          </>
        )}
        <VersionDialog
          open={dialog !== null}
          mode={dialog ?? "details"}
          report={b.report}
          onCancel={() => {
            setDialog(null);
            setPendingStart(null);
            pendingThunk.current = null;
          }}
          onRunAnyway={() => {
            setDialog(null);
            if (pendingThunk.current) {
              const f = pendingThunk.current;
              pendingThunk.current = null;
              f();
              return;
            }
            void b.start(pendingStart ?? baseOptions(selection));
            setPendingStart(null);
          }}
          onRunFrom={runFrom}
        />
        <StaleUpstreamDialog
          check={stalePlan?.check ?? null}
          onCancel={() => setStalePlan(null)}
          onAnyway={() => {
            const p = stalePlan;
            setStalePlan(null);
            if (p) void executeRerun(p.failures, p.alsoMake, []);
          }}
          onBuildFirst={() => {
            const p = stalePlan;
            setStalePlan(null);
            if (p) void executeRerun(p.failures, p.alsoMake, p.check.buildTiers);
          }}
        />
        <McpApprovalDialog />
        <UploadDialog />
        <Dialog open={confirmClose && (b.running || uploading)} onOpenChange={(o) => !closing && setConfirmClose(o)}>
          <DialogContent className="max-w-md" showClose={false}>
            <DialogHeader>
              <DialogTitle>Close OMS Forge?</DialogTitle>
              <DialogDescription>
                {b.running ? (
                  <>
                    A build is running. Close OMS Forge? This stops the Maven process tree
                    {(() => {
                      const t = b.tierKeys.find((k) => b.tiers[k]?.status === "running");
                      return t ? ` for ${tierRole(t)}` : "";
                    })()}
                    ; remaining tiers are skipped{uploading ? ", and the upload is stopped" : ""}.
                  </>
                ) : (
                  "An upload is running. Closing OMS Forge stops it."
                )}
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
        <Dialog open={confirmReload} onOpenChange={setConfirmReload}>
          <DialogContent className="max-w-md" showClose={false}>
            <DialogHeader>
              <DialogTitle>Reload OMS Forge?</DialogTitle>
              <DialogDescription>
                {b.running
                  ? "A build is running. Reloading loses track of it, so the build is stopped first (Maven process tree killed; remaining tiers skipped)."
                  : rel.live
                    ? "A release is in progress. Reloading stops the release; it can be resumed later."
                    : "An upload is running. Reloading stops it."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmReload(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirmReload(false);
                  void (async () => {
                    if (b.running) await b.cancel();
                    if (uploadRunning()) await cancelUpload();
                    window.location.reload();
                  })();
                }}
              >
                {b.running || uploading ? "Stop and reload" : "Reload"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={confirmStop && b.running} onOpenChange={setConfirmStop}>
          <DialogContent className="max-w-md" showClose={false}>
            <DialogHeader>
              <DialogTitle>Stop the build?</DialogTitle>
              <DialogDescription>
                This kills the Maven process tree
                {(() => {
                  const t = b.tierKeys.find((k) => b.tiers[k]?.status === "running");
                  return t ? ` for ${tierRole(t)}` : "";
                })()}
                . Remaining tiers will be skipped{rel.live ? ", and the release is stopped (it can be resumed later)" : ""}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmStop(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirmStop(false);
                  void b.cancel();
                }}
              >
                <Square className="fill-current" /> Stop build
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
        </main>
      </div>
      </div>
      <WorkspaceWizard
        open={wizard}
        onOpenChange={setWizard}
        settings={b.settings}
        onCreate={(rec) => {
          setModuleSel({});
          audit({ category: "settings", action: "add", summary: `Workspace ${rec.name || "(unnamed)"} added`, workspace: rec.name, result: "ok" });
          void b.updateSettings({ profiles: [...b.settings!.profiles, rec], activeProfileId: rec.id });
        }}
      />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        commands={palette}
        tests={
          running
            ? null
            : {
                key: `${profile.id}|${b.tierKeys.map((k) => tierPaths[k]).join("|")}`,
                tiers: b.tierKeys.map((k) => ({ tier: k, role: tierRole(k), path: tierPaths[k] })),
                onRun: (tier, t) => {
                  setPage("tests");
                  runTest(tier, t);
                },
              }
        }
      />
      </div>
    </>
  );
}

export default App;
