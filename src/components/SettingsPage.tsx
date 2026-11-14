import { useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { CheckCircle2, Coffee, FolderOpen, Layers, Package, Plus, Terminal, Trash2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { buildMavenArgs, formatCommand } from "@/lib/maven";
import { verifyJava } from "@/lib/runner";
import { TIER_KEYS, basename, newJdk, newProfile, type Jdk, type Profile, type Settings } from "@/lib/settings";
import { cn } from "@/lib/utils";

type JdkCheck = { busy?: boolean; version?: string; line?: string; error?: string };

interface Props {
  settings: Settings;
  onSave: (patch: Partial<Settings>) => Promise<void>;
}

async function pickFolder(current: string): Promise<string | null> {
  const r = await open({ directory: true, multiple: false, defaultPath: current || undefined });
  return typeof r === "string" ? r : null;
}

function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </label>
  );
}

function PathInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="flex gap-1.5">
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="font-mono text-xs" />
      <Button
        type="button"
        size="icon"
        variant="outline"
        aria-label="Choose folder"
        title="Choose folder"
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

function SectionHead({ title, desc, action }: { title: string; desc: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-muted-foreground mt-0.5 max-w-prose text-sm">{desc}</p>
      </div>
      {action}
    </div>
  );
}

/** Edits a draft copy of the settings; nothing is stored until Save. */
export function SettingsPage({ settings, onSave }: Props) {
  const [draft, setDraft] = useState<Settings>(() => structuredClone(settings));
  const [checks, setChecks] = useState<Record<string, JdkCheck>>({});
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(settings), [draft, settings]);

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
        buildBase: draft.buildBase,
        offline: draft.offline,
        buildModes: draft.buildModes,
      });
      setSaved(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Tabs defaultValue="profiles" className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <TabsList>
          <TabsTrigger value="profiles">
            <Layers className="size-3.5" /> Profiles
          </TabsTrigger>
          <TabsTrigger value="jdks">
            <Coffee className="size-3.5" /> JDKs
          </TabsTrigger>
          <TabsTrigger value="maven">
            <Package className="size-3.5" /> Maven
          </TabsTrigger>
          <TabsTrigger value="commands">
            <Terminal className="size-3.5" /> Build commands
          </TabsTrigger>
        </TabsList>
        <div className="ml-auto flex items-center gap-3">
          {err && <span className="text-danger text-sm">{err}</span>}
          {saved && !dirty && <span className="text-success text-sm">Saved</span>}
          {dirty && <Badge variant="warning">Unsaved changes</Badge>}
          <Button
            variant="ghost"
            disabled={!dirty}
            onClick={() => {
              setDraft(structuredClone(settings));
              setSaved(false);
            }}
          >
            Revert
          </Button>
          <Button disabled={!dirty} onClick={() => void save()}>
            Save changes
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto pr-1 pb-4">
        <TabsContent value="jdks" className="mx-auto max-w-4xl">
          <SectionHead
            title="JDKs"
            desc="Java installations available to builds. Each profile picks one; JAVA_HOME and PATH are set per run."
            action={
              <Button size="sm" variant="outline" onClick={() => edit((d) => void d.jdks.push(newJdk("JDK")))}>
                <Plus /> Add JDK
              </Button>
            }
          />
          <div className="space-y-3">
            {draft.jdks.map((j) => {
              const c = checks[j.id];
              return (
                <div key={j.id} className="bg-card space-y-3 rounded-xl border p-4">
                  <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[11rem_1fr_auto_auto]">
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
                      aria-label="Delete JDK"
                      title={draft.jdks.length <= 1 ? "At least one JDK is required" : "Delete JDK"}
                      disabled={draft.jdks.length <= 1}
                      onClick={() => removeJdk(j.id)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  {c?.version && (
                    <div className="text-success flex items-center gap-1.5 text-xs">
                      <CheckCircle2 className="size-3.5" /> Detected {c.version}
                      <span className="text-muted-foreground font-mono">({c.line})</span>
                    </div>
                  )}
                  {c?.error && (
                    <div className="text-danger flex items-center gap-1.5 text-xs">
                      <XCircle className="size-3.5 shrink-0" /> {c.error}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </TabsContent>

        <TabsContent value="maven" className="mx-auto max-w-4xl">
          <SectionHead title="Maven" desc="The Maven installation used for every tier." />
          <div className="bg-card rounded-xl border p-4">
            <Field label="Maven home" hint="The folder that contains bin/mvn.cmd.">
              <PathInput value={draft.mavenHome} onChange={(v) => edit((d) => void (d.mavenHome = v))} />
            </Field>
          </div>
        </TabsContent>

        <TabsContent value="commands" className="mx-auto max-w-4xl">
          <SectionHead
            title="Build commands"
            desc="Every build runs mvn -B, the base goals, the mode's arguments, -o if offline, then the tier's extra args. Custom mode (free-form args on the run screen) is always available."
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => edit((d) => void d.buildModes.push({ id: crypto.randomUUID(), name: "New mode", args: "" }))}
              >
                <Plus /> Add mode
              </Button>
            }
          />
          <div className="bg-card mb-4 grid grid-cols-1 items-end gap-4 rounded-xl border p-4 md:grid-cols-[1fr_auto]">
            <Field label="Base goals" hint="Placed after -B for every mode.">
              <Input
                value={draft.buildBase}
                onChange={(e) => edit((d) => void (d.buildBase = e.target.value))}
                className="font-mono text-xs"
                placeholder="clean install"
              />
            </Field>
            <label className="flex items-center gap-2 pb-1.5 text-sm">
              <Switch checked={draft.offline} onCheckedChange={(v) => edit((d) => void (d.offline = v))} />
              <span>Offline (-o)</span>
            </label>
          </div>
          <div className="space-y-3">
            {draft.buildModes.map((m) => (
              <div key={m.id} className="bg-card space-y-2 rounded-xl border p-4">
                <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[10rem_1fr_auto]">
                  <Field label="Name">
                    <Input
                      value={m.name}
                      onChange={(e) => edit((d) => void (d.buildModes.find((x) => x.id === m.id)!.name = e.target.value))}
                    />
                  </Field>
                  <Field label="Arguments">
                    <Input
                      value={m.args}
                      onChange={(e) => edit((d) => void (d.buildModes.find((x) => x.id === m.id)!.args = e.target.value))}
                      className="font-mono text-xs"
                      placeholder="-DskipTests"
                    />
                  </Field>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Delete mode"
                    title={draft.buildModes.length <= 1 ? "At least one mode is required" : "Delete mode"}
                    disabled={draft.buildModes.length <= 1}
                    onClick={() => edit((d) => void (d.buildModes = d.buildModes.filter((x) => x.id !== m.id)))}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <div className="text-muted-foreground bg-secondary/40 rounded-md border px-2.5 py-1.5 font-mono text-xs break-all">
                  {formatCommand(buildMavenArgs(draft, m.id, "")).replace(/$/, " <tier extraArgs>")}
                </div>
              </div>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="profiles" className="mx-auto max-w-4xl">
          <SectionHead
            title="Profiles"
            desc="A profile points at the three tier folders (built in this order) and the JDK to build with."
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => edit((d) => void d.profiles.push(newProfile("New profile", d.jdks[0].id)))}
              >
                <Plus /> Add profile
              </Button>
            }
          />
          <div className="space-y-4">
            {draft.profiles.map((p) => {
              const active = draft.activeProfileId === p.id;
              return (
                <div key={p.id} className={cn("bg-card rounded-xl border p-4", active && "border-brand/50")}>
                  <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_12rem_auto_auto]">
                    <Field label="Profile name">
                      <Input value={p.name} onChange={(e) => setProfile(p.id, (x) => void (x.name = e.target.value))} />
                    </Field>
                    <Field label="JDK">
                      <Select value={p.jdkId} onValueChange={(v) => setProfile(p.id, (x) => void (x.jdkId = v))}>
                        <SelectTrigger className="h-9 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {draft.jdks.map((j) => (
                            <SelectItem key={j.id} value={j.id}>
                              {j.name || "(unnamed)"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Button
                      variant={active ? "secondary" : "outline"}
                      disabled={active}
                      onClick={() => edit((d) => void (d.activeProfileId = p.id))}
                    >
                      {active ? "Active profile" : "Make active"}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Delete profile"
                      title={draft.profiles.length <= 1 ? "At least one profile is required" : "Delete profile"}
                      disabled={draft.profiles.length <= 1}
                      onClick={() => removeProfile(p.id)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  <Separator className="my-4" />
                  <div className="space-y-4">
                    {TIER_KEYS.map((k, i) => (
                      <div key={k} className="grid grid-cols-1 gap-3 lg:grid-cols-[1.6fr_1fr]">
                        <Field label={`Tier ${i + 1} folder`}>
                          <PathInput
                            value={p.tiers[k].path}
                            onChange={(v) => setProfile(p.id, (x) => void (x.tiers[k].path = v))}
                            placeholder="Choose the Maven project folder"
                          />
                        </Field>
                        <div className="grid grid-cols-2 gap-3">
                          <Field label="Label" hint="Optional">
                            <Input
                              value={p.tiers[k].label}
                              placeholder={basename(p.tiers[k].path) || "Folder name"}
                              onChange={(e) => setProfile(p.id, (x) => void (x.tiers[k].label = e.target.value))}
                            />
                          </Field>
                          <Field label="Extra Maven args">
                            <Input
                              value={p.tiers[k].extraArgs}
                              onChange={(e) => setProfile(p.id, (x) => void (x.tiers[k].extraArgs = e.target.value))}
                              className="font-mono text-xs"
                              placeholder="-DforkCount=0"
                            />
                          </Field>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </TabsContent>
      </div>
    </Tabs>
  );
}
