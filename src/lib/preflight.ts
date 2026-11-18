/**
 * Release checks shown in the Create release view. Errors block the start; warnings need a confirmation.
 * Git is read only and never fetched: "behind" is measured against the last fetched state of the upstream.
 */
import { exists, mkdir, remove, writeTextFile } from "@tauri-apps/plugin-fs";
import { readUpstream, type UpstreamState } from "./git";
import { findMode } from "./maven";
import { isInside, propResolver, resolveDestination, safeName, type TierSnapshot } from "./release";
import { expandTemplate } from "./releaseNote";
import { TIER_KEYS, basename, getActiveProfile, tierLabel, tierPath, tierRole, type ReleaseType, type Settings, type TierKey } from "./settings";
import { readTierPoms, reportHasProblems, runChecks, type CheckReport } from "./versionCheck";

/** What the user chose in the Create release view. */
export interface ReleasePlan {
  type: ReleaseType;
  label: string;
  /** The branch each tier must be on (MAIN: the configured release branch; HOTFIX: the picked one). */
  branches: Record<TierKey, string>;
}

/** Git-state checks that only warn on resume or with "Release anyway". */
const OVERRIDABLE = new Set(["dirty", "upstream", "ahead", "behind"]);

export interface PreflightItem {
  id: string;
  level: "ok" | "error" | "warning";
  title: string;
  detail?: string;
}

export interface Preflight {
  items: PreflightItem[];
  /** Any error: the release cannot start. */
  blocking: boolean;
  /** Every error is a git-state check (uncommitted, unpushed, no upstream, behind) that "Release anyway" may demote to a warning. */
  overridable: boolean;
  /** Titles of the warnings (the user confirms these). */
  warnings: string[];
  /** CUSTOM's resolved own version ("" when unknown). */
  version: string;
  /** Resolved destination folder ("" when the destination is not set). */
  destDir: string;
  snapshot: Partial<Record<TierKey, TierSnapshot>>;
  /** Build environment lines of the release note (Core and Country), from the settings' label formats. */
  noteEnv: { core: string; country: string };
}

/** Values the Create release view prefills. */
export interface ReleaseDefaults {
  version: string;
  /** From the label template; "" when it cannot be resolved (then the user types it). */
  label: string;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Version and default label of the active profile, read from the POMs. */
export async function readReleaseDefaults(settings: Settings): Promise<ReleaseDefaults> {
  const profile = getActiveProfile(settings);
  const { poms } = await readTierPoms(settings);
  const version = poms.custom?.version ?? "";
  const art = poms[profile.release.artifact.tier];
  const label = expandTemplate(profile.release.labelTemplate, { version, date: "", profile: profile.name }, propResolver(art?.properties ?? {})).trim();
  return { version, label: /[{]|[$][{]/.test(label) ? "" : label };
}

/** Can files be written below the destination folder? Creates the folder when missing; leaves nothing behind. */
async function probeWritable(dest: string): Promise<string | null> {
  try {
    await mkdir(dest, { recursive: true });
    const probe = `${dest.replace(/[\\/]+$/, "")}\\.omsforge-write-test`;
    await writeTextFile(probe, "ok");
    await remove(probe);
    return null;
  } catch (e) {
    const m = msg(e);
    return /forbidden path|not allowed|scope/i.test(m)
      ? `Not allowed to write there. Choose the folder with the folder button in Settings > Release so OMS Forge is granted access. (${m})`
      : m;
  }
}

/** Run every release check for the active profile. `busy` is true while another run is in progress. */
export async function runPreflight(settings: Settings, busy: boolean, plan: ReleasePlan, opts: { resume?: boolean; force?: boolean } = {}): Promise<Preflight> {
  const profile = getActiveProfile(settings);
  const cfg = profile.release;
  const items: PreflightItem[] = [];
  const add = (id: string, level: PreflightItem["level"], title: string, detail?: string) => items.push({ id, level, title, detail });

  add("idle", busy ? "error" : "ok", busy ? "A run is in progress" : "No run in progress", busy ? "Wait for it to finish or stop it." : undefined);

  const stepProblems: string[] = [];
  if (cfg.steps.length === 0) stepProblems.push("The release has no steps.");
  for (const [i, s] of cfg.steps.entries()) {
    if (!findMode(settings, s.modeId)) stepProblems.push(`Step ${i + 1} (${tierRole(s.tier)}): build mode "${s.modeId}" no longer exists.`);
    if (!tierPath(profile, s.tier)) stepProblems.push(`Step ${i + 1}: the ${tierRole(s.tier)} folder is not set.`);
  }
  if (cfg.formats.length === 0) stepProblems.push("No evidence format is selected.");
  if (!cfg.artifact.module.trim() || !cfg.artifact.pattern.trim()) stepProblems.push("The artifact module or pattern is empty.");
  add("steps", stepProblems.length ? "error" : "ok", stepProblems.length ? "Release setup is incomplete" : `${cfg.steps.length} steps configured`, stepProblems.join("\n") || undefined);

  const { poms } = await readTierPoms(settings);
  const version = poms.custom?.version ?? "";
  const versionBad = !version || version.includes("${");
  add(
    "version",
    versionBad ? "error" : "ok",
    versionBad ? `Release version unknown (${tierRole("custom")} version)` : `Release version ${version}`,
    versionBad ? `The ${tierRole("custom")} own version could not be resolved from its pom.xml.` : undefined,
  );

  const label = plan.label.trim();
  const labelBad = !label ? "The release label is empty." : safeName(label) !== label ? "The label contains characters that are not allowed in a folder or file name." : "";
  add("label", labelBad ? "error" : "ok", labelBad ? "Release label is not valid" : `Release label ${label}`, labelBad || undefined);

  let report: CheckReport | null = null;
  try {
    report = await runChecks(settings, { kind: "all" });
  } catch (e) {
    add("chain", "error", "Version check failed", msg(e));
  }
  if (report) {
    const errs = report.issues.filter((i) => i.severity === "error");
    if (!report.versionCheckEnabled) add("chain", "ok", "Version chain check is off for this profile");
    else if (reportHasProblems(report)) add("chain", "error", `Version chain: ${errs.length} problem${errs.length === 1 ? "" : "s"}`, errs.map((i) => `${i.link}: ${i.title}`).join("\n"));
    else add("chain", "ok", "Version chain is consistent");
  }

  const dest = cfg.destination.trim();
  const destDir = dest
    ? resolveDestination(cfg, { label: label || "<label>", version: version || "<version>", profile: profile.name, prop: propResolver(poms[cfg.artifact.tier]?.properties ?? {}) })
    : "";
  if (!dest) {
    add("dest", "error", "Destination folder not set", "Set it in Settings > Release.");
  } else if (!/^([A-Za-z]:\\|\\\\)/.test(dest)) {
    add("dest", "error", "Destination is not an absolute path", dest);
  } else if (!isInside(dest, destDir)) {
    add("dest", "error", "The path template leaves the destination folder", `${destDir} is not inside ${dest}`);
  } else {
    const bad = await probeWritable(dest);
    add(
      "dest",
      bad ? "error" : "ok",
      bad ? "Destination is not writable" : `Destination writable: ${destDir}`,
      bad ?? ((await exists(destDir).catch(() => false)) ? "The release folder already exists; files are never overwritten (a timestamp is added to a clashing name)." : undefined),
    );
  }

  const snapshot: Preflight["snapshot"] = {};
  const warnings: string[] = [];
  const warn = (id: string, title: string, detail?: string) => {
    add(id, "warning", title, detail);
    warnings.push(title);
  };
  if (report) {
    const git = report.git;
    const ups: Partial<Record<TierKey, UpstreamState>> = {};
    await Promise.all(
      TIER_KEYS.map(async (k) => {
        if (git[k]?.ok) ups[k] = await readUpstream(tierPath(profile, k));
      }),
    );
    const wrongBranch: string[] = [];
    const tracked: string[] = [];
    const untracked: string[] = [];
    const noUpstream: string[] = [];
    const ahead: string[] = [];
    const behind: string[] = [];
    for (const k of TIER_KEYS) {
      const g = git[k];
      const role = tierRole(k);
      if (!g?.ok) {
        const blockedInSettings = g?.error?.includes("blocked in Settings");
        add(`git-${k}`, "error", `${role}: ${blockedInSettings ? "a git command is blocked in Settings → Git" : "git state unreadable"}`, g?.error);
        continue;
      }
      const up = ups[k] ?? {};
      snapshot[k] = {
        path: tierPath(profile, k),
        label: tierLabel(profile, k) || basename(tierPath(profile, k)),
        branch: g.branch,
        hash: g.hash,
        head: g.fullHash,
        upstream: up.upstream,
        tracked: g.tracked,
        untracked: g.untracked,
        ahead: up.ahead,
        behind: up.behind,
        version: poms[k]?.version ?? "",
        parentVersion: poms[k]?.parent?.version,
      };
      const need = plan.branches[k]?.trim() ?? "";
      if (!need) wrongBranch.push(`${role}: no branch ${plan.type === "main" ? "configured (Settings > Release > Branches)" : "selected"}`);
      else if (g.branch !== need) wrongBranch.push(`${role}: on ${g.branch || "(detached)"}, needs ${need}`);
      if (g.tracked > 0) tracked.push(`${role}: ${g.tracked} changed file${g.tracked === 1 ? "" : "s"}`);
      if (g.untracked > 0) untracked.push(`${role}: ${g.untracked} untracked file${g.untracked === 1 ? "" : "s"}`);
      if (up.upstream === undefined) noUpstream.push(`${role}: ${up.note ?? "no upstream"}`);
      else if (up.ahead === undefined || up.behind === undefined) noUpstream.push(`${role}: ${up.note ?? "ahead/behind unknown"}`);
      else {
        if (up.ahead > 0) ahead.push(`${role}: ${up.ahead} commit${up.ahead === 1 ? "" : "s"} not pushed to ${up.upstream}`);
        if (up.behind > 0) behind.push(`${role}: ${up.behind} commit${up.behind === 1 ? "" : "s"} behind ${up.upstream} (pull first)`);
      }
    }
    // A resume follows a fix, and "Release anyway" (force) is the user accepting them, so uncommitted, unpushed
    // or behind states only warn there; the branch still blocks.
    const rule = (id: string, bad: string[], ok: string, title: string, hint?: string, blocksResume = true) => {
      if (bad.length === 0) return add(id, "ok", ok);
      const detail = [...bad, ...(hint ? [hint] : [])].join("\n");
      if ((opts.resume || opts.force) && !blocksResume) warn(id, title, detail);
      else add(id, "error", title, detail);
    };
    rule(
      "branch",
      wrongBranch,
      plan.type === "main" ? "All tiers are on their release branch" : "All tiers are on the selected hotfix branch",
      "A tier is not on the required branch",
      "Switch the branch on the BRANCHES step (when allowed in Settings > Git) or check it out yourself, then Re-check.",
    );
    rule("dirty", tracked, "No uncommitted changes to tracked files", "Uncommitted changes", "Commit or stash them.", false);
    rule("upstream", noUpstream, "Every branch has an upstream", "No upstream to compare with", "Set one with git branch --set-upstream-to.", false);
    rule("ahead", ahead, "Nothing is waiting to be pushed", "Unpushed commits", "Push them first.", false);
    rule("behind", behind, "Not behind the upstream (as last fetched)", "Behind the upstream", "Based on the last fetched state; OMS Forge never fetches.", false);
    if (untracked.length) warn("untracked", "Untracked files", untracked.join("\n"));
    else add("untracked", "ok", "No untracked files");
  }
  // Free disk space is not checked: the webview cannot read it without a new shell permission.

  const env = (k: "core" | "country", template: string): string => {
    const pom = poms[k];
    return pom ? expandTemplate(template, { version: pom.version }, propResolver(pom.properties)).trim() : "";
  };
  const noteEnv = { core: env("core", cfg.note.coreLabelTemplate), country: env("country", cfg.note.countryLabelTemplate) };

  const errors = items.filter((i) => i.level === "error");
  const overridable = errors.length > 0 && errors.every((i) => OVERRIDABLE.has(i.id));
  return { items, blocking: errors.length > 0, overridable, warnings, version, destDir, snapshot, noteEnv };
}
