import { useEffect, useState } from "react";
import { CheckCircle2, Plus, Save, Trash2, XCircle } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DEFAULTS_SCOPE, Field, Overridable, SectionHead, SettingsContext, type SettingsCtx } from "@/components/settings/shared";
import type { DetailProps } from "@/lib/integrations";
import { clearPath, isIntegrationEnabled, resolveRecord, setPath, type Settings, type UploadTarget, type WinscpIfExists } from "@/lib/settings";
import { checkTarget, detectWinscpFolder, resolveWinscp } from "@/lib/winscp";

type Status = { ok: boolean; text: string; busy?: boolean } | undefined;

function StatusLine({ s }: { s: Status }) {
  if (!s) return null;
  const Icon = s.ok ? CheckCircle2 : XCircle;
  return (
    <div className={`${s.ok ? "text-success" : "text-danger"} flex items-start gap-1.5 text-xs`}>
      <Icon className="mt-0.5 size-3.5 shrink-0" /> <span className="min-w-0 break-words">{s.text}</span>
    </div>
  );
}

function TargetsEditor({ targets, set, draft }: { targets: UploadTarget[]; set: (v: UploadTarget[]) => void; draft: Settings }) {
  const [tests, setTests] = useState<Record<string, Status>>({});
  const [removing, setRemoving] = useState<string | null>(null);
  const enabled = isIntegrationEnabled(draft, "winscp");
  const patch = (id: string, p: Partial<UploadTarget>) => set(targets.map((t) => (t.id === id ? { ...t, ...p } : t)));
  const test = async (t: UploadTarget) => {
    setTests((cur) => ({ ...cur, [t.id]: { ok: true, busy: true, text: "Connecting..." } }));
    const r = await checkTarget(draft, t);
    setTests((cur) => ({ ...cur, [t.id]: r.ok ? { ok: true, text: "Connected." } : { ok: false, text: r.message } }));
  };
  return (
    <div className="space-y-3">
      {targets.length === 0 && <span className="text-muted-foreground block text-xs">No targets yet.</span>}
      {targets.map((t) => (
        <div key={t.id} className="space-y-2 border p-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="Name">
              <Input value={t.name} onChange={(e) => patch(t.id, { name: e.target.value })} placeholder="UAT" />
            </Field>
            <Field label="WinSCP saved site" hint="Include the WinSCP folder, e.g. DEV/My site.">
              <Input value={t.savedSite} onChange={(e) => patch(t.id, { savedSite: e.target.value })} placeholder="DEV/My server" className="font-mono text-xs" />
            </Field>
            <Field label="Folder on the server">
              <Input value={t.remoteDir} onChange={(e) => patch(t.id, { remoteDir: e.target.value })} placeholder="/opt/oms/deploy" className="font-mono text-xs" />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs">
              <Switch checked={t.defaultOn} onCheckedChange={(v) => patch(t.id, { defaultOn: v })} />
              Ticked by default
            </label>
            <Button size="sm" variant="secondary" disabled={!enabled || !t.savedSite.trim() || tests[t.id]?.busy} onClick={() => void test(t)}>
              {tests[t.id]?.busy ? "Testing..." : "Test connection"}
            </Button>
            {removing === t.id ? (
              <span className="ml-auto flex items-center gap-2">
                <span className="text-warning text-xs">Remove?</span>
                <Button size="xs" variant="destructive" onClick={() => set(targets.filter((x) => x.id !== t.id))}>
                  Remove
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setRemoving(null)}>
                  Keep
                </Button>
              </span>
            ) : (
              <Hint label="Remove target">
                <Button size="icon-xs" variant="ghost" className="ml-auto" aria-label="Remove target" onClick={() => setRemoving(t.id)}>
                  <Trash2 />
                </Button>
              </Hint>
            )}
          </div>
          {tests[t.id] && !tests[t.id]!.busy && <StatusLine s={tests[t.id]} />}
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => set([...targets, { id: crypto.randomUUID(), name: "", savedSite: "", remoteDir: "", defaultOn: true }])}>
        <Plus /> Add target
      </Button>
    </div>
  );
}

/** WinSCP: the install folder (global) and the upload targets (shared defaults, or one workspace's own list). Edits a draft, written with Save. */
export function WinscpDetail({ settings, onSave }: DetailProps) {
  const [draft, setDraft] = useState<Settings>(() => structuredClone(settings));
  const [busy, setBusy] = useState(false);
  const [scopeId, setScopeId] = useState(settings.activeProfileId);
  const [folderStatus, setFolderStatus] = useState<Status>();
  const dirty = JSON.stringify([draft.winscp, draft.defaults.uploads, draft.profiles]) !== JSON.stringify([settings.winscp, settings.defaults.uploads, settings.profiles]);

  const edit = (fn: (d: Settings) => void) =>
    setDraft((cur) => {
      const next = structuredClone(cur);
      fn(next);
      return next;
    });

  useEffect(() => {
    let alive = true;
    void resolveWinscp(draft).then((r) => alive && setFolderStatus(r.ok ? { ok: true, text: `WinSCP found in ${r.folder}.` } : { ok: false, text: r.error }));
    return () => {
      alive = false;
    };
  }, [draft.winscp.folder]); // eslint-disable-line react-hooks/exhaustive-deps

  const rec = draft.profiles.find((p) => p.id === scopeId);
  const eff = rec ? resolveRecord(draft.defaults, rec) : draft.defaults;
  const ctx: SettingsCtx = {
    busy: false,
    draft,
    edit,
    setJdk: () => undefined,
    setProfile: () => undefined,
    checks: {},
    validate: async () => undefined,
    removeJdk: () => undefined,
    removeProfile: () => undefined,
    scope: rec ? rec.id : DEFAULTS_SCOPE,
    setScope: setScopeId,
    rec,
    eff,
    setField: (path, value) => edit((d) => setPath(rec ? d.profiles.find((p) => p.id === rec.id)!.overrides : d.defaults, path, value)),
    resetField: (path) => edit((d) => rec && clearPath(d.profiles.find((p) => p.id === rec.id)!.overrides, path)),
    addWorkspace: () => undefined,
    openWizard: () => undefined,
  };

  const save = async () => {
    setBusy(true);
    try {
      await onSave({ winscp: draft.winscp, defaults: draft.defaults, profiles: draft.profiles });
    } finally {
      setBusy(false);
    }
  };
  const detect = async () => {
    const f = await detectWinscpFolder();
    if (f) edit((d) => void (d.winscp.folder = f));
    else setFolderStatus({ ok: false, text: "WinSCP was not found in the standard install folders." });
  };

  return (
    <SettingsContext.Provider value={ctx}>
      <div className="flex flex-col gap-4">
        <div>
          <SectionHead title="WinSCP program" desc="Uploads use your WinSCP saved sites, so no password is stored here." />
          <div className="bg-card space-y-3 border p-5">
            <Field label="WinSCP folder" hint="Only the standard install folders are supported.">
              <div className="flex gap-1.5">
                <Input value={draft.winscp.folder} onChange={(e) => edit((d) => void (d.winscp.folder = e.target.value))} className="font-mono text-xs" />
                <Button type="button" variant="outline" onClick={() => void detect()}>
                  Detect
                </Button>
              </div>
            </Field>
            <StatusLine s={folderStatus} />
            <Field label="If the file is already there" hint="Applies to every upload target.">
              <Select value={draft.winscp.ifExists} onValueChange={(v) => edit((d) => void (d.winscp.ifExists = v as WinscpIfExists))}>
                <SelectTrigger aria-label="If the file is already there" size="sm" className="w-48 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ask">Ask each time</SelectItem>
                  <SelectItem value="overwrite">Overwrite</SelectItem>
                  <SelectItem value="skip">Skip</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <p className="text-muted-foreground text-xs">Use an SSH key or a WinSCP master password in the saved site, so uploads never ask for a password.</p>
          </div>
        </div>
        <div>
          <SectionHead
            title="Upload targets"
            desc="Where to send the EAR. Each workspace can use the shared list or its own."
            action={
              <Select value={rec ? rec.id : DEFAULTS_SCOPE} onValueChange={setScopeId}>
                <SelectTrigger aria-label="Workspace" size="sm" className="min-w-40 text-xs font-semibold tracking-wider uppercase">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULTS_SCOPE}>All workspaces</SelectItem>
                  {draft.profiles.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name || "(unnamed)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          <div className="bg-card border p-5">
            <Overridable<UploadTarget[]> path="uploads.targets" label="Targets">
              {(value, set) => <TargetsEditor targets={value} set={set} draft={draft} />}
            </Overridable>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button disabled={!dirty || busy} onClick={() => void save()}>
            <Save /> Save changes
          </Button>
          {dirty && <span className="text-muted-foreground text-xs">Unsaved changes.</span>}
        </div>
      </div>
    </SettingsContext.Provider>
  );
}
