import { CheckCircle2, Plus, Trash2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { buildMavenArgs, formatCommand } from "@/lib/maven";
import { newJdk, type IdeKind, type NotifyStyle } from "@/lib/settings";
import { Field, PathInput, SectionHead, type SettingsGroupDef } from "./shared";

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
          <SectionHead title="Maven home" desc="The Maven installation used for every tier." />
          <div className="bg-card border p-5">
            <Field label="Maven home" hint="The folder that contains bin/mvn.cmd.">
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
          <SectionHead title="Local repository" desc="The local Maven repository (.m2) that builds install into and read from." />
          <div className="bg-card border p-5">
            <Field label="Local repository (.m2)" hint="Used to check that a tier's parent is installed. %USERPROFILE% is expanded.">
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
            <Field label="Base goals" hint="Placed after -B for every mode.">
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
            desc="Custom mode (free-form args on the run screen) is always available."
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => edit((d) => void d.buildModes.push({ id: crypto.randomUUID(), name: "New mode", args: "", clean: true }))}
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
                <label className="field-label flex items-center gap-2">
                  <Switch
                    checked={m.clean}
                    onCheckedChange={(v) => edit((d) => void (d.buildModes.find((x) => x.id === m.id)!.clean = v))}
                  />
                  <span>Clean (drops "clean" from the base goals when off)</span>
                </label>
                {!m.clean && (
                  <div className="text-warning text-xs">Incremental build: faster, but stale classes can survive. Switch it back on if results look wrong.</div>
                )}
                <div className="text-muted-foreground bg-secondary px-3 py-2.5 font-mono text-xs break-all">
                  {formatCommand(buildMavenArgs(draft, m.id, "")).replace(/$/, " <tier extraArgs>")}
                </div>
              </div>
            ))}
          </div>
        </>
      ),
    },
  ],
};

export const generalGroup: SettingsGroupDef = {
  id: "general",
  label: "General",
  sections: [
    {
      id: "notifications",
      label: "Notifications",
      render: ({ draft, edit }) => (
        <>
          <SectionHead title="Notifications" desc="Desktop notifications for finished runs." />
          <div className="bg-card space-y-4 border p-5">
            <label className="field-label flex items-center gap-2">
              <Switch checked={draft.notifyOnFinish} onCheckedChange={(v) => edit((d) => void (d.notifyOnFinish = v))} />
              <span>Notify when a run finishes (only while the window is not focused)</span>
            </label>
            <Field label="Style" hint="Themed is a small OMS Forge popup at the bottom right. Windows uses the system toast. Off shows nothing." className="max-w-64">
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
          <SectionHead title="IDE" desc='Used by "Open" on a failed test (and its stack trace lines) to jump to the source line.' />
          <div className="bg-card border p-5">
            <Field
              label="IDE"
              hint="Started by name from PATH: code.cmd (VS Code) or idea64.exe (IntelliJ). If it cannot start, the file:line is copied to the clipboard instead."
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
          <SectionHead title="Run history" desc="How many past runs are kept on disk." />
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
