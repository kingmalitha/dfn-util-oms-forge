import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { audit } from "./audit";
import { notifyReleaseFinished } from "./notify";
import { executeRelease, canPackageAnyway, type FailureDecision } from "./pipeline";
import { runPreflight, type Preflight, type ReleasePlan } from "./preflight";
import { createReleaseDir, isFinished, listReleases, resumeStep, saveRelease, stepRecords, type ReleaseRecord } from "./release";
import { osUserName } from "./evidence";
import { TIER_KEYS, getActiveProfile, getProfileJdk } from "./settings";
import type { useBuild } from "./useBuild";

type Build = ReturnType<typeof useBuild>;

/** Release state for the UI: the saved releases, the one being shown (live or opened), preflight, and the start/resume/decide actions. */
export function useRelease(b: Build) {
  const { settings, running, runOne, exclusive, onCancel } = b;
  const [saved, setSaved] = useState<ReleaseRecord[]>([]);
  const [record, setRecord] = useState<ReleaseRecord | null>(null);
  const [live, setLive] = useState(false);
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [canPackage, setCanPackage] = useState(false);
  const resolver = useRef<((d: FailureDecision) => void) | null>(null);
  const cancelled = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setSaved(await listReleases("", 200));
    } catch {
      setSaved([]);
    }
  }, []);

  // Reload the saved releases when idle (also picks up one that ended while another page was shown).
  useEffect(() => {
    if (running || live) return;
    void refresh();
  }, [running, live, refresh]);

  /** The saved releases, newest first, with the live one in its current state. */
  const records = useMemo(() => {
    if (!live || !record) return saved;
    return [record, ...saved.filter((r) => r.id !== record.id)].sort((a, b) => b.startedAt - a.startedAt);
  }, [saved, live, record]);

  /** The newest release that can be resumed (for the command palette). */
  const resumable = useMemo(
    () => records.find((r) => !isFinished(r.status) && r.status !== "running" && (resumeStep(r) || r.status === "failed")) ?? null,
    [records],
  );

  // "Package anyway" is offered only when an EAR from this release exists on disk.
  const recId = record?.id;
  const recStatus = record?.status;
  useEffect(() => {
    setCanPackage(false);
    if (!settings || !record || isFinished(record.status) || record.status === "running") return;
    let alive = true;
    void canPackageAnyway(record, settings).then((ok) => alive && setCanPackage(ok));
    return () => {
      alive = false;
    };
    // The record object changes on every save; its id and status are what matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recId, recStatus, settings]);

  /** Show a saved release (not while one is running). */
  const open = useCallback(
    (id: string | null) => {
      if (live) return;
      setError("");
      setRecord(id ? (saved.find((r) => r.id === id) ?? null) : null);
    },
    [live, saved],
  );

  const check = useCallback(
    async (plan: ReleasePlan, opts: { resume?: boolean; force?: boolean } = {}): Promise<Preflight | null> => {
      if (!settings) return null;
      setChecking(true);
      try {
        const p = await runPreflight(settings, running, plan, opts);
        setPreflight(p);
        return p;
      } catch (e) {
        setError(`Preflight failed: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      } finally {
        setChecking(false);
      }
    },
    [settings, running],
  );

  const launch = useCallback(
    async (rec: ReleaseRecord, first?: FailureDecision) => {
      if (!settings) return;
      await exclusive(async () => {
        cancelled.current = false;
        onCancel.current = () => {
          cancelled.current = true;
          resolver.current?.({ kind: "abort" });
        };
        setLive(true);
        try {
          const final = await executeRelease(
            rec,
            {
              settings,
              runStep: async (step, args, releaseId) => {
                if (cancelled.current) return null;
                const r = await runOne({
                  mode: step.modeId,
                  customArgs: "",
                  selection: { kind: "single", tier: step.tier },
                  argsOverride: { [step.tier]: args },
                  release: releaseId,
                });
                return r ? { tier: r.res.tiers.find((t) => t.tier === step.tier), runDir: r.dir, javaVersion: r.res.javaVersion } : null;
              },
              decide: (_rec, _step) =>
                new Promise<FailureDecision>((resolve) => {
                  resolver.current = (d) => {
                    resolver.current = null;
                    resolve(d);
                  };
                }),
              onUpdate: setRecord,
              isCancelled: () => cancelled.current,
            },
            first,
          );
          setRecord(final);
          audit({
            category: "release",
            action: "finish",
            summary: `Release ${final.label || final.version} ${final.status}`,
            workspace: final.profile,
            target: final.dir,
            result: isFinished(final.status) ? "ok" : final.status === "cancelled" ? "cancelled" : "failed",
            detail: final.status === "released-with-failures" ? "released with accepted failures" : undefined,
          });
          if (settings.notifyOnFinish) void notifyReleaseFinished(final);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          audit({ category: "release", action: "finish", summary: `Release ${rec.label || rec.version} failed`, workspace: rec.profile, target: rec.dir, result: "failed", detail: e instanceof Error ? e.message : String(e) });
        } finally {
          onCancel.current = null;
          resolver.current = null;
          setLive(false);
        }
      });
    },
    [settings, exclusive, onCancel, runOne],
  );

  /**
   * Start a new release. `confirmed` are the warnings the user accepted. Errors out if the checks now block.
   * `force` ("Release anyway") demotes git-state errors (uncommitted, unpushed, no upstream, behind) to warnings;
   * the record then lists every warning of the re-check, so the release shows what was overridden.
   */
  const start = useCallback(
    async (plan: ReleasePlan, lastLabel: string, confirmed: string[], force = false) => {
      if (!settings) return;
      setError("");
      const p = await check(plan, { force });
      if (!p || p.blocking) {
        setError("The checks have blocking problems; the release was not started.");
        return;
      }
      const profile = getActiveProfile(settings);
      const startedAt = Date.now();
      const label = plan.label.trim();
      const { id, dir } = await createReleaseDir(label, startedAt);
      const jdk = getProfileJdk(settings, profile);
      const rec: ReleaseRecord = {
        id,
        dir,
        version: p.version,
        type: plan.type,
        label,
        lastLabel: lastLabel.trim(),
        profile: profile.name,
        user: await osUserName(),
        jdkName: jdk?.name ?? "",
        offline: settings.offline,
        mavenOpts: settings.mavenOpts,
        startedAt,
        status: "running",
        warnings: force ? p.warnings : confirmed,
        config: structuredClone(profile.release),
        steps: stepRecords(settings, profile.release),
        overrides: [],
        tiers: p.snapshot,
        destDir: p.destDir,
        noteEnv: p.noteEnv,
      };
      setRecord(rec);
      audit({ category: "release", action: "start", summary: `Release ${label || p.version} started (${plan.type}, version ${p.version})`, workspace: profile.name, target: dir, result: "ok" });
      await launch(rec);
    },
    [settings, check, launch],
  );

  /** Continue a failed, cancelled or interrupted release at its first unfinished step (also after an app restart). */
  const resume = useCallback(async () => {
    if (!settings || !record) return;
    setError("");
    const branches = Object.fromEntries(TIER_KEYS.map((k) => [k, record.tiers[k]?.branch ?? ""])) as ReleasePlan["branches"];
    const p = await check({ type: record.type, label: record.label, branches }, { resume: true });
    if (!p || p.blocking) {
      setError("The checks have blocking problems; the release was not resumed.");
      return;
    }
    if (p.version !== record.version) {
      setError(`The ${record.profile} version is now ${p.version || "unknown"}, not ${record.version}. Start a new release instead.`);
      return;
    }
    await launch(record);
  }, [settings, record, check, launch]);

  /** Answer the failure prompt: continue anyway, package anyway or abort (needs a reason except for abort). */
  const decide = useCallback(
    async (d: FailureDecision) => {
      if (resolver.current) resolver.current(d);
      else if (record) await launch(record, d);
    },
    [record, launch],
  );

  /** Persist a change to the shown record (the ticket table, ranges, note path) and refresh the list. */
  const update = useCallback(
    async (rec: ReleaseRecord) => {
      await saveRelease(rec);
      setRecord(rec);
      setSaved((all) => all.map((r) => (r.id === rec.id ? rec : r)));
    },
    [],
  );

  return { records, record, live, preflight, checking, error, canPackage, resumable, open, check, start, resume, decide, update, refresh };
}

export type ReleaseApi = ReturnType<typeof useRelease>;
