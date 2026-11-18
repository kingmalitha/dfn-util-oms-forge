/**
 * What the Trace page remembers: per workspace and tier, whether the tier is on and which branches are picked.
 * A small JSON file in the app data folder (trace.json), not part of settings.json.
 */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { TIER_KEYS, type TierKey } from "./settings";
import { DEFAULT_TRACE_OPTS, type TraceOpts } from "./trace";

export interface TierSelection {
  enabled: boolean;
  /** Short branch names. */
  branches: string[];
  /** The user picked (or cleared) branches themselves: an empty list then means all branches, not "use the defaults". */
  custom?: boolean;
}

export type TraceSelections = Partial<Record<TierKey, TierSelection>>;

/** Reserved key of the global options in trace.json (workspace ids are uuids or slugs, never this). */
const OPTIONS_KEY = "__options";

type File = Record<string, TraceSelections>;

async function filePath(): Promise<string> {
  return join(await appDataDir(), "trace.json");
}

async function readAll(): Promise<File> {
  try {
    const p = await filePath();
    if (!(await exists(p))) return {};
    const raw: unknown = JSON.parse(await readTextFile(p));
    return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as File) : {};
  } catch {
    return {};
  }
}

/** The stored selections of one workspace (only well-formed tiers). */
export async function loadSelections(profileId: string): Promise<TraceSelections> {
  const mine = (await readAll())[profileId];
  const out: TraceSelections = {};
  for (const k of TIER_KEYS) {
    const t = mine?.[k];
    if (t && typeof t.enabled === "boolean" && Array.isArray(t.branches)) out[k] = { enabled: t.enabled, branches: t.branches.filter((b): b is string => typeof b === "string"), custom: t.custom === true };
  }
  return out;
}

export async function saveSelections(profileId: string, sel: TraceSelections): Promise<void> {
  try {
    const all = await readAll();
    all[profileId] = sel;
    const dir = await appDataDir();
    await mkdir(dir, { recursive: true }).catch(() => undefined);
    await writeTextFile(await filePath(), JSON.stringify(all, null, 2));
  } catch {
    // Memory is a convenience: a failed write must not break a trace.
  }
}

export interface CompareSelection {
  /** Ref labels (for example "development" or "origin/development"). */
  a?: string;
  b?: string;
  enabled: boolean;
}

export type CompareSelections = Partial<Record<TierKey, CompareSelection>>;

/** Compare picks live under their own key per workspace, so saving the Trace selections never overwrites them. */
const compareKey = (profileId: string) => `__compare:${profileId}`;

/** The stored Compare picks of one workspace (only well-formed tiers; older files have none). */
export async function loadCompareSelections(profileId: string): Promise<CompareSelections> {
  const mine = (await readAll())[compareKey(profileId)] as unknown as Partial<Record<TierKey, Partial<CompareSelection>>> | undefined;
  const out: CompareSelections = {};
  for (const k of TIER_KEYS) {
    const t = mine?.[k];
    if (t && typeof t === "object") out[k] = { enabled: t.enabled !== false, a: typeof t.a === "string" ? t.a : undefined, b: typeof t.b === "string" ? t.b : undefined };
  }
  return out;
}

export async function saveCompareSelections(profileId: string, sel: CompareSelections): Promise<void> {
  try {
    const all = (await readAll()) as Record<string, unknown>;
    all[compareKey(profileId)] = sel;
    await mkdir(await appDataDir(), { recursive: true }).catch(() => undefined);
    await writeTextFile(await filePath(), JSON.stringify(all, null, 2));
  } catch {
    // Memory is a convenience.
  }
}

/** The global Trace options; missing or malformed fields take the defaults. */
export async function loadOptions(): Promise<TraceOpts> {
  const raw = (await readAll())[OPTIONS_KEY] as unknown as Partial<TraceOpts> | undefined;
  const d = DEFAULT_TRACE_OPTS;
  const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);
  const lim = typeof raw?.cherryAllLimit === "number" && Number.isFinite(raw.cherryAllLimit) ? Math.min(100, Math.max(5, Math.round(raw.cherryAllLimit))) : d.cherryAllLimit;
  const cmp = typeof raw?.compareLimit === "number" && Number.isFinite(raw.compareLimit) ? Math.min(500, Math.max(10, Math.round(raw.compareLimit))) : d.compareLimit;
  const look = typeof raw?.compareLookbackDays === "number" && Number.isFinite(raw.compareLookbackDays) ? Math.min(3650, Math.max(30, Math.round(raw.compareLookbackDays))) : d.compareLookbackDays;
  return { cherrySelected: bool(raw?.cherrySelected, d.cherrySelected), cherryAll: bool(raw?.cherryAll, d.cherryAll), cherryAllLimit: lim, mention: bool(raw?.mention, d.mention), compareLimit: cmp, compareLookbackDays: look,
    skipOlder: bool(raw?.skipOlder, d.skipOlder),
    excludePrefixes: Array.isArray(raw?.excludePrefixes) ? raw.excludePrefixes.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [...d.excludePrefixes],
  };
}

export async function saveOptions(opts: TraceOpts): Promise<void> {
  try {
    const all = (await readAll()) as Record<string, unknown>;
    all[OPTIONS_KEY] = opts;
    await mkdir(await appDataDir(), { recursive: true }).catch(() => undefined);
    await writeTextFile(await filePath(), JSON.stringify(all, null, 2));
  } catch {
    // Memory is a convenience.
  }
}
