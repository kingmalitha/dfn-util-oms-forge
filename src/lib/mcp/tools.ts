/** MCP tools: read-only build feedback plus request_build (user approval in the app) and cancel_build. */
import { join } from "@tauri-apps/api/path";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { audit } from "../audit";
import { readModules } from "../pom";
import { selectedTiers, type TierResult, type TierSelection } from "../runner";
import { basename, getActiveProfile, tierRole, TIER_KEYS, type Settings, type TierKey } from "../settings";
import type { StartOptions } from "../useBuild";
import { bringToFront } from "./attention";
import { brief, failures, iso, listRuns, readLive, readRun, releaseRecords, runIds, testFailures, tiersLine } from "./runData";
import { allowActive, approvalPending, askApproval, logMcp } from "./store";

export type StartOutcome = { kind: "done"; runDir: string } | { kind: "busy" } | { kind: "blocked"; message: string } | { kind: "error"; message: string };

/** What the tools need from the running app (App.tsx supplies it through a ref, so it is always current). */
export interface ToolHost {
  settings(): Settings;
  busy(): boolean;
  status(): { running: boolean; runDir: string; tiers: Partial<Record<TierKey, TierResult>> };
  /** Runs the build like the Run button (pre-run check, log, history) and resolves when it ends. */
  startBuild(o: StartOptions): Promise<StartOutcome>;
  cancel(): Promise<void>;
}

export interface ToolOut {
  text: string;
  isError?: boolean;
  /** Short result for the request log on the MCP page (default "ok"). */
  log?: string;
}

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run(args: Record<string, any>, host: ToolHost): Promise<ToolOut>;
}

export const INSTRUCTIONS = `OMS Forge builds the OMS Core -> Country -> Custom Maven chain.
Flow: change code, call request_build (the user approves it in the app; it returns the result with failures when the build ends), then fix and repeat.
Without request_build, ask the user to run a build and call wait_for_run (pass sinceRunId from last_run).
Other tools: last_run, list_runs, run_failures, test_failures, release_history, workspace_info, get_build_status, cancel_build.`;

const MAX_OUTPUT = 14_000;
const MAX_WAIT_SEC = 1500;
const POLL_MS = 2000;
const ALL_TIERS = TIER_KEYS.map(tierRole).join(", ");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** JSON text, capped so a huge failure list cannot flood the context. */
function json(value: unknown): ToolOut {
  let out = JSON.stringify(value, null, 1);
  if (out.length > MAX_OUTPUT) out = out.slice(0, MAX_OUTPUT) + `\n... output truncated at ${MAX_OUTPUT} characters`;
  return { text: out };
}

const msg = (text: string, log?: string, isError?: boolean): ToolOut => ({ text, log: log ?? text.slice(0, 80), isError });

const NO_RUN = "No run found in OMS Forge. Ask the user to run a build, or use request_build.";

async function pick(runId?: string) {
  if (runId) return readRun(runId);
  const ids = await runIds();
  return ids.length ? readRun(ids[0]) : null;
}

/** Parse `afterTime`: epoch ms or an ISO date string. */
function parseTime(v: string): number | undefined {
  const n = /^\d+$/.test(v.trim()) ? Number(v) : Date.parse(v);
  return Number.isFinite(n) ? n : undefined;
}

/** True while a build that Claude requested runs (cancel_build only touches those). */
let claudeBuild = false;

/** Tier names (CORE/COUNTRY/CUSTOM) to a selection the runner supports: all, one tier, or a tail starting at a tier. */
function toSelection(keys: TierKey[]): TierSelection | null {
  const sorted = TIER_KEYS.filter((k) => keys.includes(k));
  if (sorted.length === 0) return null;
  if (sorted.length === TIER_KEYS.length) return { kind: "all" };
  if (sorted.length === 1) return { kind: "single", tier: sorted[0] };
  return sorted.length === TIER_KEYS.length - TIER_KEYS.indexOf(sorted[0]) ? { kind: "from", tier: sorted[0] } : null;
}

async function requestBuild(a: Record<string, any>, host: ToolHost): Promise<ToolOut> {
  const s = host.settings();
  const profile = getActiveProfile(s);
  const reason = typeof a.reason === "string" ? a.reason.trim().slice(0, 300) : "";
  if (!reason) return msg("reason is required: say why the build is needed.", "invalid: no reason", true);
  const want = typeof a.mode === "string" ? a.mode.trim().toLowerCase() : "";
  const mode = s.buildModes.find((m) => m.id.toLowerCase() === want || m.name.trim().toLowerCase() === want);
  if (!mode) return msg(`Unknown mode "${a.mode}". Modes: ${s.buildModes.map((m) => m.name || m.id).join(", ")}.`, "invalid mode", true);

  let keys: TierKey[] = [...TIER_KEYS];
  if (Array.isArray(a.tiers) && a.tiers.length > 0) {
    keys = [];
    for (const t of a.tiers) {
      const k = TIER_KEYS.find((x) => tierRole(x) === String(t).trim().toUpperCase());
      if (!k) return msg(`Unknown tier "${t}". Tiers: ${ALL_TIERS}.`, "invalid tier", true);
      keys.push(k);
    }
  }
  const selection = toSelection(keys);
  if (!selection) return msg(`tiers must be all tiers, one tier, or the last tiers in order (e.g. COUNTRY, CUSTOM). Tiers: ${ALL_TIERS}.`, "invalid tiers", true);
  const tiers = selectedTiers(selection);
  const noFolder = tiers.find((k) => !profile.tiers[k].path);
  if (noFolder) return msg(`No folder is set for ${tierRole(noFolder)} in workspace ${profile.name}.`, "no folder", true);

  let modules: StartOptions["modules"];
  const picked = Array.isArray(a.modules) ? a.modules.map((m: unknown) => String(m).trim()).filter(Boolean) : [];
  if (picked.length > 0) {
    if (selection.kind !== "single") return msg("modules needs exactly one tier in tiers.", "invalid modules", true);
    const known = readModules(await readTextFile(await join(profile.tiers[selection.tier].path, "pom.xml")).catch(() => ""));
    const bad = picked.filter((m: string) => !known.includes(m));
    if (bad.length > 0) return msg(`Unknown module(s) ${bad.join(", ")} in ${tierRole(selection.tier)}. Modules: ${known.join(", ")}.`, "invalid modules", true);
    modules = { [selection.tier]: picked };
  }

  if (host.busy()) return msg("busy: a build or release is already running in OMS Forge. Use wait_for_run or get_build_status.", "busy");
  if (approvalPending()) return msg("busy: another request is waiting for approval.", "busy");
  const modeName = mode.name || mode.id;
  const tierText = tiers.map(tierRole).join(", ");
  if (!s.mcp.autoApprove && !allowActive()) {
    void bringToFront(`Claude requests ${modeName} build of ${tierText}`);
    const d = await askApproval({ mode: modeName, tiers: tierText, modules: picked.join(", "), reason });
    audit({
      category: "mcp",
      action: d === "deny" ? "deny" : "approve",
      summary: `${d === "deny" ? "Denied" : d === "approve30" ? "Approved for 30 minutes" : "Approved"} a Claude request for a ${modeName} build of ${tierText}`,
      workspace: profile.name,
      result: d === "deny" ? "denied" : "ok",
    });
    if (d === "deny") return msg("denied by user", "denied");
  } else {
    audit({ category: "mcp", action: "approve", summary: `Auto-approved a Claude request for a ${modeName} build of ${tierText}`, workspace: profile.name, result: "ok", detail: s.mcp.autoApprove ? "auto-approve is on" : "allowed for 30 minutes" });
  }

  claudeBuild = true;
  let out: StartOutcome;
  try {
    out = await host.startBuild({ mode: mode.id, customArgs: "", selection, skipPackaging: false, modules: modules ?? Object.fromEntries(tiers.map((k) => [k, []])), alsoMake: true });
  } finally {
    claudeBuild = false;
  }
  if (out.kind === "busy") return msg("busy: a build or release started in OMS Forge before this request could run.", "busy");
  if (out.kind === "blocked") return msg(`not started: the pre-run version check found problems the user must resolve in OMS Forge: ${out.message}`, "blocked by version check");
  if (out.kind === "error") return msg(`not started: ${out.message}`, "error", true);
  const run = out.runDir ? await readRun(basename(out.runDir)) : null;
  if (!run) return msg("The build ended but its summary could not be read. Call last_run.", "ended, no summary", true);
  return { ...json({ ...brief(run), failures: failures(run), testFailures: testFailures(run) }), log: `${run.status} ${tiersLine(run)}` };
}

const READ_ONLY = { type: "object", properties: {}, additionalProperties: false };

export const TOOLS: Tool[] = [
  {
    name: "last_run",
    description: "Summary of the most recent run; optional workspace filter.",
    inputSchema: { type: "object", properties: { workspace: { type: "string", description: "Workspace name, e.g. SFC" } }, additionalProperties: false },
    async run(a) {
      const [s] = await listRuns(1, typeof a.workspace === "string" ? a.workspace : undefined);
      return s ? { ...json(brief(s)), log: `${s.runId} ${s.status}` } : msg(NO_RUN);
    },
  },
  {
    name: "list_runs",
    description: "Recent runs, newest first (limit, default 10).",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 50, default: 10 } }, additionalProperties: false },
    async run(a) {
      const runs = await listRuns(Math.min(50, Math.max(1, Number(a.limit) || 10)));
      if (runs.length === 0) return msg(NO_RUN);
      return json(runs.map((s) => ({ runId: s.runId, workspace: s.workspace, mode: s.mode, status: s.status, durationMs: s.durationMs, release: s.release, tiers: tiersLine(s) })));
    },
  },
  {
    name: "run_failures",
    description: "Failed tiers of a run: compile errors as file:line, failed goal, command, log path (default latest).",
    inputSchema: { type: "object", properties: { runId: { type: "string" } }, additionalProperties: false },
    async run(a) {
      const s = await pick(typeof a.runId === "string" ? a.runId : undefined);
      if (!s) return msg(a.runId ? `Run ${a.runId} not found.` : NO_RUN);
      const f = failures(s);
      return json({ runId: s.runId, status: s.status, failures: f.length ? f : "none" });
    },
  },
  {
    name: "test_failures",
    description: "Failing tests of a run: class, method, message, trimmed trace (default latest).",
    inputSchema: { type: "object", properties: { runId: { type: "string" } }, additionalProperties: false },
    async run(a) {
      const s = await pick(typeof a.runId === "string" ? a.runId : undefined);
      if (!s) return msg(a.runId ? `Run ${a.runId} not found.` : NO_RUN);
      const f = testFailures(s);
      return json({ runId: s.runId, status: s.status, testFailures: f.length ? f : "none" });
    },
  },
  {
    name: "wait_for_run",
    description: "Block until a run newer than sinceRunId/afterTime ends (or the live run ends); returns summary and failures.",
    inputSchema: {
      type: "object",
      properties: {
        sinceRunId: { type: "string" },
        afterTime: { type: "string", description: "ISO or epoch ms" },
        timeoutSec: { type: "integer", minimum: 1, maximum: MAX_WAIT_SEC, default: 600 },
      },
      additionalProperties: false,
    },
    async run(a) {
      const timeoutSec = Math.min(MAX_WAIT_SEC, Math.max(1, Number(a.timeoutSec) || 600));
      const callTime = Date.now();
      let since = typeof a.sinceRunId === "string" && a.sinceRunId ? a.sinceRunId : undefined;
      let after = typeof a.afterTime === "string" && a.afterTime ? parseTime(a.afterTime) : undefined;
      if (a.afterTime && after === undefined) return msg(`Could not parse afterTime "${a.afterTime}"; use ISO or epoch milliseconds.`, "invalid afterTime", true);
      if (!since && after === undefined) {
        // No baseline: the run in progress counts, else only runs started from now on.
        const live = await readLive();
        const cur = live && live.status === "running" ? await readRun(live.runId, live) : null;
        if (cur && cur.status === "running") since = (await runIds()).find((id) => id < cur.runId) ?? "0";
        else after = callTime;
      }
      const deadline = callTime + timeoutSec * 1000;
      let seen = null as Awaited<ReturnType<typeof readRun>>;
      for (;;) {
        const live = await readLive();
        for (const id of await runIds()) {
          if (since && id <= since) break;
          const s = await readRun(id, live);
          if (!s) continue;
          if (after !== undefined && s.startedAt <= after) break;
          seen = s;
          if (s.status !== "running") return { ...json({ ...brief(s), failures: failures(s), testFailures: testFailures(s) }), log: `${s.runId} ${s.status}` };
          break; // newest candidate is still running: keep waiting
        }
        if (Date.now() >= deadline) break;
        await sleep(POLL_MS);
      }
      return msg(
        seen
          ? `Timed out after ${timeoutSec}s: run ${seen.runId} is still running (${tiersLine(seen)}). Call wait_for_run again with sinceRunId=${since ?? "<previous runId>"}.`
          : `Timed out after ${timeoutSec}s: no new run finished. Use request_build, or ask the user to start one.`,
        "timeout",
      );
    },
  },
  {
    name: "release_history",
    description: "Recent release records: label, type, status, steps.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 20, default: 5 } }, additionalProperties: false },
    async run(a) {
      const recs = await releaseRecords(Math.min(20, Math.max(1, Number(a.limit) || 5)));
      if (recs.length === 0) return msg("No release records found.");
      return json(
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
          steps: (r.steps ?? []).map((st: any) => ({
            tier: String(st.tier).toUpperCase(),
            mode: st.modeName,
            status: st.status,
            durationMs: st.durationMs,
            reason: st.reason,
            tests: st.tests,
            accepted: st.accepted || undefined,
          })),
        })),
      );
    },
  },
  {
    name: "workspace_info",
    description: "Workspaces (tier folders, labels), active workspace and build modes. No secrets.",
    inputSchema: READ_ONLY,
    async run(_a, host) {
      const s = host.settings();
      return json({
        activeWorkspace: s.profiles.find((p) => p.id === s.activeProfileId)?.name,
        workspaces: s.profiles.map((p) => ({
          name: p.name,
          tiers: Object.fromEntries(TIER_KEYS.map((k) => [tierRole(k), { path: p.tiers[k].path, label: p.tiers[k].label.trim() || basename(p.tiers[k].path) }])),
        })),
        buildModes: s.buildModes.map((m) => ({ name: m.name, args: m.args })),
        offline: s.offline,
      });
    },
  },
  {
    name: "get_build_status",
    description: "Live status of the build running in OMS Forge, if any.",
    inputSchema: READ_ONLY,
    async run(_a, host) {
      const st = host.status();
      return json({
        running: st.running,
        requestedByClaude: st.running && claudeBuild,
        runId: st.runDir ? basename(st.runDir) : undefined,
        tiers: TIER_KEYS.filter((k) => st.tiers[k] && st.tiers[k]!.status !== "idle").map((k) => {
          const t = st.tiers[k]!;
          return { tier: tierRole(k), status: t.status, durationMs: t.durationMs, startedAt: iso(t.startedAt), reason: t.reason };
        }),
      });
    },
  },
  {
    name: "request_build",
    description: "Ask the user to approve a build in OMS Forge; runs it and returns summary, failures and failing tests.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", description: "A configured build mode, e.g. Fast, Unit, IT (see workspace_info)" },
        tiers: { type: "array", items: { type: "string" }, description: "CORE, COUNTRY, CUSTOM: all, one, or the last ones in order. Default all." },
        modules: { type: "array", items: { type: "string" }, description: "Modules of the single tier (-pl, with -am)" },
        reason: { type: "string", description: "Why the build is needed (shown to the user)" },
      },
      required: ["mode", "reason"],
      additionalProperties: false,
    },
    run: requestBuild,
  },
  {
    name: "cancel_build",
    description: "Stop the build that Claude requested (other builds can only be stopped in the app).",
    inputSchema: READ_ONLY,
    async run(_a, host) {
      if (!claudeBuild || !host.status().running) return msg("No build requested by Claude is running.", "none running");
      await host.cancel();
      return msg("Cancel sent; the pending request_build returns when the run has stopped.", "cancelled");
    },
  },
];

/** Run a tool by name; errors become an isError result and every call is logged. */
export async function callTool(name: string, args: Record<string, any>, host: ToolHost): Promise<ToolOut> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) {
    logMcp(name, "unknown tool");
    return msg(`Unknown tool "${name}".`, undefined, true);
  }
  try {
    const out = await tool.run(args ?? {}, host);
    logMcp(name, out.isError ? `error: ${out.log ?? ""}` : (out.log ?? "ok"));
    return out;
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    logMcp(name, `error: ${m}`);
    return msg(`${name} failed: ${m}`, undefined, true);
  }
}
