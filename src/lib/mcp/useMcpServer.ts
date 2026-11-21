import { useEffect, type MutableRefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { audit } from "../audit";
import { handleRpc } from "./protocol";
import { setMcpStatus } from "./store";
import type { ToolHost } from "./tools";
import { ensureToken } from "./token";

interface McpRequest {
  id: number;
  body: unknown;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Keeps the Rust HTTP bridge (src-tauri/src/mcp.rs) in step with settings: starts it when enabled, answers each
 * `mcp-request` event through `handleRpc`, and stops it when disabled or on unmount.
 */
export function useMcpServer(enabled: boolean, port: number, host: MutableRefObject<ToolHost | null>): void {
  useEffect(() => {
    if (!enabled) {
      setMcpStatus("off");
      void invoke("mcp_stop").catch(() => {});
      return;
    }
    let cancelled = false;
    let started = false;
    let unlisten: (() => void) | undefined;
    setMcpStatus("starting");
    (async () => {
      unlisten = await listen<McpRequest>("mcp-request", async (e) => {
        const { id, body } = e.payload;
        let reply: string;
        try {
          const h = host.current;
          reply = h
            ? await handleRpc(body, h)
            : JSON.stringify({ jsonrpc: "2.0", id: (body as { id?: unknown })?.id ?? null, error: { code: -32000, message: "OMS Forge UI not ready" } });
        } catch (err) {
          reply = JSON.stringify({ jsonrpc: "2.0", id: (body as { id?: unknown })?.id ?? null, error: { code: -32603, message: msg(err) } });
        }
        await invoke("mcp_reply", { id, body: reply }).catch((err) => console.error("mcp reply failed", err));
      });
      if (cancelled) return unlisten();
      await ensureToken();
      if (cancelled) return;
      await invoke("mcp_start", { port });
      started = true;
      audit({ category: "mcp", action: "start", summary: `MCP server started on port ${port}`, target: `127.0.0.1:${port}`, result: "ok" });
      if (!cancelled) setMcpStatus("listening");
    })().catch((e) => {
      audit({ category: "mcp", action: "start", summary: "MCP server could not start", target: `127.0.0.1:${port}`, result: "failed", detail: msg(e) });
      if (!cancelled) setMcpStatus("error", msg(e));
    });
    return () => {
      cancelled = true;
      unlisten?.();
      void invoke("mcp_stop").catch(() => {});
      if (started) audit({ category: "mcp", action: "stop", summary: "MCP server stopped", result: "ok" });
    };
  }, [enabled, port, host]);
}
