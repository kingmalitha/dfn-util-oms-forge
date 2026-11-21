import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, readDir, readTextFile, remove } from "@tauri-apps/plugin-fs";
import { LogStore } from "./logstore";
import type { BuildMode } from "./maven";
import type { ModuleStat, SlowTest } from "./reports";
import type { RunResult, TierResult, TierSelection } from "./runner";
import { TIER_KEYS, type TierKey } from "./settings";

/** Most runs listed in the History view. */
export const MAX_LISTED_RUNS = 200;

const RUN_DIR = /^\d{8}-\d{6}/;

export type HistoryStatus = RunResult["status"] | "running" | "interrupted";

export interface RunRecord {
  /** Absolute run folder. */
  dir: string;
  name: string;
  profile: string;
  mode: BuildMode;
  customArgs?: string;
  selection: TierSelection;
  skipPackaging?: boolean;
  modules?: Partial<Record<TierKey, string[]>>;
  alsoMake?: boolean;
  argsOverride?: Partial<Record<TierKey, string[]>>;
  /** Id of the release this run is a step of. */
  release?: string;
  /** "failed-rerun": the run only re-ran earlier failed tests. */
  kind?: "failed-rerun";
  startedAt: number;
  endedAt?: number;
  status: HistoryStatus;
  javaVersion?: string;
  tiers: Partial<Record<TierKey, TierResult>>;
}

/** Digest as stored in run.json: counts and failed test ids only (no messages or traces). */
interface StoredDigest {
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  modules?: ModuleStat[];
  slowest?: SlowTest[];
  failed?: { id: string; module?: string; kind?: "failure" | "error"; source?: "surefire" | "failsafe" }[];
}

async function runsDir(): Promise<string> {
  return join(await appDataDir(), "runs");
}

function toTier(raw: Omit<TierResult, "digest"> & { digest?: StoredDigest }): TierResult {
  const d = raw.digest;
  if (!d) return raw as TierResult;
  return {
    ...raw,
    digest: {
      tests: d.tests ?? 0,
      failures: d.failures ?? 0,
      errors: d.errors ?? 0,
      skipped: d.skipped ?? 0,
      modules: Array.isArray(d.modules)
        ? d.modules
            .filter((m) => m && typeof m.module === "string" && typeof m.tests === "number")
            .map((m) => ({ module: m.module, tests: m.tests, failures: m.failures ?? 0, errors: m.errors ?? 0, skipped: m.skipped ?? 0, timeMs: m.timeMs }))
        : undefined,
      slowest: Array.isArray(d.slowest)
        ? d.slowest
            .filter((x) => x && typeof x.className === "string" && typeof x.timeMs === "number")
            .map((x) => ({ module: x.module ?? "", className: x.className, method: x.method ?? "", timeMs: x.timeMs, status: x.status === "failed" || x.status === "skipped" ? x.status : ("passed" as const) }))
        : undefined,
      failed: (d.failed ?? []).map((f) => {
        const i = f.id.lastIndexOf("#");
        return {
          module: f.module ?? "",
          className: i >= 0 ? f.id.slice(0, i) : f.id,
          method: i >= 0 ? f.id.slice(i + 1) : "",
          kind: f.kind ?? "failure",
          message: "",
          trace: "",
          source: f.source ?? "surefire",
        };
      }),
    },
  };
}

/** A per-tier map from run.json, keeping only known tiers whose value passes `ok`; undefined when nothing is left. */
function tierRecord<T>(raw: unknown, ok: (v: unknown) => boolean): Partial<Record<TierKey, T>> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Partial<Record<TierKey, T>> = {};
  for (const k of TIER_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (ok(v)) out[k] = v as T;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

async function readRun(root: string, name: string, liveDir: string): Promise<RunRecord | null> {
  try {
    const dir = await join(root, name);
    const j = JSON.parse(await readTextFile(await join(dir, "run.json")));
    if (!j || typeof j !== "object" || typeof j.startedAt !== "number") return null;
    const tiers: RunRecord["tiers"] = {};
    for (const t of Array.isArray(j.tiers) ? j.tiers : []) {
      if (t && (TIER_KEYS as readonly string[]).includes(t.tier)) tiers[t.tier as TierKey] = toTier(t);
    }
    // A run still marked "running" that is not the live run was cut off (crash, kill, power loss).
    const status: HistoryStatus = j.status === "running" && dir !== liveDir ? "interrupted" : (j.status ?? "interrupted");
    return {
      dir,
      name,
      profile: String(j.profile ?? ""),
      mode: String(j.mode ?? ""),
      customArgs: typeof j.customArgs === "string" ? j.customArgs : undefined,
      selection: j.selection?.kind ? j.selection : { kind: "all" },
      skipPackaging: j.skipPackaging === true ? true : undefined,
      modules: tierRecord<string[]>(j.modules, (v) => Array.isArray(v) && v.every((m) => typeof m === "string")),
      alsoMake: typeof j.alsoMake === "boolean" ? j.alsoMake : undefined,
      argsOverride: tierRecord<string[]>(j.argsOverride, (v) => Array.isArray(v) && v.every((m) => typeof m === "string")),
      release: typeof j.release === "string" ? j.release : undefined,
      kind: j.kind === "failed-rerun" ? "failed-rerun" : undefined,
      startedAt: j.startedAt,
      endedAt: typeof j.endedAt === "number" ? j.endedAt : undefined,
      status,
      javaVersion: typeof j.javaVersion === "string" ? j.javaVersion : undefined,
      tiers,
    };
  } catch {
    // Missing or corrupt run.json: skip this folder.
    return null;
  }
}

/** Names of run folders, newest first (names are timestamps). */
async function runFolders(root: string): Promise<string[]> {
  if (!(await exists(root))) return [];
  const entries = await readDir(root);
  return entries
    .filter((e) => e.isDirectory && RUN_DIR.test(e.name))
    .map((e) => e.name)
    .sort()
    .reverse();
}

/** Saved runs, newest first, capped. `liveDir` is the run in progress (it stays "running"). */
export async function listRuns(liveDir = "", cap = MAX_LISTED_RUNS): Promise<RunRecord[]> {
  const root = await runsDir();
  const names = await runFolders(root);
  const out: RunRecord[] = [];
  for (const name of names) {
    if (out.length >= cap) break;
    const r = await readRun(root, name, liveDir);
    if (r) out.push(r);
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

/** Most recent earlier run of the same profile and mode whose tier passed with the same command. */
export function previousTierRun(runs: readonly RunRecord[], run: RunRecord, tier: TierKey): TierResult | undefined {
  const cmd = run.tiers[tier]?.command;
  return runs
    .filter((r) => r.dir !== run.dir && r.startedAt < run.startedAt && r.profile === run.profile && r.mode === run.mode)
    .filter((r) => r.tiers[tier]?.status === "passed" && r.tiers[tier]?.command === cmd)
    .sort((a, b) => b.startedAt - a.startedAt)[0]?.tiers[tier];
}

/** Duration of the latest passed run of a tier with this exact command (same profile), for "last time". */
export function lastTierDuration(runs: readonly RunRecord[], profile: string, tier: TierKey, command: string): number | undefined {
  const r = runs
    .filter((x) => x.profile === profile && x.tiers[tier]?.status === "passed" && x.tiers[tier]?.command === command)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  return r?.tiers[tier]?.durationMs;
}

/** Log file names per tier as recorded in run.json (`tiers[].log`); empty for older runs. */
export async function loadLogNames(runDir: string): Promise<Partial<Record<TierKey, string>>> {
  const out: Partial<Record<TierKey, string>> = {};
  try {
    const j = JSON.parse(await readTextFile(await join(runDir, "run.json")));
    for (const t of Array.isArray(j?.tiers) ? j.tiers : []) {
      if (t && (TIER_KEYS as readonly string[]).includes(t.tier) && typeof t.log === "string" && !/[\\/]/.test(t.log)) out[t.tier as TierKey] = t.log;
    }
  } catch {
    // No readable run.json: fall back to the old names.
  }
  return out;
}

/**
 * Absolute path of a tier's log in a run folder: the recorded `<tier>-<mode>.log` (`log`, or looked up in run.json
 * when omitted), else the old `<tier>.log` of older runs. The path may not exist.
 */
export async function tierLogFile(runDir: string, tier: TierKey, log?: string): Promise<string> {
  const name = log ?? (await loadLogNames(runDir))[tier];
  if (name) {
    const file = await join(runDir, name);
    if (await exists(file)) return file;
  }
  return join(runDir, `${tier}.log`);
}

/** Log of one tier, as lines. Empty when the file is missing. */
export async function loadRunLog(runDir: string, tier: TierKey, log?: string): Promise<string[]> {
  const file = await tierLogFile(runDir, tier, log);
  if (!(await exists(file))) return [];
  const lines = (await readTextFile(file)).split("\n").map((l) => l.replace(/\r$/, ""));
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** A LogStore filled from the saved tier logs, in build order. Stops early if `signal.aborted`. */
export async function loadRunStore(runDir: string, signal?: { aborted: boolean }): Promise<LogStore> {
  const store = new LogStore();
  const names = await loadLogNames(runDir);
  for (const tier of TIER_KEYS) {
    const lines = await loadRunLog(runDir, tier, names[tier] ?? "").catch(() => []);
    if (signal?.aborted) break;
    for (const l of lines) store.push(tier, l, "stdout");
  }
  return store;
}

export async function deleteRun(runDir: string): Promise<void> {
  await remove(runDir, { recursive: true });
}

/** Delete the oldest run folders beyond `keep`. Never touches `liveDir`. */
export async function pruneRuns(keep: number, liveDir: string): Promise<void> {
  const root = await runsDir();
  const names = await runFolders(root);
  for (const name of names.slice(Math.max(1, keep))) {
    const dir = await join(root, name);
    if (dir === liveDir) continue;
    await remove(dir, { recursive: true }).catch((e) => console.error("prune failed", dir, e));
  }
}

/** One saved run by its folder (for export); null when run.json is missing or unreadable. */
export async function loadRun(dir: string): Promise<RunRecord | null> {
  const name = dir.replace(/[\/]+$/, "").split(/[\/]/).pop() ?? "";
  return readRun(await runsDir(), name, dir);
}
