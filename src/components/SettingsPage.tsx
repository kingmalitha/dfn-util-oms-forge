import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Plus, Trash2, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { verifyJava } from "@/lib/runner";
import { TIER_KEYS, newJdk, newProfile, type Jdk, type Profile, type Settings } from "@/lib/settings";

type JdkCheck = { busy?: boolean; version?: string; line?: string; error?: string };

interface Props {
  settings: Settings;
  onSave: (patch: Partial<Settings>) => Promise<void>;
}

const selectClass =
  "bg-background border-input h-9 rounded-md border px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

async function pickFolder(current: string): Promise<string | null> {
  const r = await open({ directory: true, multiple: false, defaultPath: current || undefined });
  return typeof r === "string" ? r : null;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function PathInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex gap-1">
      <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono text-xs" />
      <Button
        type="button"
        size="icon"
        variant="outline"
        title="Browse..."
        onClick={async () => {
          const p = await pickFolder(value);
          if (p) onChange(p);
        }}
      >
        <FolderOpen />
      </Button>
    </div>
  );
}

/** Edits a draft copy of the settings; nothing is stored until Save. */
export function SettingsPage({ settings, onSave }: Props) {
  const [draft, setDraft] = useState<Settings>(() => structuredClone(settings));
  const [checks, setChecks] = useState<Record<string, JdkCheck>>({});
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");

  const edit = (fn: (d: Settings) => void) => {
    setDraft((d) => {
      const n = structuredClone(d);
      fn(n);
      return n;
    });
    setSaved(false);
  };
  const setJdk = (id: string, patch: Partial<Jdk>) =>
    edit((d) => void Object.assign(d.jdks.find((j) => j.id === id)!, patch));
  const setProfile = (id: string, fn: (p: Profile) => void) => edit((d) => fn(d.profiles.find((p) => p.id === id)!));

  const validate = async (j: Jdk) => {
    setChecks((c) => ({ ...c, [j.id]: { busy: true } }));
    try {
      const v = await verifyJava(j.path, draft.mavenHome);
      setChecks((c) => ({ ...c, [j.id]: { version: v.version, line: v.line } }));
    } catch (e) {
      setChecks((c) => ({ ...c, [j.id]: { error: e instanceof Error ? e.message : String(e) } }));
    }
  };

  const removeJdk = (id: string) =>
    edit((d) => {
      if (d.jdks.length <= 1) return;
      d.jdks = d.jdks.filter((j) => j.id !== id);
      for (const p of d.profiles) if (p.jdkId === id) p.jdkId = d.jdks[0].id;
    });

  const removeProfile = (id: string) =>
    edit((d) => {
      if (d.profiles.length <= 1) return;
      d.profiles = d.profiles.filter((p) => p.id !== id);
      if (d.activeProfileId === id) d.activeProfileId = d.profiles[0].id;
    });

  const save = async () => {
    setErr("");
    try {
      await onSave({
        jdks: draft.jdks,
        profiles: draft.profiles,
        activeProfileId: draft.activeProfileId,
        mavenHome: draft.mavenHome,
      });
      setSaved(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto pb-4">
      <div className="flex items-center gap-3">
        <Button onClick={() => void save()}>Save</Button>
        <Button
          variant="ghost"
          onClick={() => {
            setDraft(structuredClone(settings));
            setSaved(false);
          }}
        >
          Revert
        </Button>
        {saved && <span className="text-xs text-emerald-300">Saved</span>}
        {err && <span className="text-xs text-red-300">{err}</span>}
      </div>

      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="flex items-center justify-between text-base">
            JDKs
            <Button size="sm" variant="outline" onClick={() => edit((d) => void d.jdks.push(newJdk("JDK")))}>
              <Plus /> Add JDK
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 px-4">
          {draft.jdks.map((j) => {
            const c = checks[j.id];
            return (
              <div key={j.id} className="space-y-1 rounded-md border p-3">
                <div className="grid grid-cols-[12rem_1fr_auto_auto] items-end gap-2">
                  <Field label="Name">
                    <Input value={j.name} onChange={(e) => setJdk(j.id, { name: e.target.value })} placeholder="JDK 8" />
                  </Field>
                  <Field label="JDK home folder">
                    <PathInput value={j.path} onChange={(v) => setJdk(j.id, { path: v })} />
                  </Field>
                  <Button variant="secondary" disabled={c?.busy} onClick={() => void validate(j)}>
                    {c?.busy ? "Checking..." : "Validate"}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    title="Delete JDK"
                    disabled={draft.jdks.length <= 1}
                    onClick={() => removeJdk(j.id)}
                  >
                    <Trash2 />
                  </Button>
                </div>
                {c?.version && (
                  <div className="flex items-center gap-1.5 text-xs text-emerald-300">
                    <CheckCircle2 className="size-3.5" /> Detected {c.version}
                    <span className="text-muted-foreground font-mono">({c.line})</span>
                  </div>
                )}
                {c?.error && <div className="text-xs text-red-300">{c.error}</div>}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-base">Maven</CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          <Field label="Maven home (folder containing bin/mvn.cmd)">
            <PathInput value={draft.mavenHome} onChange={(v) => edit((d) => void (d.mavenHome = v))} />
          </Field>
        </CardContent>
      </Card>

      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="flex items-center justify-between text-base">
            Profiles
            <Button
              size="sm"
              variant="outline"
              onClick={() => edit((d) => void d.profiles.push(newProfile("New profile", d.jdks[0].id)))}
            >
              <Plus /> Add profile
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 px-4">
          {draft.profiles.map((p) => {
            const active = draft.activeProfileId === p.id;
            return (
              <div key={p.id} className={`space-y-2 rounded-md border p-3 ${active ? "border-sky-500/60" : ""}`}>
                <div className="grid grid-cols-[12rem_1fr_12rem_auto_auto] items-end gap-2">
                  <Field label="Name">
                    <Input value={p.name} onChange={(e) => setProfile(p.id, (x) => void (x.name = e.target.value))} />
                  </Field>
                  <Field label="Workspace root">
                    <PathInput value={p.root} onChange={(v) => setProfile(p.id, (x) => void (x.root = v))} />
                  </Field>
                  <Field label="JDK">
                    <select
                      className={selectClass}
                      value={p.jdkId}
                      onChange={(e) => setProfile(p.id, (x) => void (x.jdkId = e.target.value))}
                    >
                      {draft.jdks.map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.name || "(unnamed)"}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Button
                    variant={active ? "secondary" : "outline"}
                    disabled={active}
                    onClick={() => edit((d) => void (d.activeProfileId = p.id))}
                  >
                    {active ? "Active" : "Set active"}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    title="Delete profile"
                    disabled={draft.profiles.length <= 1}
                    onClick={() => removeProfile(p.id)}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {TIER_KEYS.map((k, i) => (
                    <div key={k} className="space-y-1">
                      <Field label={`Tier ${i + 1} folder`}>
                        <Input
                          value={p.tiers[k].folder}
                          onChange={(e) => setProfile(p.id, (x) => void (x.tiers[k].folder = e.target.value))}
                          className="font-mono text-xs"
                        />
                      </Field>
                      <Field label="Extra Maven args">
                        <Input
                          value={p.tiers[k].extraArgs}
                          onChange={(e) => setProfile(p.id, (x) => void (x.tiers[k].extraArgs = e.target.value))}
                          className="font-mono text-xs"
                          placeholder="e.g. -DforkCount=0"
                        />
                      </Field>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
