#!/usr/bin/env node
/** OMS Forge MCP server (phase 1, read-only): build and test feedback for Claude Code over stdio. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { dataDir, listRuns, readLive, readRun, readSettings, releaseRecords, runIds, type RunSummary, type SummaryTier } from "./data.js";

const INSTRUCTIONS = `OMS Forge builds the OMS Core -> Country -> Custom Maven chain; this server is read-only feedback from it.
Flow: make your code change, then ask the user to run the build (or tests) in OMS Forge. Then call wait_for_run, which blocks until that run
finishes and returns its summary with the failures (compile errors as file:line + message, failing tests with message and trace).
You cannot start builds from here. To keep the baseline exact, pass sinceRunId (the runId from last_run before the user starts the build).
Other tools: last_run, list_runs, run_failures, test_failures, release_history, workspace_info.`;

const MAX_OUTPUT = 14_000;
const MAX_TIMEOUT_SEC = 1800;
const POLL_MS = 2000;

const iso = (ms?: number): string | undefined => (ms ? new Date(ms).toISOString() : undefined);

/** JSON text, capped so a huge failure list cannot flood the context. */
function text(value: unknown): { content: { type: "text"; text: string }[] } {
  let out = JSON.stringify(value, null, 1);
  if (out.length > MAX_OUTPUT) out = out.slice(0, MAX_OUTPUT) + `\n... output truncated at ${MAX_OUTPUT} characters`;
  return { content: [{ type: "text", text: out }] };
}

const message = (s: string) => ({ content: [{ type: "text" as const, text: s }] });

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

function brief(s: RunSummary) {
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

function failures(s: RunSummary) {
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

function testFailures(s: RunSummary) {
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

async function pick(runId?: string): Promise<RunSummary | null> {
  if (runId) return readRun(runId);
  const ids = await runIds();
  return ids.length ? readRun(ids[0]) : null;
}

const NO_RUN = "No run found in OMS Forge's data folder (" + dataDir() + "). Ask the user to run a build in OMS Forge.";

/** Parse `afterTime`: epoch ms or an ISO date string. */
function parseTime(v: string): number | undefined {
  const n = /^\d+$/.test(v.trim()) ? Number(v) : Date.parse(v);
  return Number.isFinite(n) ? n : undefined;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    });
  });

const server = new McpServer({ name: "oms-forge", version: "0.1.0" }, { instructions: INSTRUCTIONS });
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

server.registerTool(
  "last_run",
  {
    description: "Summary of the most recent OMS Forge run (status per tier, durations, test counts). Optional workspace name filter.",
    inputSchema: { workspace: z.string().optional().describe("Workspace (profile) name, e.g. SFC") },
    annotations: READ_ONLY,
  },
  async ({ workspace }) => {
    const [s] = await listRuns(1, workspace);
    return s ? text(brief(s)) : message(NO_RUN);
  },
);

server.registerTool(
  "list_runs",
  {
    description: "Recent OMS Forge runs, newest first, one line of status per run.",
    inputSchema: { limit: z.number().int().min(1).max(50).default(10) },
    annotations: READ_ONLY,
  },
  async ({ limit }) => {
    const runs = await listRuns(limit);
    return runs.length
      ? text(
          runs.map((s) => ({
            runId: s.runId,
            workspace: s.workspace,
            mode: s.mode,
            status: s.status,
            durationMs: s.durationMs,
            release: s.release,
            tiers: s.tiers.map((t) => `${t.role}:${t.status}`).join(" "),
          })),
        )
      : message(NO_RUN);
  },
);

server.registerTool(
  "run_failures",
  {
    description: "Failed tiers of a run with the first errors: compile errors as file:line + message, the failed Maven goal, crash flag, command and log path. Defaults to the latest run.",
    inputSchema: { runId: z.string().optional() },
    annotations: READ_ONLY,
  },
  async ({ runId }) => {
    const s = await pick(runId);
    if (!s) return message(runId ? `Run ${runId} not found.` : NO_RUN);
    const f = failures(s);
    return text({ runId: s.runId, status: s.status, failures: f.length ? f : "none" });
  },
);

server.registerTool(
  "test_failures",
  {
    description: "Failing tests of a run: class, method, message and a trimmed stack trace, per tier. Defaults to the latest run.",
    inputSchema: { runId: z.string().optional() },
    annotations: READ_ONLY,
  },
  async ({ runId }) => {
    const s = await pick(runId);
    if (!s) return message(runId ? `Run ${runId} not found.` : NO_RUN);
    const f = testFailures(s);
    return text({ runId: s.runId, status: s.status, testFailures: f.length ? f : "none" });
  },
);

server.registerTool(
  "wait_for_run",
  {
    description:
      "Block until an OMS Forge run finishes, then return its summary plus failures. Use after asking the user to start a build in OMS Forge. " +
      "Give sinceRunId (runId of the last known run) to wait for a newer run, or afterTime (ISO or epoch ms) to wait for a run started after that time. " +
      "With neither: waits for the run in progress, or if none, for the next run started from now. Times out after timeoutSec (max 1800).",
    inputSchema: {
      sinceRunId: z.string().optional().describe("Wait for a run newer than this runId"),
      afterTime: z.string().optional().describe("Wait for a run started after this time (ISO or epoch ms)"),
      timeoutSec: z.number().int().min(1).max(MAX_TIMEOUT_SEC).default(600),
    },
    annotations: READ_ONLY,
  },
  async ({ sinceRunId, afterTime, timeoutSec }, extra) => {
    const callTime = Date.now();
    let since = sinceRunId;
    let after = afterTime ? parseTime(afterTime) : undefined;
    if (afterTime && after === undefined) return message(`Could not parse afterTime "${afterTime}"; use ISO or epoch milliseconds.`);
    if (!since && after === undefined) {
      // No baseline: the run in progress counts, else only runs started from now on.
      const live = await readLive();
      const cur = live && live.status === "running" ? await readRun(live.runId, live) : null;
      if (cur && cur.status === "running") since = (await runIds()).find((id) => id < cur.runId) ?? "0";
      else after = callTime;
    }
    const deadline = callTime + timeoutSec * 1000;
    let seen: RunSummary | null = null;
    while (!extra.signal.aborted) {
      const live = await readLive();
      for (const id of await runIds()) {
        if (since && id <= since) break;
        const s = await readRun(id, live);
        if (!s) continue;
        if (after !== undefined && s.startedAt <= after) break;
        seen = s;
        if (s.status !== "running") {
          return text({ ...brief(s), failures: failures(s), testFailures: testFailures(s) });
        }
        break; // newest candidate is still running: keep waiting
      }
      if (Date.now() >= deadline) break;
      await sleep(POLL_MS, extra.signal);
    }
    if (extra.signal.aborted) return message("wait_for_run was cancelled.");
    return message(
      seen
        ? `Timed out after ${timeoutSec}s: run ${seen.runId} is still running (${seen.tiers.map((t) => `${t.role}:${t.status}`).join(" ")}). Call wait_for_run again with sinceRunId=${since ?? "<previous runId>"} to keep waiting.`
        : `Timed out after ${timeoutSec}s: no new run finished. Ask the user to start the build in OMS Forge, then call wait_for_run again.`,
    );
  },
);

server.registerTool(
  "release_history",
  {
    description: "Recent release records from OMS Forge: label, type (MAIN/HOTFIX), status, steps with status and test counts.",
    inputSchema: { limit: z.number().int().min(1).max(20).default(5) },
    annotations: READ_ONLY,
  },
  async ({ limit }) => {
    const recs = await releaseRecords(limit);
    if (recs.length === 0) return message("No release records found.");
    return text(
      recs.map((r) => ({
        label: r.label,
        version: r.version,
        type: r.type,
        status: r.status,
        workspace: r.profile,
        started: iso(r.startedAt),
        ended: iso(r.endedAt),
        branches: Object.fromEntries(Object.entries(r.tiers ?? {}).map(([k, v]: [string, any]) => [k.toUpperCase(), v?.branch])),
        deliveredTo: r.deliveredTo,
        steps: (r.steps ?? []).map((s: any) => ({
          tier: String(s.tier).toUpperCase(),
          mode: s.modeName,
          status: s.status,
          durationMs: s.durationMs,
          reason: s.reason,
          tests: s.tests,
          accepted: s.accepted || undefined,
        })),
      })),
    );
  },
);

server.registerTool(
  "workspace_info",
  {
    description: "Workspaces configured in OMS Forge: names, tier folders and labels, active workspace, build modes. No secrets.",
    inputSchema: {},
    annotations: READ_ONLY,
  },
  async () => {
    const s = await readSettings();
    if (!s) return message(`OMS Forge settings not found in ${dataDir()}.`);
    const base = (p: string) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
    return text({
      dataDir: dataDir(),
      activeWorkspace: (s.profiles ?? []).find((p: any) => p.id === s.activeProfileId)?.name,
      workspaces: (s.profiles ?? []).map((p: any) => ({
        name: p.name,
        tiers: Object.fromEntries(
          ["core", "country", "custom"].map((k) => [k.toUpperCase(), { path: p.tiers?.[k]?.path, label: p.tiers?.[k]?.label?.trim() || base(p.tiers?.[k]?.path) }]),
        ),
      })),
      buildModes: (s.buildModes ?? []).map((m: any) => ({ name: m.name, args: m.args })),
      offline: s.offline,
    });
  },
);

await server.connect(new StdioServerTransport());
