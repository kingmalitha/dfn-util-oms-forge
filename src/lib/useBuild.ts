import { useCallback, useEffect, useRef, useState } from "react";
import { audit } from "./audit";
import { LogStore } from "./logstore";
import { pruneRuns } from "./history";
import { notifyRunFinished } from "./notify";
import { RunRecorder } from "./runlog";
import { createRun, selectedTiers, verifyJava, type BuildRun, type RunResult, type TierResult, type TierSelection } from "./runner";
import { getActiveProfile, getProfileJdk, loadSettings, saveSettings, tierLabel, tierRole, TIER_KEYS, type Settings, type TierKey } from "./settings";
import { CUSTOM_MODE, TEST_MODE, findMode, type BuildMode } from "./maven";
import { runChecks, type CheckReport } from "./versionCheck";

export interface StartOptions {
  mode: BuildMode;
  customArgs: string;
  selection: TierSelection;
  /** Modules per tier (`-pl`), with `alsoMake` (default on) adding `-am`. */
  modules?: Partial<Record<TierKey, string[]>>;
  alsoMake?: boolean;
  /** Exact per-tier Maven arguments (single test runs). */
  argsOverride?: Partial<Record<TierKey, string[]>>;
  /** Release id when the run is a release step. */
  release?: string;
  /** Set for a run Claude started over MCP: no "upload after success" for it. */
  noAutoUpload?: boolean;
  /** "failed-rerun": re-run of earlier failed tests (recorded in run.json). */
  kind?: "failed-rerun";
}

/** Modules of the tiers that have some picked; undefined when none. */
function pickedModules(m: StartOptions["modules"]): StartOptions["modules"] {
  const e = Object.entries(m ?? {}).filter(([, v]) => v && v.length > 0);
  return e.length > 0 ? (Object.fromEntries(e) as StartOptions["modules"]) : undefined;
}

/** Wires the runner to React state: settings, tier results, log store, and run persistence. */
export function useBuild() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [java, setJava] = useState<{ version?: string; error?: string } | null>(null);
  const [tiers, setTiers] = useState<Partial<Record<TierKey, TierResult>>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [runDir, setRunDir] = useState<string>("");
  const [ranOptions, setRanOptions] = useState<StartOptions | null>(null);
  const [error, setError] = useState<string>("");
  const [report, setReport] = useState<CheckReport | null>(null);
  const [checking, setChecking] = useState(false);
  const checkSeq = useRef(0);
  const store = useRef(new LogStore()).current;
  const current = useRef<BuildRun | null>(null);
  const active = useRef(false);
  /** Set by a release while it runs, so Stop also ends the release (not just the current step). */
  const onCancel = useRef<(() => void) | null>(null);

  useEffect(() => {
    loadSettings().then(setSettings, (e) => setError(String(e)));
  }, []);

  // Prune old run folders once per app start, after settings (keepRuns) are loaded.
  const keepRuns = settings?.keepRuns;
  const pruned = useRef(false);
  useEffect(() => {
    if (keepRuns === undefined || pruned.current) return;
    pruned.current = true;
    pruneRuns(keepRuns, "").catch((e) => console.error("prune runs failed", e));
  }, [keepRuns]);

  const activeProfile = settings ? getActiveProfile(settings) : undefined;
  const activeJdk = settings && activeProfile ? getProfileJdk(settings, activeProfile) : undefined;
  const javaHome = activeJdk?.path;
  const mavenHome = settings?.mavenHome;
  useEffect(() => {
    if (!settings) return;
    setJava(null);
    verifyJava(javaHome ?? "", settings.mavenHome).then(
      (v) => setJava({ version: v.version }),
      (e) => setJava({ error: e instanceof Error ? e.message : String(e) }),
    );
    // Re-check only when the JDK/Maven location changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [javaHome, mavenHome]);

  const updateSettings = useCallback(async (patch: Partial<Settings>) => {
    setSettings((s) => (s ? { ...s, ...patch } : s));
    const next = { ...(await loadSettings()), ...patch };
    await saveSettings(next);
  }, []);

  /** Run `fn` as the one active run: `running` stays true until it settles (a release holds it across its steps). */
  const exclusive = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (active.current) return undefined;
    active.current = true;
    setRunning(true);
    try {
      return await fn();
    } finally {
      active.current = false;
      setRunning(false);
    }
  }, []);

  /** One normal run (own run folder, log, history entry). Call inside `exclusive`. Null when it could not run. */
  const runOne = useCallback(
    async (o: StartOptions): Promise<{ res: RunResult; dir: string } | null> => {
      if (!settings) return null;
      setError("");
      setResult(null);
      setRanOptions(o);
      setTiers({});
      store.clear();
      const startedAt = Date.now();
      const recorder = new RunRecorder({
        profile: getActiveProfile(settings).name,
        mode: o.mode,
        modeName: findMode(settings, o.mode)?.name,
        customArgs: o.mode === CUSTOM_MODE || o.mode === TEST_MODE ? o.customArgs : undefined,
        selection: o.selection,
        modules: pickedModules(o.modules),
        alsoMake: pickedModules(o.modules) ? o.alsoMake !== false : undefined,
        argsOverride: o.argsOverride,
        release: o.release,
        kind: o.kind,
        startedAt,
      }, Object.fromEntries(TIER_KEYS.map((k) => [k, tierLabel(getActiveProfile(settings), k)])));
      try {
        await recorder.init();
        setRunDir(recorder.dir);
      } catch (e) {
        // Keep building even if persistence is unavailable.
        setError(`Run log folder could not be created: ${e instanceof Error ? e.message : String(e)}`);
      }
      // A release logs itself; only stand-alone builds get their own entries.
      const wsName = getActiveProfile(settings).name;
      const modeText = findMode(settings, o.mode)?.name ?? o.mode;
      const tierText = selectedTiers(o.selection).map(tierRole).join(", ");
      if (!o.release) audit({ category: "build", action: "start", summary: `Build started: ${modeText} on ${tierText}`, workspace: wsName, target: recorder.dir || undefined, result: "ok" });
      const run = createRun(settings, {
        ...o,
        runDir: recorder.dir || undefined,
        onTier: (r) => {
          recorder.tier(r);
          setTiers((prev) => ({ ...prev, [r.tier]: r }));
        },
        onLog: (tier, line, stream) => {
          store.push(tier, line, stream);
          recorder.log(tier, line, stream);
        },
      });
      current.current = run;
      try {
        const res = await run.start();
        if (res.javaVersion) recorder.setJava(res.javaVersion);
        setResult(res);
        if (!o.release) {
          audit({
            category: "build",
            action: "finish",
            summary: `Build ${res.status}: ${modeText} on ${tierText}`,
            workspace: wsName,
            target: recorder.dir || undefined,
            result: res.status === "passed" ? "ok" : res.status,
          });
        }
        await recorder.finish(res);
        // A release sends one notification at its end instead of one per step.
        if (settings.notifyOnFinish && !o.release) void notifyRunFinished(res, o.selection, Date.now() - startedAt);
        return { res, dir: recorder.dir };
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return null;
      } finally {
        current.current = null;
      }
    },
    [settings, store],
  );

  const start = useCallback(
    async (o: StartOptions) => {
      if (!settings) return;
      await exclusive(() => runOne(o));
    },
    [settings, exclusive, runOne],
  );

  /** Read git and version state for the active profile. Returns the report (null if settings are not loaded). */
  const check = useCallback(
    async (selection: TierSelection): Promise<CheckReport | null> => {
      if (!settings) return null;
      const seq = ++checkSeq.current;
      setChecking(true);
      try {
        const r = await runChecks(settings, selection);
        if (seq === checkSeq.current) setReport(r);
        return r;
      } catch (e) {
        setError(`Version check failed: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      } finally {
        if (seq === checkSeq.current) setChecking(false);
      }
    },
    [settings],
  );

  const cancel = useCallback(async () => {
    onCancel.current?.();
    await current.current?.cancel();
  }, []);

  return { settings, java, jdk: activeJdk, tiers, running, result, runDir, ranOptions, error, store, start, runOne, exclusive, onCancel, cancel, report, checking, check, updateSettings, tierKeys: TIER_KEYS };
}
