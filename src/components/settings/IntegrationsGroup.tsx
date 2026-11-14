import { useEffect, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getIssues, testConnection } from "@/lib/jira";
import { JIRA_TOKEN, deleteSecret, hasSecret, setSecret } from "@/lib/secrets";
import { isIntegrationEnabled, type JiraConfig } from "@/lib/settings";
import { Field, SectionHead, type SettingsCtx } from "./shared";

type Status = { ok: boolean; text: string } | undefined;

function StatusLine({ s }: { s: Status }) {
  if (!s) return null;
  const Icon = s.ok ? CheckCircle2 : XCircle;
  return (
    <div className={`${s.ok ? "text-success" : "text-danger"} flex items-start gap-1.5 text-xs`}>
      <Icon className="mt-0.5 size-3.5 shrink-0" /> <span className="min-w-0 break-words">{s.text}</span>
    </div>
  );
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The token is write-only here: it is typed, sent to the credential store and dropped; it is never read back. */
function TokenField() {
  const [has, setHas] = useState<boolean | undefined>();
  const [replacing, setReplacing] = useState(false);
  const [value, setValue] = useState("");
  const [status, setStatus] = useState<Status>();

  useEffect(() => {
    hasSecret(JIRA_TOKEN).then(setHas, (e) => {
      setHas(false);
      setStatus({ ok: false, text: msg(e) });
    });
  }, []);

  const save = async () => {
    try {
      await setSecret(JIRA_TOKEN, value.trim());
      setValue("");
      setHas(true);
      setReplacing(false);
      setStatus({ ok: true, text: "Token saved to the Windows Credential Manager." });
    } catch (e) {
      setStatus({ ok: false, text: `Could not save the token: ${msg(e)}` });
    }
  };
  const remove = async () => {
    try {
      await deleteSecret(JIRA_TOKEN);
      setHas(false);
      setReplacing(false);
      setValue("");
      setStatus({ ok: true, text: "Token deleted." });
    } catch (e) {
      setStatus({ ok: false, text: `Could not delete the token: ${msg(e)}` });
    }
  };

  const showInput = has === false || replacing;
  return (
    <div className="space-y-2">
      <span className="field-label">API token</span>
      {has === undefined ? (
        <span className="text-muted-foreground block text-xs">Checking...</span>
      ) : showInput ? (
        <div className="flex gap-1.5">
          <Input
            type="password"
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Paste the API token"
            className="font-mono text-xs"
          />
          <Button disabled={!value.trim()} onClick={() => void save()}>
            Save
          </Button>
          {replacing && (
            <Button
              variant="ghost"
              onClick={() => {
                setReplacing(false);
                setValue("");
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs">Token saved ••••••••</span>
          <Button size="sm" variant="outline" onClick={() => setReplacing(true)}>
            Replace
          </Button>
          <Button size="sm" variant="outline" onClick={() => void remove()}>
            Delete
          </Button>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Create one at id.atlassian.com → Security → API tokens. It is saved at once (not with Save changes), kept in the Windows
        Credential Manager, and can never be shown again.
      </p>
      <StatusLine s={status} />
    </div>
  );
}

/** Test buttons use the unsaved form values, so a change can be checked before Save changes. */
export function JiraSection({ draft, edit, onTested }: Pick<SettingsCtx, "draft" | "edit"> & { onTested?: (ok: boolean) => void }) {
  const jira = draft.jira;
  const enabled = isIntegrationEnabled(draft, "jira");
  const set = (patch: Partial<JiraConfig>) => edit((d) => void Object.assign(d.jira, patch));
  const [conn, setConn] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState("");
  const [look, setLook] = useState<Status>();
  const [lookBusy, setLookBusy] = useState(false);

  const test = async () => {
    setBusy(true);
    setConn(undefined);
    try {
      const r = await testConnection(jira);
      setConn({ ok: true, text: `Connected as ${r.displayName}` });
      onTested?.(true);
    } catch (e) {
      setConn({ ok: false, text: msg(e) });
      onTested?.(false);
    }
    setBusy(false);
  };
  const lookup = async () => {
    setLookBusy(true);
    setLook(undefined);
    try {
      const k = key.trim().toUpperCase();
      const i = (await getIssues([k], jira))[k];
      setLook(i?.found ? { ok: true, text: `${i.key}: ${i.summary} (${i.issueType}, ${i.status})` } : { ok: false, text: `${k} was not found, or this account cannot see it.` });
    } catch (e) {
      setLook({ ok: false, text: msg(e) });
    }
    setLookBusy(false);
  };

  return (
    <>
      <SectionHead title="JIRA" desc="JIRA Cloud connection, used to look up ticket summaries. The email and site are stored in settings; the token is not." />
      <div className="bg-card space-y-4 border p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Field label="Base URL" hint="The site only, no path.">
            <Input value={jira.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} placeholder="https://your-site.atlassian.net" className="font-mono text-xs" />
          </Field>
          <Field label="Account email">
            <Input type="email" value={jira.email} onChange={(e) => set({ email: e.target.value })} placeholder="you@company.com" />
          </Field>
        </div>
        <TokenField />
        <div className="space-y-2 border-t pt-4">
          <div className="flex items-center gap-3">
            <Button variant="secondary" disabled={busy || !enabled} onClick={() => void test()}>
              {busy ? "Testing..." : "Test connection"}
            </Button>
            <span className="text-muted-foreground text-xs">Uses the values above, even before Save changes.</span>
          </div>
          <StatusLine s={conn} />
        </div>
        <div className="space-y-2 border-t pt-4">
          <span className="field-label">Look up issue</span>
          <div className="flex gap-1.5">
            <Input
              value={key}
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && key.trim() && !lookBusy) void lookup();
              }}
              placeholder="NTPSFC-17180"
              className="max-w-56 font-mono text-xs"
            />
            <Button variant="secondary" disabled={lookBusy || !key.trim() || !enabled} onClick={() => void lookup()}>
              {lookBusy ? "Looking up..." : "Look up"}
            </Button>
          </div>
          <StatusLine s={look} />
        </div>
      </div>
    </>
  );
}
