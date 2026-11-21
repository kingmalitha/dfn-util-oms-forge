/**
 * Smart build: a suggestion of which tiers (and modules) need a rebuild, never an automatic build.
 * A tier counts as changed when its tracked files differ from the commit of its last successful build
 * (committed changes since that commit plus uncommitted tracked changes). Read-only git only.
 */
import { readTextFile } from "@tauri-apps/plugin-fs";
import { diffNames, readHead, trackedChanges } from "./git";
import type { RunRecord } from "./history";
import { TEST_MODE } from "./maven";
import { readModules } from "./pom";
import type { TierSelection } from "./runner";
import { TIER_KEYS, tierPath, type Profile, type TierKey } from "./settings";

export type TierChange = "changed" | "unchanged" | "unknown";

export interface TierSuggestion {
  tier: TierKey;
  /** What the tier's own files say. */
  change: TierChange;
  /** Whether the suggestion includes this tier (own change, unknown, or a lower tier is rebuilt). */
  build: boolean;
  /** Short explanation shown under the tier. */
  reason: string;
  /** When the last successful build of this tier ran (ms), if known. */
  at?: number;
  /** Changed files (repo-relative), uncommitted and committed together. */
  files: string[];
  /** Root `<modules>` entries containing changed files. */
  modules: string[];
  /** A changed file lies outside every module (e.g. the root pom.xml): the whole tier is affected. */
  rootChanged: boolean;
}

export interface SmartSuggestion {
  tiers: Record<TierKey, TierSuggestion>;
  /** Tiers to build, in order; empty when nothing needs a build. */
  buildTiers: TierKey[];
  /** The selection that preselects exactly those tiers (they always form a tail of the chain); undefined when none. */
  selection?: TierSelection;
}

/** The newest run that fully built this tier successfully with a recorded commit, or undefined. */
export function lastGoodBuild(runs: readonly RunRecord[], profileName: string, tier: TierKey, path: string): { head: string; at: number } | undefined {
  const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  for (const r of [...runs].sort((a, b) => b.startedAt - a.startedAt)) {
    const t = r.tiers[tier];
    if (r.profile !== profileName || t?.status !== "passed" || !t.head) continue;
    // Test-only runs and module-limited runs did not build the whole tier.
    if (r.mode === TEST_MODE || r.argsOverride?.[tier] || (r.modules?.[tier]?.length ?? 0) > 0) continue;
    if (t.path && norm(t.path) !== norm(path)) continue;
    return { head: t.head, at: t.startedAt ?? r.startedAt };
  }
  return undefined;
}

/** File name of a porcelain line (`XY path`, or `XY old -> new`), without quotes, forward slashes. */
export function porcelainPath(line: string): string {
  let p = line.slice(3);
  const arrow = p.indexOf(" -> ");
  if (arrow >= 0) p = p.slice(arrow + 4);
  return p.replace(/^"|"$/g, "").replace(/\\/g, "/");
}

/** Root modules that contain changed files; `root` is true when some file is in none of them. */
export function mapToModules(files: readonly string[], modules: readonly string[]): { modules: string[]; root: boolean } {
  const dirs = modules.map((m) => ({ m, dir: m.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "") }));
  const hit = new Set<string>();
  let root = false;
  for (const f of files) {
    const found = dirs.find((d) => d.dir && f.startsWith(`${d.dir}/`));
    if (found) hit.add(found.m);
    else root = true;
  }
  return { modules: modules.filter((m) => hit.has(m)), root };
}

const unknown = (tier: TierKey, reason: string, files: string[] = []): TierSuggestion => ({
  tier,
  change: "unknown",
  build: true,
  reason,
  files,
  modules: [],
  rootChanged: false,
});

async function detectTier(tier: TierKey, path: string, profileName: string, runs: readonly RunRecord[]): Promise<TierSuggestion> {
  if (!path.trim()) return unknown(tier, "No folder set for this tier");
  let dirty: string[];
  try {
    dirty = (await trackedChanges(path)).map(porcelainPath);
  } catch (e) {
    return unknown(tier, `Git status unavailable: ${e instanceof Error ? e.message : String(e)}`);
  }
  const base = lastGoodBuild(runs, profileName, tier, path);
  if (!base) return unknown(tier, "No earlier successful build with a recorded commit", dirty);
  let committed: string[] = [];
  try {
    if ((await readHead(path)) !== base.head) committed = await diffNames(path, base.head);
  } catch (e) {
    return unknown(tier, `Last built commit ${base.head.slice(0, 7)} cannot be compared: ${e instanceof Error ? e.message : String(e)}`, dirty);
  }
  const files = [...new Set([...committed.map((f) => f.replace(/\\/g, "/")), ...dirty])].sort();
  if (files.length === 0) {
    return { tier, change: "unchanged", build: false, reason: `No changes since the last successful build (${base.head.slice(0, 7)})`, at: base.at, files, modules: [], rootChanged: false };
  }
  let modules: string[] = [];
  let root = true;
  try {
    const mm = mapToModules(files, readModules(await readTextFile(`${path.replace(/[\\/]+$/, "")}\\pom.xml`)));
    modules = mm.modules;
    root = mm.root;
  } catch {
    // Root pom unreadable: no module list, the whole tier is suggested.
  }
  const parts = [`${committed.length} committed`, `${dirty.length} uncommitted`].filter((s) => !s.startsWith("0 "));
  return {
    tier,
    change: "changed",
    build: true,
    reason: `${parts.join(" + ")} since ${base.head.slice(0, 7)}`,
    at: base.at,
    files,
    modules,
    rootChanged: root,
  };
}

/** Per-tier detection plus the downstream rule: a rebuilt tier forces every tier above it to rebuild. */
export async function suggestBuild(profile: Profile, runs: readonly RunRecord[]): Promise<SmartSuggestion> {
  const found = await Promise.all(TIER_KEYS.map((k) => detectTier(k, tierPath(profile, k), profile.name, runs)));
  const first = found.findIndex((t) => t.change !== "unchanged");
  const tiers = {} as Record<TierKey, TierSuggestion>;
  found.forEach((t, i) => {
    const forced = first >= 0 && i > first && t.change === "unchanged";
    tiers[t.tier] = forced ? { ...t, build: true, reason: `Rebuilt because ${TIER_KEYS[first].toUpperCase()} is rebuilt (downstream)` } : t;
  });
  if (first < 0) return { tiers, buildTiers: [] };
  return {
    tiers,
    buildTiers: TIER_KEYS.slice(first),
    selection: first === 0 ? { kind: "all" } : { kind: "from", tier: TIER_KEYS[first] },
  };
}
