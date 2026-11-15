/** Reads POMs, ~/.m2 and git for the active profile and feeds the pure checks in versions.ts. Read-only. */
import { exists, readTextFile, stat } from "@tauri-apps/plugin-fs";
import { homeDir } from "@tauri-apps/api/path";
import { readGitInfo, type GitInfo } from "./git";
import { readTierPom, type TierPom } from "./pom";
import { selectedTiers, type TierSelection } from "./runner";
import { TIER_KEYS, getActiveProfile, tierPath, tierRole, type Profile, type Settings, type TierKey } from "./settings";
import { evaluateVersions, type InstalledParent, type VersionIssue } from "./versions";

export interface CheckReport {
  /** False when the profile has the version check switched off (git info is still read). */
  versionCheckEnabled: boolean;
  git: Partial<Record<TierKey, GitInfo>>;
  poms: Partial<Record<TierKey, TierPom>>;
  issues: VersionIssue[];
  /** Epoch ms. */
  checkedAt: number;
}

/** Whether the report has anything worth stopping a run for: only error-severity issues block. */
export function reportHasProblems(r: CheckReport): boolean {
  return r.issues.some((i) => i.severity === "error");
}

const join = (a: string, b: string): string => `${a.replace(/[\\/]+$/, "")}\\${b}`;
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The Maven repo folder, with `%USERPROFILE%` expanded via the home directory. */
export async function resolveM2Repo(settings: Settings): Promise<string> {
  const raw = settings.m2Repo.trim() || "%USERPROFILE%\\.m2\\repository";
  if (!/%USERPROFILE%/i.test(raw)) return raw;
  const home = (await homeDir()).replace(/[\\/]+$/, "");
  return raw.replace(/%USERPROFILE%/gi, home);
}

async function mtimeOf(path: string): Promise<number | undefined> {
  try {
    const t = (await stat(path)).mtime;
    return t ? t.getTime() : undefined;
  } catch {
    return undefined;
  }
}

/** Root POMs of the active profile's tiers (properties flow from the lower tier up), whether or not the version check is on. */
export async function readTierPoms(settings: Settings, profile: Profile = getActiveProfile(settings)) {
  const vc = profile.versionCheck;
  const poms: Partial<Record<TierKey, TierPom>> = {};
  const errors: Partial<Record<TierKey, string>> = {};
  const pomMtime: Partial<Record<TierKey, number>> = {};
  let inherited: Record<string, string> = {};
  for (const k of TIER_KEYS) {
    const dir = tierPath(profile, k);
    if (!dir) {
      errors[k] = "No folder set";
      inherited = {};
      continue;
    }
    const file = join(dir, "pom.xml");
    try {
      poms[k] = readTierPom(k, file, await readTextFile(file), vc, inherited);
      inherited = poms[k]!.properties;
      pomMtime[k] = await mtimeOf(file);
    } catch (e) {
      errors[k] = `${file}: ${msg(e)}`;
      inherited = {};
    }
  }
  return { poms, errors, pomMtime };
}

/** Git info for every tier, plus the version checks for the tiers in `selection`. */
export async function runChecks(settings: Settings, selection: TierSelection): Promise<CheckReport> {
  const profile = getActiveProfile(settings);
  const inRun = selectedTiers(selection);
  const gitEntries = await Promise.all(
    TIER_KEYS.map(async (k) => {
      const base = profile.tiers[k].baseBranch.trim() || profile.baseBranch;
      return [k, await readGitInfo(tierPath(profile, k), base)] as const;
    }),
  );
  const git = Object.fromEntries(gitEntries) as Partial<Record<TierKey, GitInfo>>;

  const vc = profile.versionCheck;
  if (!vc.enabled) return { versionCheckEnabled: false, git, poms: {}, issues: [], checkedAt: Date.now() };

  const { poms, errors, pomMtime } = await readTierPoms(settings);

  // The installed parent of each built tier whose lower tier is not part of the run.
  const m2 = await resolveM2Repo(settings);
  const installed: Partial<Record<TierKey, InstalledParent>> = {};
  for (let n = 1; n < TIER_KEYS.length; n++) {
    const upper = TIER_KEYS[n];
    const lower = TIER_KEYS[n - 1];
    const parent = poms[upper]?.parent;
    if (!inRun.includes(upper) || inRun.includes(lower) || !parent?.artifactId || !parent.version || parent.version.includes("${")) continue;
    const groupDir = parent.groupId.split(".").filter(Boolean).join("\\");
    const path = [m2, groupDir, parent.artifactId, parent.version, `${parent.artifactId}-${parent.version}.pom`].filter(Boolean).join("\\");
    const found = await exists(path).catch(() => false);
    installed[upper] = { path, exists: found, mtime: found ? await mtimeOf(path) : undefined };
  }

  const lastCommit = Object.fromEntries(
    gitEntries.flatMap(([k, g]) => (g.commitTime !== undefined ? [[k, g.commitTime]] : [])),
  ) as Partial<Record<TierKey, number>>;
  const roles = Object.fromEntries(TIER_KEYS.map((k) => [k, tierRole(k)])) as Record<TierKey, string>;
  const issues = evaluateVersions({ order: TIER_KEYS, roles, poms, errors, inRun, installed, pomMtime, lastCommit });
  return { versionCheckEnabled: true, git, poms, issues, checkedAt: Date.now() };
}
