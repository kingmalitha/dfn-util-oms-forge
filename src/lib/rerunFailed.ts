/**
 * Re-run only the failed tests: one Maven command per tier that has failures, the pre-check against Smart build
 * (an upstream tier that changed since its last build would be tested against the old copy in .m2), and the
 * comparison of the new reports with the earlier failed list.
 */
import { readTextFile, stat } from "@tauri-apps/plugin-fs";
import type { RunRecord } from "./history";
import { splitArgs } from "./maven";
import type { FailedTest } from "./reports";
import type { TierResult } from "./runner";
import { suggestBuild } from "./smartBuild";
import { TIER_KEYS, type Profile, type TierKey } from "./settings";

export interface TierFailures {
  tier: TierKey;
  tests: FailedTest[];
}

/** Failed tests per tier (tier order), without duplicates; tiers with none are left out. */
export function failuresByTier(tiers: Partial<Record<TierKey, TierResult>>, tierKeys: readonly TierKey[] = TIER_KEYS): TierFailures[] {
  const out: TierFailures[] = [];
  for (const tier of tierKeys) {
    const seen = new Set<string>();
    const tests = (tiers[tier]?.digest?.failed ?? []).filter((t) => {
      const k = `${t.module}|${t.className}|${t.method}|${t.source}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (tests.length > 0) out.push({ tier, tests });
  }
  return out;
}

/** Args of the first mode that selects an integration-test profile (used for failsafe tests), or "". */
export function itModeArgs(modes: { args: string }[]): string {
  return itMode(modes)?.args ?? "";
}

/** The integration-test mode (first mode with an IT profile). */
export function itMode<T extends { args: string }>(modes: T[]): T | undefined {
  return modes.find((m) => /-P\S*(integration|\bit\b)/i.test(m.args));
}

/** Whether IT runs get the tier's extra args (the IT mode's "Apply tier extra args"; on when there is no IT mode). */
export function itTierArgs(modes: { args: string; tierArgs?: boolean }[]): boolean {
  return itMode(modes)?.tierArgs !== false;
}

export interface RerunOptions {
  /** `-am`: also rebuild the changed dependency modules inside the tier. */
  alsoMake: boolean;
  offline: boolean;
  /** Settings.buildBase; only its flags (`-D...`, `-P...`) are reused, the goals are replaced by test/verify. */
  buildBase: string;
  /** Args of the mode last run (e.g. an IT profile). */
  modeArgs: string;
  /** Args of the integration-test mode, used for failsafe tests when the last mode had no profile. */
  itArgs: string;
  /** The tier's saved extra args. */
  extraArgs: string;
  /** False when the IT mode does not apply tier extra args: then a rerun with failsafe tests leaves them out. */
  itTierArgs?: boolean;
}

/** Arguments that would skip the tests being re-run. */
const SKIPS_TESTS = /^-D(skipTests|maven\.test\.skip|skipITs|skipUTs|skipTest)(=true)?$/i;
const PROFILE_ARG = /^-P/;

function flagsOnly(text: string): string[] {
  return splitArgs(text).filter((a) => a.startsWith("-") && !SKIPS_TESTS.test(a));
}

/** `Class#m1+m2` selectors, comma separated; a class with a class-level failure (no method) is selected whole. */
function selectors(tests: FailedTest[]): string {
  const byClass = new Map<string, Set<string> | null>();
  for (const t of tests) {
    const simple = t.className.split(".").pop() ?? t.className;
    const cur = byClass.get(simple);
    if (!t.method) byClass.set(simple, null);
    else if (cur === undefined) byClass.set(simple, new Set([t.method]));
    else if (cur) cur.add(t.method);
  }
  return [...byClass].map(([c, m]) => (m ? `${c}#${[...m].join("+")}` : c)).join(",");
}

/**
 * Maven args for the failed tests of one tier:
 * `-B -o -pl <modules> -am test -Dtest=Class#m1+m2,Class2#m3 -Dsurefire.failIfNoSpecifiedTests=false -DfailIfNoTests=false`.
 * Failsafe (integration) failures switch the goal to `verify` and use `-Dit.test`; both kinds in one tier use both.
 */
export function rerunTierArgs(tests: FailedTest[], o: RerunOptions): string[] {
  const unit = tests.filter((t) => t.source !== "failsafe");
  const it = tests.filter((t) => t.source === "failsafe");
  const modules = [...new Set(tests.map((t) => t.module || "."))];
  let modeArgs = flagsOnly(o.modeArgs);
  if (it.length > 0 && !modeArgs.some((a) => PROFILE_ARG.test(a))) modeArgs = [...modeArgs, ...flagsOnly(o.itArgs).filter((a) => PROFILE_ARG.test(a) || !modeArgs.includes(a))];
  return [
    "-B",
    ...flagsOnly(o.buildBase),
    ...modeArgs,
    ...(o.offline ? ["-o"] : []),
    "-pl",
    modules.join(","),
    ...(o.alsoMake ? ["-am"] : []),
    it.length > 0 ? "verify" : "test",
    ...(it.length > 0 && o.itTierArgs === false ? [] : splitArgs(o.extraArgs)),
    ...(unit.length > 0 ? [`-Dtest=${selectors(unit)}`] : []),
    ...(it.length > 0 ? [`-Dit.test=${selectors(it)}`] : []),
    "-Dsurefire.failIfNoSpecifiedTests=false",
    ...(it.length > 0 ? ["-Dfailsafe.failIfNoSpecifiedTests=false"] : []),
    "-DfailIfNoTests=false",
  ];
}

/** Copyable `cd /d "<tier>" && mvn ...` lines, one per tier with failures. */
export function rerunCommandLines(
  failures: TierFailures[],
  tierPaths: Record<TierKey, string>,
  optsFor: (tier: TierKey) => RerunOptions,
): string[] {
  return failures.map((f) => `${tierPaths[f.tier] ? `cd /d "${tierPaths[f.tier]}" && ` : ""}mvn ${rerunTierArgs(f.tests, optsFor(f.tier)).join(" ")}`);
}

export interface UpstreamCheck {
  /** Upstream tiers (below the highest failing tier) that changed since their last build, or have no known build. */
  stale: { tier: TierKey; change: "changed" | "unknown"; reason: string }[];
  /** Tiers to build first, in order: from the first stale tier up to the tier just below the highest failing one. */
  buildTiers: TierKey[];
}

/** Smart build pre-check: is an upstream tier out of date compared with its last successful build? */
export async function checkUpstream(profile: Profile, runs: readonly RunRecord[], failing: readonly TierKey[]): Promise<UpstreamCheck> {
  const top = Math.max(...failing.map((t) => TIER_KEYS.indexOf(t)));
  if (top <= 0) return { stale: [], buildTiers: [] };
  const sug = await suggestBuild(profile, runs);
  const stale = TIER_KEYS.slice(0, top)
    .map((tier) => ({ tier, s: sug.tiers[tier] }))
    .filter((x) => x.s.change !== "unchanged")
    .map((x) => ({ tier: x.tier, change: x.s.change as "changed" | "unknown", reason: x.s.reason }));
  if (stale.length === 0) return { stale, buildTiers: [] };
  return { stale, buildTiers: TIER_KEYS.slice(TIER_KEYS.indexOf(stale[0].tier), top) };
}

export type RerunStatus = "passing" | "failing" | "not-run";

export interface RerunOutcome {
  tier: TierKey;
  test: FailedTest;
  status: RerunStatus;
}

interface CaseState {
  failed: boolean;
  ran: boolean;
}

/** Per-method state of one report file (method names without parameter suffix); "" is the whole class. */
function parseCases(xml: string): Map<string, CaseState> {
  const out = new Map<string, CaseState>();
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) return out;
  const all: CaseState = { failed: false, ran: false };
  for (const tc of Array.from(doc.getElementsByTagName("testcase"))) {
    const name = (tc.getAttribute("name") ?? "").replace(/\[.*$/, "");
    const failed = tc.getElementsByTagName("failure").length > 0 || tc.getElementsByTagName("error").length > 0;
    const ran = tc.getElementsByTagName("skipped").length === 0;
    const cur = out.get(name) ?? { failed: false, ran: false };
    out.set(name, { failed: cur.failed || failed, ran: cur.ran || ran });
    all.failed ||= failed;
    all.ran ||= ran;
  }
  out.set("", all);
  return out;
}

/**
 * Compare the reports written since `since` with the earlier failed tests of one tier: a test is "passing" when its
 * fresh report shows it ran without failure, "failing" when it failed again, and "not-run" when no fresh report has it
 * (e.g. the build stopped before the tests).
 */
export async function collectOutcomes(tierDir: string, tier: TierKey, tests: FailedTest[], since: number): Promise<RerunOutcome[]> {
  const sep = tierDir.includes("/") && !tierDir.includes("\\") ? "/" : "\\";
  const cache = new Map<string, Map<string, CaseState> | null>();
  const load = async (t: FailedTest): Promise<Map<string, CaseState> | null> => {
    const key = `${t.module}|${t.className}`;
    if (cache.has(key)) return cache.get(key)!;
    const base = [tierDir.replace(/[\\/]+$/, ""), ...t.module.split("/").filter(Boolean)].join(sep);
    let found: Map<string, CaseState> | null = null;
    for (const r of ["surefire-reports", "failsafe-reports"]) {
      const file = [base, "target", r, `TEST-${t.className}.xml`].join(sep);
      try {
        const info = await stat(file);
        if (!info.mtime || info.mtime.getTime() < since - 2000) continue;
        found = parseCases(await readTextFile(file));
        break;
      } catch {
        // No report in this folder (stat or read failed).
      }
    }
    cache.set(key, found);
    return found;
  };
  const out: RerunOutcome[] = [];
  for (const t of tests) {
    const cases = await load(t);
    const c = cases?.get(t.method);
    out.push({ tier, test: t, status: !c || !c.ran && !c.failed ? "not-run" : c.failed ? "failing" : "passing" });
  }
  return out;
}
