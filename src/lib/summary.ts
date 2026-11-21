/**
 * Structured, machine-readable result of a run: `<run>/summary.json` (written at start, on tier changes and at the end)
 * and `<appData>/live.json` (heartbeat while a run is active). The read-only MCP server (`mcp/`) reads these files.
 */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, readDir, readTextFile } from "@tauri-apps/plugin-fs";
import type { TierResult } from "./runner";
import { TIER_KEYS, tierRole, type TierKey } from "./settings";

export const SUMMARY_FILE = "summary.json";
export const LIVE_FILE = "live.json";
const SUMMARY_VERSION = 1;
const MAX_COMPILE_ERRORS = 15;
const MAX_OTHER_ERRORS = 5;
const MAX_FAILED_TESTS = 50;
const TRACE_LINES = 8;
const MESSAGE_CHARS = 500;

export interface SummaryError {
  file?: string;
  line?: number;
  message: string;
}

export interface SummaryTest {
  module: string;
  className: string;
  method: string;
  kind: "failure" | "error";
  source: "surefire" | "failsafe";
  message: string;
  trace: string;
}

export interface SummaryTier {
  tier: TierKey;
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
  /** Compile errors (file:line + message) first, then other [ERROR] lines; failed tiers only. */
  errors?: SummaryError[];
  tests?: { run: number; failures: number; errors: number; skipped: number };
  failedTests?: SummaryTest[];
}

export interface RunSummary {
  version: number;
  runId: string;
  dir: string;
  workspace: string;
  mode: string;
  selection: unknown;
  status: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  javaVersion?: string;
  release?: string;
  tiers: SummaryTier[];
}

// Maven compiler plugin: `[ERROR] /path/File.java:[12,34] message` (older: without brackets or with a drive letter).
const COMPILE = /^\[ERROR\]\s+(?:COMPILATION ERROR\s*:\s*)?(.+?\.java):\[?(\d+)(?:,\d+)?\]?\s+(.*)$/;
const CONTINUATION = /^\[ERROR\]\s{2,}(symbol|location|required|found|reason):\s*(.*)$/;
const NOISE = /^\[ERROR\]\s*(->|For more|Re-run|To see|Help|$|Failed to execute goal|COMPILATION ERROR|BUILD FAILURE|\/?-{5,})/;

/** Compile errors and other [ERROR] lines of a tier log, capped. Pure. */
export function extractErrors(errorLines: readonly string[]): SummaryError[] {
  const compile: SummaryError[] = [];
  const other: SummaryError[] = [];
  let last: SummaryError | undefined;
  for (const raw of errorLines) {
    const l = raw.replace(/\r$/, "");
    const m = COMPILE.exec(l);
    if (m) {
      last = { file: m[1], line: Number(m[2]), message: m[3].trim() };
      if (compile.length < MAX_COMPILE_ERRORS) compile.push(last);
      else last = undefined;
      continue;
    }
    const c = CONTINUATION.exec(l);
    if (c) {
      if (last) last.message += ` (${c[1]}: ${c[2].trim()})`;
      continue;
    }
    last = undefined;
    if (NOISE.test(l) || other.length >= MAX_OTHER_ERRORS) continue;
    other.push({ message: l.replace(/^\[ERROR\]\s*/, "").trim().slice(0, MESSAGE_CHARS) });
  }
  return [...compile, ...other];
}

function summaryTier(t: TierResult, label: string, errorLines: readonly string[]): SummaryTier {
  const failed = t.status === "failed";
  const d = t.digest;
  const errors = failed ? extractErrors(errorLines) : [];
  return {
    tier: t.tier,
    role: tierRole(t.tier),
    label,
    path: t.path,
    log: t.log,
    status: t.status,
    exitCode: t.exitCode,
    durationMs: t.durationMs,
    startedAt: t.startedAt,
    reason: t.reason,
    command: t.command,
    crashed: t.crashed || undefined,
    errors: errors.length > 0 ? errors : undefined,
    tests: d ? { run: d.tests, failures: d.failures, errors: d.errors, skipped: d.skipped } : undefined,
    failedTests:
      d && d.failed.length > 0
        ? d.failed.slice(0, MAX_FAILED_TESTS).map((f) => ({
            module: f.module,
            className: f.className,
            method: f.method,
            kind: f.kind,
            source: f.source,
            message: f.message.slice(0, MESSAGE_CHARS),
            trace: f.trace.split("\n").slice(0, TRACE_LINES).join("\n"),
          }))
        : undefined,
  };
}

export interface SummaryInput {
  runId: string;
  dir: string;
  workspace: string;
  mode: string;
  selection: unknown;
  release?: string;
  status: string;
  startedAt: number;
  endedAt?: number;
  javaVersion?: string;
  tiers: readonly TierResult[];
  labels: Partial<Record<TierKey, string>>;
  errorLines: ReadonlyMap<TierKey, readonly string[]>;
}

export function buildSummary(i: SummaryInput): RunSummary {
  const tiers = TIER_KEYS.map((k) => i.tiers.find((t) => t.tier === k))
    .filter((t): t is TierResult => !!t && t.status !== "idle")
    .map((t) => summaryTier(t, i.labels[t.tier] ?? t.tier, i.errorLines.get(t.tier) ?? []));
  return {
    version: SUMMARY_VERSION,
    runId: i.runId,
    dir: i.dir,
    workspace: i.workspace,
    mode: i.mode,
    selection: i.selection,
    status: i.status,
    startedAt: i.startedAt,
    endedAt: i.endedAt,
    durationMs: i.endedAt ? i.endedAt - i.startedAt : undefined,
    javaVersion: i.javaVersion,
    release: i.release,
    tiers,
  };
}

/** The newest run's summary, read from disk (null when there is none yet). */
export async function loadLatestSummary(): Promise<RunSummary | null> {
  const root = await join(await appDataDir(), "runs");
  if (!(await exists(root))) return null;
  const names = (await readDir(root))
    .filter((e) => e.isDirectory && /^\d{8}-\d{6}/.test(e.name))
    .map((e) => e.name)
    .sort()
    .reverse();
  for (const name of names) {
    try {
      const s = JSON.parse(await readTextFile(await join(root, name, SUMMARY_FILE))) as RunSummary;
      if (s && Array.isArray(s.tiers)) return s;
    } catch {
      // No summary in this folder (older run): try the next one.
    }
  }
  return null;
}

const fmt = (ms?: number): string => {
  if (ms === undefined) return "";
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};

/** Compact markdown digest of the failures of a run, to paste into a chat (manual fallback of the MCP server). */
export function failureMarkdown(s: RunSummary): string {
  const out = [`## OMS Forge run ${s.runId}: ${s.status.toUpperCase()}`, `Workspace ${s.workspace}, mode ${s.mode}${s.durationMs ? `, ${fmt(s.durationMs)}` : ""}`];
  const bad = s.tiers.filter((t) => t.status === "failed" || t.status === "cancelled" || (t.failedTests?.length ?? 0) > 0 || t.crashed);
  if (bad.length === 0) out.push("", "No failures.");
  for (const t of bad) {
    out.push("", `### ${t.role} (${t.label}): ${t.status}${t.exitCode != null ? `, exit ${t.exitCode}` : ""}`);
    if (t.path) out.push(`Folder: ${t.path}`);
    if (t.command) out.push(`Command: mvn ${t.command}`);
    if (t.reason) out.push(`Reason: ${t.reason}`);
    if (t.crashed) out.push("Forked VM crash detected.");
    for (const e of t.errors ?? []) out.push(`- ${e.file ? `${e.file}:${e.line} ` : ""}${e.message}`);
    if (t.tests) out.push(`Tests: ${t.tests.run} run, ${t.tests.failures} failures, ${t.tests.errors} errors, ${t.tests.skipped} skipped`);
    for (const f of t.failedTests ?? []) {
      out.push(`- ${f.className}#${f.method} [${f.module || "."}] ${f.kind}: ${f.message}`);
      if (f.trace) out.push("  ```", ...f.trace.split("\n").slice(0, 4).map((l) => `  ${l}`), "  ```");
    }
  }
  return out.join("\n");
}
