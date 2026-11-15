import { useEffect, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listLocalBranches } from "@/lib/git";
import { resolveDestination } from "@/lib/release";
import { EVIDENCE_FORMATS, TIER_KEYS, defaultRelease, tierRole, type EvidenceFormat, type ReleaseStep, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { Field, FileInput, Overridable, PathInput, SectionHead, useSettingsCtx, type SettingsGroupDef } from "./shared";
import { TemplateMappingEditor, VariablesEditor } from "./TemplateMapping";

const BRANCH_PREF = /^(main|master|develop|development|release)/i;

/** Local branches of a tier folder (read-only git), the usual main-branch names first. */
function useLocalBranches(path: string): string[] {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    setList([]);
    if (!path.trim()) return;
    void listLocalBranches(path).then(
      (l) => alive && setList([...l.filter((b) => BRANCH_PREF.test(b)), ...l.filter((b) => !BRANCH_PREF.test(b))]),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [path]);
  return list;
}

/** Main branch field: free text plus a dropdown of the tier folder's local branches (when the workspace has a folder). */
function MainBranchInput({ tier, value, onChange }: { tier: TierKey; value: string; onChange: (v: string) => void }) {
  const { rec } = useSettingsCtx();
  const branches = useLocalBranches(rec?.tiers[tier].path ?? "");
  return (
    <div className="flex items-center gap-1.5">
      <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono text-xs" placeholder="development" />
      {branches.length > 0 && (
        <Select value="" onValueChange={onChange}>
          <SelectTrigger className="w-24 shrink-0 text-xs" aria-label={`${tierRole(tier)} local branches`}>
            <SelectValue placeholder="Branches" />
          </SelectTrigger>
          <SelectContent>
            {branches.map((b) => (
              <SelectItem key={b} value={b} className="font-mono text-xs">
                {b}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

/** Heading of a card: the workspace in scope, or the defaults. */
function ScopeHead({ suffix, children }: { suffix: string; children?: ReactNode }) {
  const { rec } = useSettingsCtx();
  return (
    <div className="flex items-center justify-between gap-4">
      <h3 className="panel-title">{`${rec ? rec.name || "(unnamed)" : "Defaults"}: ${suffix}`}</h3>
      {children}
    </div>
  );
}

function StepsEditor() {
  const { draft, rec, edit, setProfile } = useSettingsCtx();
  // The destination is kept: it is a machine path, not part of the release recipe.
  const resetAll = () => {
    if (rec) {
      setProfile(rec.id, (x) => {
        const dest = x.overrides.release?.destination;
        delete x.overrides.release;
        if (dest !== undefined) x.overrides.release = { destination: dest };
      });
    } else {
      edit((d) => void (d.defaults.release = { ...defaultRelease(), destination: d.defaults.release.destination }));
    }
  };
  return (
    <Overridable<ReleaseStep[]> path="release.steps" label="Release steps">
      {(steps, set) => {
        const moveStep = (i: number, d: -1 | 1) => {
          const j = i + d;
          if (j < 0 || j >= steps.length) return;
          const n = [...steps];
          [n[i], n[j]] = [n[j], n[i]];
          set(n);
        };
        const patch = (i: number, p: Partial<ReleaseStep>) => set(steps.map((s, x) => (x === i ? { ...s, ...p } : s)));
        return (
          <div className="space-y-2">
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => set([...steps, { id: crypto.randomUUID(), tier: "custom", modeId: draft.buildModes[0]?.id ?? "" }])}
              >
                <Plus /> Add step
              </Button>
              <Button
                size="sm"
                variant="ghost"
                title={rec ? "Removes every release override of this workspace except the destination folder" : "Resets all release defaults except the destination folder"}
                onClick={resetAll}
              >
                {rec ? "Reset release to defaults" : "Reset release to factory values"}
              </Button>
            </div>
            {steps.length === 0 && <div className="text-warning text-xs">No steps: a release needs at least one.</div>}
            {steps.map((s, i) => {
              const known = draft.buildModes.some((m) => m.id === s.modeId);
              return (
                <div key={s.id} className="grid grid-cols-[2rem_9rem_1fr_auto_auto_auto] items-center gap-2">
                  <span className="text-muted-foreground text-xs tabular-nums">{i + 1}</span>
                  <Select value={s.tier} onValueChange={(v) => patch(i, { tier: v as TierKey })}>
                    <SelectTrigger className="w-full" aria-label={`Step ${i + 1} tier`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TIER_KEYS.map((k) => (
                        <SelectItem key={k} value={k}>
                          {tierRole(k)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={s.modeId} onValueChange={(v) => patch(i, { modeId: v })}>
                    <SelectTrigger className={cn("w-full", !known && "border-danger")} aria-label={`Step ${i + 1} mode`}>
                      <SelectValue placeholder="Choose a mode" />
                    </SelectTrigger>
                    <SelectContent>
                      {!known && s.modeId && <SelectItem value={s.modeId}>{`${s.modeId} (missing)`}</SelectItem>}
                      {draft.buildModes.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name || "(unnamed)"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button size="icon" variant="ghost" aria-label="Move up" title="Move up" disabled={i === 0} onClick={() => moveStep(i, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button size="icon" variant="ghost" aria-label="Move down" title="Move down" disabled={i === steps.length - 1} onClick={() => moveStep(i, 1)}>
                    <ArrowDown />
                  </Button>
                  <Button size="icon" variant="ghost" aria-label="Remove step" title="Remove step" onClick={() => set(steps.filter((_, x) => x !== i))}>
                    <Trash2 />
                  </Button>
                </div>
              );
            })}
          </div>
        );
      }}
    </Overridable>
  );
}

export const releaseGroup: SettingsGroupDef = {
  id: "release",
  label: "Release",
  sections: [
    {
      id: "steps",
      label: "Steps",
      render: () => (
        <>
          <SectionHead
            title="Steps"
            desc="What a release does: the steps (a tier built with a build mode, in order). A release always builds with clean on, no module filter, no skipped packaging and no -T; tier extra args and the offline setting still apply."
          />
          <div className="bg-card space-y-4 border p-5">
            <ScopeHead suffix="release" />
            <StepsEditor />
          </div>
        </>
      ),
    },
    {
      id: "artifact",
      label: "Artifact",
      render: () => (
        <>
          <SectionHead title="Artifact" desc="The file a release delivers: the module that builds it and the pattern that finds it." />
          <div className="bg-card space-y-4 border p-5">
            <ScopeHead suffix="artifact" />
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[9rem_1fr_1fr]">
              <Overridable<TierKey> path="release.artifact.tier" label="Artifact tier">
                {(v, set) => (
                  <Select value={v} onValueChange={(x) => set(x as TierKey)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TIER_KEYS.map((k) => (
                        <SelectItem key={k} value={k}>
                          {tierRole(k)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Overridable>
              <Overridable<string> path="release.artifact.module" label="Artifact module" hint="Module folder inside the tier.">
                {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="CustomPackage" />}
              </Overridable>
              <Overridable<string>
                path="release.artifact.pattern"
                label="Artifact pattern"
                hint="Relative to the module; * and ? only in the file name. The newest match built in this release is delivered."
              >
                {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="target/*.ear" />}
              </Overridable>
            </div>
          </div>
        </>
      ),
    },
    {
      id: "destination",
      label: "Destination",
      render: ({ eff, rec }) => (
        <>
          <SectionHead
            title="Destination"
            desc="Where a release is delivered: <destination>\<label>\ holds the EAR, the release note (<label>.docx) and an evidence folder with the evidence documents and the step logs."
          />
          <div className="bg-card space-y-4 border p-5">
            <ScopeHead suffix="destination" />
            <Overridable<string>
              path="release.destination"
              label="Destination folder"
              hint="Choose it with the folder button: that grants OMS Forge write access to the folder (and below it), remembered across restarts."
            >
              {(v, set) => <PathInput recursive value={v} onChange={set} placeholder="Choose the release destination folder" />}
            </Overridable>
            <Overridable<string>
              path="release.pathTemplate"
              label="Destination path template"
              hint={`Tokens {dest} {label} {version} {date} {profile} {prop:Name} (a property of the artifact tier's root POM). Resolves to: ${eff.release.destination.trim() ? resolveDestination(eff.release, { label: "<label>", version: "<version>", profile: rec?.name || "<profile>" }) : "(set the destination first)"}`}
            >
              {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="{dest}\{label}\" />}
            </Overridable>
            <Overridable<string>
              path="release.labelTemplate"
              label="Release label template"
              hint="Prefills the release label in Create release (editable there). Tokens {version} {date} {profile} {prop:Name}, e.g. {prop:CustomOMS_V_Prefix}{prop:Custom_V}."
            >
              {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="{version}" />}
            </Overridable>
          </div>
        </>
      ),
    },
    {
      id: "evidence",
      label: "Evidence / Templates",
      render: () => (
        <>
          <SectionHead title="Evidence / Templates" desc="The evidence document written with each release, and the Word template of the release note." />
          <div className="bg-card space-y-4 border p-5">
            <ScopeHead suffix="evidence" />
            <Overridable<EvidenceFormat[]> path="release.formats" label="Evidence format">
              {(formats, set) => (
                <div className="flex flex-wrap items-center gap-5">
                  {EVIDENCE_FORMATS.map((f) => (
                    <label key={f} className="flex items-center gap-2 text-xs uppercase">
                      <input
                        type="checkbox"
                        className="accent-foreground size-3.5"
                        checked={formats.includes(f)}
                        onChange={(e) => set(EVIDENCE_FORMATS.filter((y) => (y === f ? e.target.checked : formats.includes(y))))}
                      />
                      {f === "docx" ? "Word (.docx)" : "PDF"}
                    </label>
                  ))}
                  {formats.length === 0 && <span className="text-warning text-xs">Pick at least one.</span>}
                </div>
              )}
            </Overridable>
            <Overridable<string>
              path="release.note.templatePath"
              label="Release note template (.docx)"
              hint="Empty uses the built-in template. A custom template is a Word document with docxtemplater placeholders: {label} {lastLabel} {client} {baseline} {branch} {coreVersion} {countryVersion}, and the row loops {#history}{date} {version} {description} {author}{/history}, {#newFeatures}, {#changed}, {#removed}, {#defects} (each {reference} {description}{/...})."
            >
              {(v, set) => <FileInput value={v} onChange={set} placeholder="Built-in template" extensions={["docx"]} />}
            </Overridable>
          </div>
        </>
      ),
    },
    {
      id: "branches",
      label: "Branches",
      render: () => (
        <>
          <SectionHead
            title="Branches"
            desc="A MAIN release needs every tier on its main release branch. A HOTFIX release lets you pick a branch per tier from the local branches, filtered by a pattern. OMS Forge never fetches; it can switch to an existing local branch if you allow checkout in Settings > Git."
          />
          <div className="bg-card space-y-4 border p-5">
            <ScopeHead suffix="branches" />
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {TIER_KEYS.map((k) => (
                <Overridable<string> key={k} path={`release.mainBranch.${k}`} label={`${tierRole(k)} main release branch`}>
                  {(v, set) => <MainBranchInput tier={k} value={v} onChange={set} />}
                </Overridable>
              ))}
            </div>
            <Overridable<string>
              path="release.hotfixPattern"
              label="Hotfix branch pattern"
              hint="A glob (* and ?) that filters the branch list of a HOTFIX release. Empty lists every local branch."
            >
              {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="*-hotfix" />}
            </Overridable>
          </div>
        </>
      ),
    },
    {
      id: "note",
      label: "Release note",
      render: ({ draft, edit }) => (
        <>
          <SectionHead
            title="Release note"
            desc="How the commit messages (TYPE | JIRA-ID | Title | AREA | ...) become the rows of the release note, and who is named in the revision history."
          />
          <div className="space-y-4">
            <div className="bg-card space-y-4 border p-5">
              <h3 className="panel-title">Revision history</h3>
              <Field label="Release author" hint="Written into the revision history of every release note; asked for in Create release when empty. Applies to every workspace.">
                <Input value={draft.releaseAuthor} onChange={(e) => edit((d) => void (d.releaseAuthor = e.target.value))} placeholder="Your name" />
              </Field>
            </div>
            <div className="bg-card space-y-4 border p-5">
              <ScopeHead suffix="release note" />
              <Overridable<string>
                path="release.note.typeMap"
                label="Type mapping"
                hint="Commit type = note type (NEW, CHG, BUG or REMOVED), comma separated. A commit type that is not listed goes to the unparsed commits."
              >
                {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="BUG=BUG, FIX=BUG, NEW=NEW, CHG=CHG" />}
              </Overridable>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Overridable<string> path="release.note.excludedTypes" label="Excluded commit types" hint="Left out of the note (merge commits are always left out).">
                  {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="TEST, REL" />}
                </Overridable>
                <Overridable<string> path="release.note.typePriority" label="Type priority" hint="When the commits of one JIRA ID disagree, the first type listed wins.">
                  {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" placeholder="NEW, CHG, BUG" />}
                </Overridable>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Overridable<string> path="release.note.coreLabelTemplate" label="Core build environment line" hint="Tokens {version} and {prop:Name} of the Core root POM.">
                  {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" />}
                </Overridable>
                <Overridable<string> path="release.note.countryLabelTemplate" label="Country build environment line" hint="Tokens {version} and {prop:Name} of the Country root POM.">
                  {(v, set) => <Input value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" />}
                </Overridable>
              </div>
            </div>
            <div className="bg-card space-y-4 border p-5">
              <ScopeHead suffix="variables" />
              <VariablesEditor />
            </div>
            <div className="bg-card space-y-4 border p-5">
              <ScopeHead suffix="template mapping" />
              <TemplateMappingEditor />
            </div>
          </div>
        </>
      ),
    },
  ],
};
