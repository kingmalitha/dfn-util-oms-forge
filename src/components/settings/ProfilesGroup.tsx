import { Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { TIER_KEYS, basename, tierRole } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { Field, Overridable, PathInput, SectionHead, useSettingsCtx, type SettingsGroupDef } from "./shared";

/** Shown in the defaults scope where a section only has workspace-specific content. */
function ScopeNote({ children }: { children: string }) {
  return <p className="text-muted-foreground border border-dashed border-[#262626] p-3 text-xs">{children}</p>;
}

/** The scope in words, for section descriptions. */
function ScopeTitle({ prefix }: { prefix: string }) {
  const { rec } = useSettingsCtx();
  return <h3 className="panel-title">{`${prefix}: ${rec ? rec.name || "(unnamed)" : "defaults for every workspace"}`}</h3>;
}

function JdkField() {
  const { draft } = useSettingsCtx();
  return (
    <Overridable<string> path="jdkId" label="JDK" className="max-w-xs">
      {(v, set) => (
        <Select value={v} onValueChange={set}>
          <SelectTrigger className="w-full">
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
      )}
    </Overridable>
  );
}

function TiersEditor() {
  const { rec, setProfile } = useSettingsCtx();
  return (
    <div className="bg-card space-y-4 border p-5">
      <ScopeTitle prefix="Tiers" />
      {!rec && <ScopeNote>Folders and labels belong to a workspace: pick one in the scope switch at the top to set them. Here you set the extra Maven args every workspace starts from.</ScopeNote>}
      {TIER_KEYS.map((k) => (
        <div key={k} className={cn("grid grid-cols-1 gap-3", rec && "lg:grid-cols-[1.6fr_1fr_1fr]")}>
          {rec && (
            <>
              <Field label={`${tierRole(k)} folder`}>
                <PathInput
                  value={rec.tiers[k].path}
                  onChange={(v) => setProfile(rec.id, (x) => void (x.tiers[k].path = v))}
                  placeholder="Choose the Maven project folder"
                />
              </Field>
              <Field label="Label">
                <Input
                  value={rec.tiers[k].label}
                  placeholder={basename(rec.tiers[k].path) || "Optional label"}
                  onChange={(e) => setProfile(rec.id, (x) => void (x.tiers[k].label = e.target.value))}
                />
              </Field>
            </>
          )}
          <Overridable<string> path={`tiers.${k}.extraArgs`} label={`${tierRole(k)} extra Maven args`}>
            {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="-DforkCount=0" />}
          </Overridable>
        </div>
      ))}
    </div>
  );
}

export const profilesGroup: SettingsGroupDef = {
  id: "profiles",
  label: "Workspaces",
  sections: [
    {
      id: "general",
      label: "Workspaces",
      render: ({ draft, edit, setProfile, removeProfile, scope, setScope, openWizard }) => (
        <>
          <SectionHead
            title="Workspaces"
            desc="A workspace is a name and the three tier folders (built in this order). Everything else comes from the defaults; switch the scope at the top to the DEFAULTS or to a workspace to edit them. A workspace only stores the fields it overrides."
            action={
              <Button size="sm" variant="outline" onClick={openWizard}>
                <Plus /> Add workspace
              </Button>
            }
          />
          <div className="space-y-4">
            {draft.profiles.map((p) => {
              const active = draft.activeProfileId === p.id;
              const count = countLeaves(p.overrides);
              return (
                <div key={p.id} className={cn("bg-card border p-5", active && "border-foreground/40")}>
                  <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_auto_auto_auto_auto]">
                    <Field label="Workspace name" hint={count === 0 ? "No overrides: uses the defaults." : `${count} overridden field${count === 1 ? "" : "s"}.`}>
                      <Input value={p.name} onChange={(e) => setProfile(p.id, (x) => void (x.name = e.target.value))} />
                    </Field>
                    <Button variant={scope === p.id ? "secondary" : "outline"} disabled={scope === p.id} onClick={() => setScope(p.id)}>
                      <SlidersHorizontal /> {scope === p.id ? "Editing" : "Edit settings"}
                    </Button>
                    <Button
                      variant={active ? "secondary" : "outline"}
                      disabled={active}
                      onClick={() => edit((d) => void (d.activeProfileId = p.id))}
                    >
                      {active ? "Active workspace" : "Make active"}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={count === 0}
                      title="Remove every override of this workspace"
                      onClick={() => setProfile(p.id, (x) => void (x.overrides = {}))}
                    >
                      Clear overrides
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Delete workspace"
                      title={draft.profiles.length <= 1 ? "At least one workspace is required" : "Delete workspace"}
                      disabled={draft.profiles.length <= 1}
                      onClick={() => removeProfile(p.id)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ),
    },
    {
      id: "jdk",
      label: "JDK",
      render: () => (
        <>
          <SectionHead title="JDK" desc="The JDK a build uses, picked from the JDK list (Settings > JDKs)." />
          <div className="bg-card space-y-4 border p-5">
            <ScopeTitle prefix="JDK" />
            <JdkField />
          </div>
        </>
      ),
    },
    {
      id: "tiers",
      label: "Tier folders",
      render: () => (
        <>
          <SectionHead title="Tier folders" desc="The Maven project folder of each tier, an optional label, and extra Maven args appended to every build of that tier." />
          <TiersEditor />
        </>
      ),
    },
    {
      id: "versions",
      label: "Versions & Git",
      render: () => (
        <>
          <SectionHead title="Versions & Git" desc="Where the version check reads each tier's versions in the pom, and the branches used for the ahead/behind check." />
          <div className="bg-card border p-5">
            <div className="mb-3 flex items-center justify-between gap-4">
              <ScopeTitle prefix="Versions" />
              <Overridable<boolean> path="versionCheck.enabled" label="Check versions">
                {(v, set) => <Switch checked={v} onCheckedChange={set} />}
              </Overridable>
            </div>
            <Separator className="mb-4" />
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Overridable<string> path="versionCheck.ownVersionPath" label="Own version path" hint="In each tier's root pom.xml.">
                {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="project/version" />}
              </Overridable>
              <Overridable<string> path="versionCheck.parentVersionPath" label="Parent version path" hint="Compared with the lower tier's own version.">
                {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="project/parent/version" />}
              </Overridable>
              <Overridable<string> path="versionCheck.parentArtifactPath" label="Parent artifact path" hint="Names the lower tier's artifact (its groupId is the sibling element).">
                {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="project/parent/artifactId" />}
              </Overridable>
              <Overridable<string> path="baseBranch" label="Base branch" hint="Ahead/behind uses origin/<branch> from the last fetch; nothing is fetched.">
                {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="development" />}
              </Overridable>
              {TIER_KEYS.map((k) => (
                <Overridable<string> key={k} path={`tiers.${k}.baseBranch`} label={`${tierRole(k)} base branch override`}>
                  {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="Same as the base branch" />}
                </Overridable>
              ))}
            </div>
          </div>
        </>
      ),
    },
  ],
};

/** Number of overridden fields (leaves; arrays count as one). */
function countLeaves(v: unknown): number {
  if (typeof v === "object" && v !== null && !Array.isArray(v)) return Object.values(v).reduce<number>((n, x) => n + countLeaves(x), 0);
  return 1;
}
