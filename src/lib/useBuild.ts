import { useCallback, useEffect, useRef, useState } from "react";
import { LogStore } from "./logstore";
import { RunRecorder } from "./runlog";
import { createRun, verifyJava, type BuildRun, type RunResult, type TierResult, type TierSelection } from "./runner";
import { getActiveProfile, getProfileJdk, loadSettings, saveSettings, TIER_KEYS, type Settings, type TierKey } from "./settings";
import type { BuildMode } from "./maven";

export interface StartOptions {
  mode: BuildMode;
  customArgs: string;
  selection: TierSelection;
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
  const store = useRef(new LogStore()).current;
  const current = useRef<BuildRun | null>(null);

  useEffect(() => {
    loadSettings().then(setSettings, (e) => setError(String(e)));
  }, []);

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

  const start = useCallback(
    async (o: StartOptions) => {
      if (!settings || current.current) return;
      setError("");
      setResult(null);
      setRanOptions(o);
      setTiers({});
      store.clear();
      setRunning(true);
      const recorder = new RunRecorder({
        profile: getActiveProfile(settings).name,
        mode: o.mode,
        customArgs: o.mode === "custom" ? o.customArgs : undefined,
        selection: o.selection,
        startedAt: Date.now(),
      });
      try {
        await recorder.init();
        setRunDir(recorder.dir);
      } catch (e) {
        // Keep building even if persistence is unavailable.
        setError(`Run log folder could not be created: ${e instanceof Error ? e.message : String(e)}`);
      }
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
        await recorder.finish(res);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        current.current = null;
        setRunning(false);
      }
    },
    [settings, store],
  );

  const cancel = useCallback(() => void current.current?.cancel(), []);

  return { settings, java, jdk: activeJdk, tiers, running, result, runDir, ranOptions, error, store, start, cancel, updateSettings, tierKeys: TIER_KEYS };
}
