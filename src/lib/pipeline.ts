/**
 * Release pipeline engine: runs the release steps one after another through the normal runner (each step is its own run
 * folder), stops on a failure and waits for a decision, then finishes with the artifact copy and the evidence.
 * The record (releases/<id>/release.json) is saved after every change, so a release can be resumed after an app restart.
 */
import { loadRunLog } from "./history";
import { extractResultBlock } from "./resultBlock";
import { finalizeRelease } from "./evidence";
import { findArtifact, pendingSteps, releaseArgs, saveRelease, type ReleaseRecord, type ReleaseStepRecord } from "./release";
import type { TierResult } from "./runner";
import { getActiveProfile, profileByName, tierRole, type Settings } from "./settings";

/** `retry` reruns the failed step (a live release only; a saved one is resumed instead). */
export type FailureDecision = { kind: "continue" | "package"; reason: string } | { kind: "abort" } | { kind: "retry" };

/** What the host (the UI hook) provides to the engine. */
export interface PipelineDeps {
  settings: Settings;
  /** Run one step as a normal run: single tier, exactly these Maven args. Null when the run could not start. */
  runStep(step: ReleaseStepRecord, args: string[], releaseId: string): Promise<{ tier?: TierResult; runDir: string; javaVersion?: string } | null>;
  /** Ask the user what to do about a failed step. */
  decide(rec: ReleaseRecord, step: ReleaseStepRecord): Promise<FailureDecision>;
  onUpdate(rec: ReleaseRecord): void;
  isCancelled(): boolean;
}

/** Whether a "Package anyway" is possible now: an artifact was built after the release started. */
export async function canPackageAnyway(rec: ReleaseRecord, settings: Settings): Promise<boolean> {
  const profile = profileByName(settings, rec.profile) ?? getActiveProfile(settings);
  return (await findArtifact(profile, rec.config, rec.startedAt).catch(() => null)) !== null;
}

/** Apply a failure decision to the record (no I/O). Returns true when the release goes on to packaging. */
export function applyDecision(rec: ReleaseRecord, step: ReleaseStepRecord, d: FailureDecision): boolean {
  if (d.kind === "retry") {
    rec.status = "running";
    return false;
  }
  if (d.kind === "abort") {
    rec.status = "failed";
    rec.endedAt = Date.now();
    return false;
  }
  rec.overrides.push({ kind: d.kind, reason: d.reason.trim(), step: step.index, at: Date.now() });
  step.accepted = true;
  rec.status = "running";
  if (d.kind === "package") {
    for (const s of pendingSteps(rec)) {
      s.status = "skipped";
      s.reason = `Package anyway: ${d.reason.trim()}`;
    }
    return true;
  }
  return false;
}

async function readTests(step: ReleaseStepRecord, tier?: TierResult): Promise<void> {
  try {
    if (step.runDir) {
      const b = extractResultBlock(await loadRunLog(step.runDir, step.tier));
      step.tests = b.totals;
      step.build = b.build;
    }
  } catch {
    // The log is only a source for the counts; the digest below is the fallback.
  }
  const d = tier?.digest;
  if (!step.tests && d) step.tests = { run: d.tests, failures: d.failures, errors: d.errors, skipped: d.skipped };
}

/**
 * Run the release from its first pending step (all steps for a new one, the failed step for a resume) to the end.
 * `first` is a decision already made for the first pending step (used when a saved failure is decided after a restart).
 * Resolves with the record in its final state: released, released-with-failures, failed or cancelled.
 */
export async function executeRelease(rec: ReleaseRecord, deps: PipelineDeps, first?: FailureDecision): Promise<ReleaseRecord> {
  const profile = profileByName(deps.settings, rec.profile) ?? getActiveProfile(deps.settings);
  const save = async () => {
    await saveRelease(rec).catch((e) => console.error("release record write failed", e));
    deps.onUpdate(structuredClone(rec));
  };
  const finish = async (status?: ReleaseRecord["status"]) => {
    if (status) rec.status = status;
    rec.endedAt = Date.now();
    await save();
    return rec;
  };

  rec.status = "running";
  rec.endedAt = undefined;
  let packaging = false;
  if (first) {
    const s = pendingSteps(rec)[0];
    if (s) packaging = applyDecision(rec, s, first);
    if (first.kind === "abort") return finish();
  }
  await save();

  if (!packaging) {
    for (let i = 0; i < rec.steps.length; i++) {
      const step = rec.steps[i];
      if (step.status === "passed" || step.accepted) continue;
      if (deps.isCancelled()) break;
      step.status = "running";
      step.attempts++;
      step.reason = undefined;
      step.startedAt = Date.now();
      step.durationMs = undefined;
      step.tests = undefined;
      step.build = undefined;
      step.crashed = undefined;
      const args = releaseArgs(deps.settings, profile, step);
      step.command = `mvn ${args.join(" ")}`;
      await save();

      const out = await deps.runStep(step, args, rec.id);
      const t = out?.tier;
      step.runDir = out?.runDir || step.runDir;
      if (out?.javaVersion) rec.javaVersion = out.javaVersion;
      step.status = t?.status === "passed" ? "passed" : deps.isCancelled() || t?.status === "cancelled" ? "cancelled" : "failed";
      step.durationMs = t?.durationMs ?? Date.now() - (step.startedAt ?? Date.now());
      step.reason = t?.reason ?? (out ? undefined : "The step could not be started");
      step.crashed = t?.crashed || undefined;
      step.command = t?.command ?? step.command;
      await readTests(step, t);
      if (step.status === "passed") {
        await save();
        continue;
      }
      if (step.status === "cancelled") break;

      rec.status = "awaiting";
      await save();
      const d = await deps.decide(rec, step);
      if (deps.isCancelled() || d.kind === "abort") return finish("failed");
      packaging = applyDecision(rec, step, d);
      await save();
      if (packaging) break;
      if (d.kind === "retry") i--;
    }
  }

  if (deps.isCancelled()) {
    for (const s of rec.steps) if (s.status === "idle" || s.status === "running") s.status = s.status === "running" ? "cancelled" : "skipped";
    return finish("cancelled");
  }
  await finalizeRelease(rec, deps.settings);
  return finish();
}

/** Short text for a step, e.g. "CORE Unit". */
export const stepName = (s: Pick<ReleaseStepRecord, "tier" | "modeName">): string => `${tierRole(s.tier)} ${s.modeName}`;
