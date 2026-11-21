import { CheckCircle2, Plus, Trash2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { buildMavenArgs, formatCommand } from "@/lib/maven";
import { newJdk, type IdeKind, type NotifyStyle } from "@/lib/settings";
import { Field, PathInput, SectionHead, type SettingsGroupDef } from "./shared";
import { Hint } from "@/components/Hint";
import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import { checkForUpdate, useUpdate } from "@/lib/updater";

export const jdksGroup: SettingsGroupDef = {
  id: "jdks",
  label: "JDKs",
  sections: [
    {
      id: "installations",
      label: "Java installations",
      render: ({ draft, edit, setJdk, checks, validate, removeJdk }) => (
        <>
          <SectionHead
            title="JDKs"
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
                <div key={j.id} className="bg-card space-y-3 border p-5">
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
                    <Hint label={draft.jdks.length <= 1 ? "At least one JDK is required" : "Delete JDK"} wrap>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Delete JDK"
                        disabled={draft.jdks.length <= 1}
                        onClick={() => removeJdk(j.id)}
                      >
                        <Trash2 />
                      </Button>
                    </Hint>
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
        </>
      ),
    },
  ],
};

export const mavenGroup: SettingsGroupDef = {
  id: "maven",
  label: "Maven",
  sections: [
    {
      id: "home",
      label: "Maven home",
      render: ({ draft, edit }) => (
        <>
          <SectionHead title="Maven home" />
          <div className="bg-card border p-5">
            <Field label="Maven home" hint="Contains bin/mvn.cmd.">
              <PathInput value={draft.mavenHome} onChange={(v) => edit((d) => void (d.mavenHome = v))} />
            </Field>
          </div>
        </>
      ),
    },
    {
      id: "repository",
      label: "Local repository",
      render: ({ draft, edit }) => (
        <>
          <SectionHead title="Local repository" />
          <div className="bg-card border p-5">
            <Field label="Local repository (.m2)">
              <PathInput
                value={draft.m2Repo}
                onChange={(v) => edit((d) => void (d.m2Repo = v))}
                placeholder="%USERPROFILE%\.m2\repository"
              />
            </Field>
            <Field label="Cleanup folder (under the repository)" hint="The only folder the Artifacts page scans and deletes in, as a group path such as com/dfn/oms. The app may only delete under ~/.m2/repository/com/dfn/oms.">
              <Input
                value={draft.m2CleanupPath}
                onChange={(e) => edit((d) => void (d.m2CleanupPath = e.target.value))}
                className="font-mono text-xs"
                placeholder="com/dfn/oms"
              />
            </Field>
          </div>
        </>
      ),
    },
  ],
};

export const commandsGroup: SettingsGroupDef = {
  id: "commands",
  label: "Build commands",
  sections: [
    {
      id: "base",
      label: "Base goals",
      render: ({ draft, edit }) => (
        <>
          <SectionHead
            title="Base goals"
            desc="Every build runs mvn -B, the base goals, the mode's arguments, -o if offline, then the tier's extra args."
          />
          <div className="bg-card grid grid-cols-1 items-end gap-4 border p-5 md:grid-cols-[1fr_auto]">
            <Field label="Base goals">
              <Input
                value={draft.buildBase}
                onChange={(e) => edit((d) => void (d.buildBase = e.target.value))}
                className="font-mono text-xs"
                placeholder="clean install"
              />
            </Field>
            <label className="field-label flex items-center gap-2 pb-2.5">
              <Switch checked={draft.offline} onCheckedChange={(v) => edit((d) => void (d.offline = v))} />
              <span>Offline (-o)</span>
            </label>
          </div>
        </>
      ),
    },
    {
      id: "modes",
      label: "Build modes",
      render: ({ draft, edit }) => (
        <>
          <SectionHead
            title="Build modes"
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => edit((d) => void d.buildModes.push({ id: crypto.randomUUID(), name: "New mode", args: "", clean: true, tierArgs: true }))}
              >
                <Plus /> Add mode
              </Button>
            }
          />
          <div className="space-y-3">
            {draft.buildModes.map((m) => (
              <div key={m.id} className="bg-card space-y-2 border p-5">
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
                  <Hint label={draft.buildModes.length <= 1 ? "At least one mode is required" : "Delete mode"} wrap>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Delete mode"
                      disabled={draft.buildModes.length <= 1}
                      onClick={() => edit((d) => void (d.buildModes = d.buildModes.filter((x) => x.id !== m.id)))}
                    >
                      <Trash2 />
                    </Button>
                  </Hint>
                </div>
                <label className="field-label flex items-center gap-2">
                  <Switch
                    checked={m.clean}
                    onCheckedChange={(v) => edit((d) => void (d.buildModes.find((x) => x.id === m.id)!.clean = v))}
                  />
                  <span>Clean (drops "clean" from the base goals when off)</span>
                </label>
                <label className="field-label flex items-center gap-2">
                  <Switch
                    checked={m.tierArgs}
                    onCheckedChange={(v) => edit((d) => void (d.buildModes.find((x) => x.id === m.id)!.tierArgs = v))}
                  />
                  <span>Apply tier extra args (turn off for integration tests, e.g. so -DforkCount=0 is not used)</span>
                </label>
                {!m.clean && (
                  <div className="text-warning text-xs">Incremental build: faster, but stale classes can survive. Switch it back on if results look wrong.</div>
                )}
                <div className="text-muted-foreground bg-secondary px-3 py-2.5 font-mono text-xs break-all">
                  {formatCommand(buildMavenArgs(draft, m.id, "")) + (m.tierArgs ? " <tier extraArgs>" : "")}
                </div>
              </div>
            ))}
          </div>
        </>
      ),
    },
  ],
};

function UpdateCheck() {
  const u = useUpdate();
  const [version, setVersion] = useState("");
  useEffect(() => {
    void getVersion().then(setVersion, () => {});
  }, []);
  const status =
    u.phase === "checking" ? "Checking..." : u.error ? "Could not check for updates." : u.phase === "available" ? `Version ${u.version} is available.` : u.phase === "uptodate" ? "You are up to date." : "";
  return (
    <div className="flex items-center gap-3">
      <Button variant="outline" size="sm" disabled={u.phase === "checking" || u.phase === "downloading" || u.phase === "installing"} onClick={() => void checkForUpdate(true)}>
        Check now
      </Button>
      <span className="text-muted-foreground text-xs">{[version && `Current version ${version}`, status].filter(Boolean).join(". ")}</span>
    </div>
  );
}

export const generalGroup: SettingsGroupDef = {
  id: "general",
  label: "General",
  sections: [
    {
      id: "updates",
      label: "Updates",
      render: ({ draft, edit }) => (
        <>
          <SectionHead title="Updates" />
          <div className="bg-card space-y-4 border p-5">
            <label className="field-label flex items-center gap-2">
              <Switch checked={draft.checkUpdates} onCheckedChange={(v) => edit((d) => void (d.checkUpdates = v))} />
              <span>Check for updates on startup</span>
            </label>
            <UpdateCheck />
          </div>
        </>
      ),
    },
    {
      id: "notifications",
      label: "Notifications",
      render: ({ draft, edit }) => (
        <>
          <SectionHead title="Notifications" />
          <div className="bg-card space-y-4 border p-5">
            <label className="field-label flex items-center gap-2">
              <Switch checked={draft.notifyOnFinish} onCheckedChange={(v) => edit((d) => void (d.notifyOnFinish = v))} />
              <span>Notify when a run finishes (only while the window is not focused)</span>
            </label>
            <Field label="Style" className="max-w-64">
              <Select value={draft.notifications.style} onValueChange={(v) => edit((d) => void (d.notifications.style = v as NotifyStyle))}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="themed">Themed popup</SelectItem>
                  <SelectItem value="windows">Windows toast</SelectItem>
                  <SelectItem value="off">Off</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
        </>
      ),
    },
    {
      id: "ide",
      label: "IDE",
      render: ({ draft, edit }) => (
        <>
          <SectionHead title="IDE" />
          <div className="bg-card border p-5">
            <Field
              label="IDE"
              hint="code.cmd / idea64.exe from PATH; otherwise path:line is copied."
              className="max-w-64"
            >
              <Select value={draft.ide.kind} onValueChange={(v) => edit((d) => void (d.ide.kind = v as IdeKind))}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="vscode">VS Code</SelectItem>
                  <SelectItem value="idea">IntelliJ IDEA</SelectItem>
                  <SelectItem value="none">None (copy path:line)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
        </>
      ),
    },
    {
      id: "history",
      label: "Run history",
      render: ({ draft, edit }) => (
        <>
          <SectionHead title="Run history" />
          <div className="bg-card border p-5">
            <Field label="Runs to keep" hint="Older run folders (logs, crash files) are deleted when the app starts. Minimum 1." className="max-w-48">
              <Input
                type="number"
                min={1}
                step={1}
                value={draft.keepRuns}
                onChange={(e) => {
                  const n = Math.floor(Number(e.target.value));
                  if (n >= 1) edit((d) => void (d.keepRuns = n));
                }}
              />
            </Field>
          </div>
        </>
      ),
    },
  ],
};
