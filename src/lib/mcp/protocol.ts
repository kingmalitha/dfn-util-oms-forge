/** Minimal MCP (Streamable HTTP, JSON responses only): initialize, ping, tools/list, tools/call. Returns the JSON-RPC response text. */
import { callTool, INSTRUCTIONS, TOOLS, type ToolHost } from "./tools";

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const ok = (id: unknown, result: unknown): string => JSON.stringify({ jsonrpc: "2.0", id, result });
const fail = (id: unknown, code: number, message: string): string => JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } });

export async function handleRpc(req: any, host: ToolHost): Promise<string> {
  const id = req?.id ?? null;
  switch (req?.method) {
    case "initialize": {
      const asked = req.params?.protocolVersion;
      return ok(id, {
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "oms-forge", version: "0.2.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const name = req.params?.name;
      if (typeof name !== "string") return fail(id, -32602, "Missing tool name");
      const out = await callTool(name, req.params?.arguments ?? {}, host);
      return ok(id, { content: [{ type: "text", text: out.text }], ...(out.isError ? { isError: true } : {}) });
    }
    default:
      return fail(id, -32601, `Method not found: ${String(req?.method)}`);
  }
}
