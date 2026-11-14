/** In-memory MCP state shared by the bridge, the tools and the UI: server status, the last requests, and the pending approval. */
import { useSyncExternalStore } from "react";

export type McpState = "off" | "starting" | "listening" | "error";

export interface McpLogEntry {
  id: number;
  at: number;
  tool: string;
  result: string;
}

export interface McpApproval {
  /** e.g. "Unit". */
  mode: string;
  /** e.g. "CORE, COUNTRY, CUSTOM". */
  tiers: string;
  /** Modules (single-tier requests), empty when the whole tier. */
  modules: string;
  reason: string;
}

export type ApprovalDecision = "approve" | "approve30" | "deny";

interface Snapshot {
  state: McpState;
  message: string;
  log: McpLogEntry[];
  approval: McpApproval | null;
}

const MAX_LOG = 50;
const ALLOW_MS = 30 * 60 * 1000;

let snap: Snapshot = { state: "off", message: "", log: [], approval: null };
let resolver: ((d: ApprovalDecision) => void) | null = null;
let allowUntil = 0;
let seq = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<Snapshot>): void {
  snap = { ...snap, ...patch };
  listeners.forEach((l) => l());
}

/** The current server state without subscribing (for the integration status). */
export const getMcpStatus = (): { state: McpState; message: string } => ({ state: snap.state, message: snap.message });

export function useMcpState(): Snapshot {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => snap,
  );
}

export const setMcpStatus = (state: McpState, message = ""): void => set({ state, message });

/** Add a request to the log (newest first, last 50, in memory only). */
export function logMcp(tool: string, result: string): void {
  set({ log: [{ id: ++seq, at: Date.now(), tool, result: result.slice(0, 200) }, ...snap.log].slice(0, MAX_LOG) });
}

/** Whether "allow for 30 min" is still in effect. */
export const allowActive = (): boolean => Date.now() < allowUntil;

export const approvalPending = (): boolean => resolver !== null;

/** Show the approval dialog and wait for the user's decision. Only one can be pending. */
export function askApproval(a: McpApproval): Promise<ApprovalDecision> {
  return new Promise((resolve) => {
    resolver = resolve;
    set({ approval: a });
  });
}

export function decideApproval(d: ApprovalDecision): void {
  if (d === "approve30") allowUntil = Date.now() + ALLOW_MS;
  const r = resolver;
  resolver = null;
  set({ approval: null });
  r?.(d);
}
