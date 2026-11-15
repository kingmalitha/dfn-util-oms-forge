import { useCallback, useEffect, useState } from "react";
import { resourceDir } from "@tauri-apps/api/path";
import { Check, ClipboardCopy, KeyRound } from "lucide-react";
import { CopyButton } from "@/components/PathText";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { DetailProps } from "@/lib/integrations";
import { TOOLS } from "@/lib/mcp/tools";
import { useMcpState } from "@/lib/mcp/store";
import { ensureToken, regenerateToken } from "@/lib/mcp/token";
import type { Settings } from "@/lib/settings";
import { failureMarkdown, loadLatestSummary, type RunSummary } from "@/lib/summary";
import { useCopied } from "@/lib/useCopied";
import { cn } from "@/lib/utils";
import { PanelHeader } from "@/components/PanelHeader";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Hint } from "@/components/Hint";

/** Folder of the repo when running from `pnpm tauri dev` (resource dir is <repo>\src-tauri\target\...), else "". */
function derivedServerPath(resDir: string): string {
  const i = resDir.toLowerCase().indexOf("\\src-tauri\\");
  return i > 0 ? `${resDir.slice(0, i)}\\mcp\\dist\\index.js` : "";
}

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour12: false });

/** MCP detail: the HTTP server inside the app (port, status; on/off is the integration switch), the registration command, auto-approve and the request log. */
export function McpDetail({ settings, onSave }: DetailProps) {
  const mcp = settings.mcp;
  const { state, message, log } = useMcpState();
  const [token, setToken] = useState("");
  const [portDraft, setPortDraft] = useState(String(mcp.port));
  const [derived, setDerived] = useState("");
  const [latest, setLatest] = useState<RunSummary | null>(null);
  const [copied, flashCopied] = useCopied();
  const [error, setError] = useState("");

  useEffect(() => {
    ensureToken().then(setToken, (e) => setError(e instanceof Error ? e.message : String(e)));
    resourceDir().then((d) => setDerived(derivedServerPath(d)), () => {});
    loadLatestSummary().then(setLatest, () => setLatest(null));
  }, []);
  useEffect(() => setPortDraft(String(mcp.port)), [mcp.port]);

  const save = useCallback((patch: Partial<Settings["mcp"]>) => onSave({ mcp: { ...mcp, ...patch } }), [onSave, mcp]);

  const commitPort = () => {
    const n = Number(portDraft);
    if (Number.isInteger(n) && n >= 1024 && n <= 65535) {
      if (n !== mcp.port) void save({ port: n });
    } else setPortDraft(String(mcp.port));
  };

  const url = `http://127.0.0.1:${mcp.port}/mcp`;
  const command = (t: string) => `claude mcp add --transport http oms-forge ${url} --header "Authorization: Bearer ${t}"`;
  const serverPath = mcp.serverPath.trim() || derived;
  const stdioCommand = `claude mcp add oms-forge -s user -- node "${serverPath || "<path to mcp\\dist\\index.js>"}"`;

  const copyFailure = async () => {
    setError("");
    try {
      const s = await loadLatestSummary();
      if (!s) return;
      await navigator.clipboard.writeText(failureMarkdown(s));
      flashCopied();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="MCP server" className="bg-card flex min-w-0 flex-col border">
        <PanelHeader title="MCP server" />
        <div className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="flex items-center gap-2 text-sm">
              <span className="field-label">Port</span>
              <Input variant="box"
                value={portDraft}
                inputMode="numeric"
                className="w-24 font-mono text-xs"
                aria-label="MCP port"
                onChange={(e) => setPortDraft(e.target.value)}
                onBlur={commitPort}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={mcp.autoApprove} onCheckedChange={(v) => void save({ autoApprove: v })} />
              <span className="field-label">Auto-approve requests</span>
            </label>
            <div className="flex items-center gap-2 text-xs">
              <span className="field-label">Status</span>
              <span className={cn("font-mono", state === "listening" ? "text-success" : state === "error" ? "text-danger" : "text-muted-foreground")}>
                {state === "listening" ? `Listening on ${url}` : state === "error" ? `Error: ${message}` : state === "starting" ? "Starting" : "Off"}
              </span>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="field-label">Register with Claude Code</span>
            <div className="flex items-start gap-2">
              <pre className="bg-log min-w-0 flex-1 overflow-x-auto border border-hairline p-3 font-mono text-xs">{command(token ? "••••••••" : "<token>")}</pre>
              <CopyButton text={token ? command(token) : ""} label="Copy command" />
            </div>
            <div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void regenerateToken().then(setToken, (e) => setError(e instanceof Error ? e.message : String(e)))}
              >
                <KeyRound /> Regenerate token
              </Button>
            </div>
          </div>
          {error && <span className="text-danger text-xs">{error}</span>}
        </div>
      </section>

      <section aria-label="Requests" className="bg-card flex min-w-0 flex-col border">
        <PanelHeader title="Recent requests" />
        <div className="flex flex-col gap-3 p-5">
          {log.length === 0 && (
            <Empty compact>
              <EmptyDescription>No MCP requests yet. They appear here once an agent connects.</EmptyDescription>
            </Empty>
          )}
          {log.length > 0 && (
            <ul className="flex flex-col gap-1">
              {log.map((e) => (
                <li key={e.id} className="grid grid-cols-[5rem_11rem_1fr] gap-3 font-mono text-xs">
                  <span className="text-muted-foreground">{time(e.at)}</span>
                  <span>{e.tool}</span>
                  <Hint label={e.result}>
                    <span className={cn("min-w-0 truncate", e.result.startsWith("error") || e.result === "denied" ? "text-danger" : "text-muted-foreground")}>
                      {e.result}
                    </span>
                  </Hint>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-label="Tools" className="bg-card flex min-w-0 flex-col border">
        <PanelHeader title="Tools" />
        <div className="flex flex-col gap-3 p-5">
          <div className="flex flex-col divide-y divide-hairline border">
            {TOOLS.map((t) => (
              <div key={t.name} className="flex items-baseline gap-4 px-3 py-2">
                <span className="w-40 shrink-0 font-mono text-xs">{t.name}</span>
                <span className="text-muted-foreground text-xs">{t.description}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-label="Fallback" className="bg-card flex min-w-0 flex-col border">
        <PanelHeader title="Stdio fallback" />
        <div className="flex flex-col gap-3 p-5">
          <div className="flex items-center gap-2">
            <Hint label={stdioCommand}>
              <span className="text-muted-foreground min-w-0 flex-1 truncate font-mono text-xs">
                {stdioCommand}
              </span>
            </Hint>
            <CopyButton text={stdioCommand} label="Copy stdio command" />
          </div>
          <div>
            <Button size="sm" variant="outline" disabled={!latest} onClick={() => void copyFailure()}>
              {copied ? <Check className="text-success" /> : <ClipboardCopy />} Copy last failure for Claude
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
