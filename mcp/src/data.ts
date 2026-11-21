/** Read-only access to the files OMS Forge writes in its app data folder. Nothing here writes. */
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const APP_ID = "com.msb.omsforge.app";
const RUN_DIR = /^\d{8}-\d{6}/;
/** A "running" summary without a fresh heartbeat (live.json updatedAt) is treated as interrupted. */
const STALE_MS = 60_000;

export function dataDir(): string {
  const env = process.env.OMS_FORGE_DATA?.trim();
  if (env) return env;
  return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), APP_ID);
}

export interface SummaryError {
  file?: string;
  line?: number;
  message: string;
}

export interface SummaryTest {
  module: string;
  className: string;
  method: string;
  kind: string;
  source?: string;
  message: string;
  trace: string;
}

export interface SummaryTier {
  tier: string;
  role: string;
  label: string;
  path?: string;
  /** Log file name in the run folder (absent on older runs: `<tier>.log`). */
  log?: string;
  status: string;
  exitCode?: number | null;
  durationMs?: number;
  startedAt?: number;
  reason?: string;
  command?: string;
  crashed?: boolean;
  errors?: SummaryError[];
  tests?: { run: number; failures: number; errors: number; skipped: number };
  failedTests?: SummaryTest[];
}

export interface RunSummary {
  runId: string;
  dir: string;
  workspace: string;
  mode: string;
  selection?: unknown;
  status: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  javaVersion?: string;
  release?: string;
  tiers: SummaryTier[];
}

async function readJson<T = any>(file: string): Promise<T | null> {
  try {
    return JSON.parse((await readFile(file, "utf8")).replace(/^﻿/, "")) as T;
  } catch {
    return null;
  }
}

/** Run folder names, newest first (names are timestamps). */
export async function runIds(): Promise<string[]> {
  try {
    const entries = await readdir(join(dataDir(), "runs"), { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && RUN_DIR.test(e.name))
      .map((e) => e.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

interface Live {
  runId: string;
  status: string;
  startedAt: number;
  updatedAt: number;
}

export async function readLive(): Promise<Live | null> {
  const l = await readJson<Live>(join(dataDir(), "live.json"));
  return l && typeof l.runId === "string" ? l : null;
}

const ROLE = (k: string): string => k.toUpperCase();

/** Summary from an older run folder that only has run.json (no errors or traces). */
function fromRunJson(id: string, dir: string, j: any): RunSummary | null {
  if (!j || typeof j.startedAt !== "number") return null;
  const tiers: SummaryTier[] = (Array.isArray(j.tiers) ? j.tiers : []).filter((t: any) => t.status !== "idle").map((t: any) => ({
    tier: t.tier,
    role: ROLE(String(t.tier)),
    label: String(t.tier),
    path: t.path,
    log: t.log,
    status: t.status,
    exitCode: t.exitCode,
    durationMs: t.durationMs,
    startedAt: t.startedAt,
    reason: t.reason,
    command: t.command,
    crashed: t.crashed || undefined,
    tests: t.digest ? { run: t.digest.tests, failures: t.digest.failures, errors: t.digest.errors, skipped: t.digest.skipped } : undefined,
    failedTests: (t.digest?.failed ?? []).map((f: any) => {
      const i = String(f.id).lastIndexOf("#");
      return { module: f.module ?? "", className: i >= 0 ? f.id.slice(0, i) : f.id, method: i >= 0 ? f.id.slice(i + 1) : "", kind: f.kind ?? "failure", source: f.source, message: "", trace: "" };
    }),
  }));
  return {
    runId: id,
    dir,
    workspace: String(j.profile ?? ""),
    mode: String(j.mode ?? ""),
    selection: j.selection,
    status: String(j.status ?? "interrupted"),
    startedAt: j.startedAt,
    endedAt: j.endedAt,
    durationMs: typeof j.endedAt === "number" ? j.endedAt - j.startedAt : undefined,
    javaVersion: j.javaVersion,
    release: j.release,
    tiers,
  };
}

/** One run's summary with a liveness-corrected status ("running" only while the app's heartbeat is fresh). */
export async function readRun(id: string, live?: Live | null): Promise<RunSummary | null> {
  const dir = join(dataDir(), "runs", id);
  let s = await readJson<RunSummary>(join(dir, "summary.json"));
  if (!s || !Array.isArray(s.tiers)) s = fromRunJson(id, dir, await readJson(join(dir, "run.json")));
  if (!s) return null;
  s.runId = id;
  s.dir = dir;
  if (s.status === "running") {
    const l = live === undefined ? await readLive() : live;
    const fresh = !!l && l.runId === id && l.status === "running" && Date.now() - l.updatedAt < STALE_MS;
    if (!fresh) s.status = "interrupted";
  }
  return s;
}

/** Latest `limit` runs, newest first. `workspace` filters by profile name (case-insensitive). */
export async function listRuns(limit: number, workspace?: string): Promise<RunSummary[]> {
  const live = await readLive();
  const out: RunSummary[] = [];
  for (const id of await runIds()) {
    if (out.length >= limit) break;
    const s = await readRun(id, live);
    if (!s) continue;
    if (workspace && s.workspace.toLowerCase() !== workspace.toLowerCase()) continue;
    out.push(s);
  }
  return out;
}

export async function releaseRecords(limit: number): Promise<any[]> {
  const root = join(dataDir(), "releases");
  let names: string[] = [];
  try {
    names = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
  const recs: any[] = [];
  for (const n of names) {
    const r = await readJson(join(root, n, "release.json"));
    if (r && typeof r.startedAt === "number") recs.push(r);
  }
  return recs.sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
}

/** Workspaces and build modes from the app's settings store. No secrets are read or returned. */
export async function readSettings(): Promise<any | null> {
  const store = await readJson(join(dataDir(), "settings.json"));
  return store?.settings ?? null;
}
