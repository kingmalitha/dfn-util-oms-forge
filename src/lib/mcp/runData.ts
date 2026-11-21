/** Read side of the MCP tools: run summaries and release records from the app data folder, and the compact views returned to Claude. Never writes. */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, readDir, readTextFile } from "@tauri-apps/plugin-fs";
import type { RunSummary, SummaryTier } from "../summary";

const RUN_DIR = /^\d{8}-\d{6}/;
/** A "running" summary without a fresh heartbeat (live.json updatedAt) is treated as interrupted. */
const STALE_MS = 60_000;

async function readJson<T = any>(file: string): Promise<T | null> {
  try {
    return JSON.parse((await readTextFile(file)).replace(/^﻿/, "")) as T;
  } catch {
    return null;
  }
}

/** Run folder names, newest first (names are timestamps). */
export async function runIds(): Promise<string[]> {
  try {
    const root = await join(await appDataDir(), "runs");
    if (!(await exists(root))) return [];
    return (await readDir(root))
      .filter((e) => e.isDirectory && RUN_DIR.test(e.name))
      .map((e) => e.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

export interface Live {
  runId: string;
  status: string;
  startedAt: number;
  updatedAt: number;
}

export async function readLive(): Promise<Live | null> {
  const l = await readJson<Live>(await join(await appDataDir(), "live.json"));
  return l && typeof l.runId === "string" ? l : null;
}

/** Summary from an older run folder that only has run.json (no errors or traces). */
function fromRunJson(id: string, dir: string, j: any): RunSummary | null {
  if (!j || typeof j.startedAt !== "number") return null;
  const tiers = (Array.isArray(j.tiers) ? j.tiers : []).filter((t: any) => t.status !== "idle").map((t: any) => ({
    tier: t.tier,
    role: String(t.tier).toUpperCase(),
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
    version: 0,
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

/** One run's summary with a liveness-corrected status ("running" only while the heartbeat is fresh). */
export async function readRun(id: string, live?: Live | null): Promise<RunSummary | null> {
  const dir = await join(await appDataDir(), "runs", id);
  let s = await readJson<RunSummary>(await join(dir, "summary.json"));
  if (!s || !Array.isArray(s.tiers)) s = fromRunJson(id, dir, await readJson(await join(dir, "run.json")));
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
  try {
    const root = await join(await appDataDir(), "releases");
    if (!(await exists(root))) return [];
    const recs: any[] = [];
    for (const e of await readDir(root)) {
      if (!e.isDirectory) continue;
      const r = await readJson(await join(root, e.name, "release.json"));
      if (r && typeof r.startedAt === "number") recs.push(r);
    }
    return recs.sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
  } catch {
    return [];
  }
}

const iso = (ms?: number): string | undefined => (ms ? new Date(ms).toISOString() : undefined);

function tierBrief(t: SummaryTier) {
  return {
    tier: t.role,
    label: t.label,
    status: t.status,
    exitCode: t.exitCode ?? undefined,
    durationMs: t.durationMs,
    reason: t.reason,
    crashed: t.crashed || undefined,
    tests: t.tests,
    errorCount: t.errors?.length || undefined,
    failedTestCount: t.failedTests?.length || undefined,
  };
}

export function brief(s: RunSummary) {
  return {
    runId: s.runId,
    workspace: s.workspace,
    mode: s.mode,
    status: s.status,
    started: iso(s.startedAt),
    ended: iso(s.endedAt),
    durationMs: s.durationMs,
    release: s.release,
    folder: s.dir,
    tiers: s.tiers.map(tierBrief),
  };
}

const isBad = (t: SummaryTier) => t.status === "failed" || t.status === "cancelled" || t.crashed;

export function failures(s: RunSummary) {
  return s.tiers
    .filter((t) => isBad(t) || (t.errors?.length ?? 0) > 0)
    .map((t) => ({
      tier: t.role,
      label: t.label,
      status: t.status,
      exitCode: t.exitCode ?? undefined,
      folder: t.path,
      command: t.command ? `mvn ${t.command}` : undefined,
      reason: t.reason,
      crashed: t.crashed || undefined,
      errors: t.errors,
      log: `${s.dir}\\${t.log ?? `${t.tier}.log`}`,
    }));
}

export function testFailures(s: RunSummary) {
  return s.tiers
    .filter((t) => (t.failedTests?.length ?? 0) > 0)
    .map((t) => ({
      tier: t.role,
      tests: t.tests,
      failed: t.failedTests!.slice(0, 30).map((f) => ({
        module: f.module || undefined,
        class: f.className,
        method: f.method,
        kind: f.kind,
        source: f.source,
        message: f.message,
        trace: f.trace,
      })),
      moreFailed: t.failedTests!.length > 30 ? t.failedTests!.length - 30 : undefined,
    }));
}

export const tiersLine = (s: RunSummary): string => s.tiers.map((t) => `${t.role}:${t.status}`).join(" ");
export { iso };
