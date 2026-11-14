import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TIER_KEYS, tierRole } from "@/lib/settings";
import { Field, ModulePicker, Overridable, SectionHead, ThreadsField, mavenOptsSuggestions, type SettingsGroupDef } from "./shared";

export const performanceGroup: SettingsGroupDef = {
  id: "performance",
  label: "Performance",
  sections: [
    {
      id: "jvm",
      label: "Maven JVM",
      render: ({ draft, edit }) => (
        <>
          <SectionHead
            title="Maven JVM"
            desc="Optional speed-ups. Everything here is off by default, so builds run exactly as before until you turn something on."
          />
          <div className="bg-card space-y-4 border p-5">
            <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-[10rem_12rem_1fr]">
              <Field label="Logical CPUs" hint="Detected.">
                <Input readOnly value={navigator.hardwareConcurrency || "?"} className="font-mono text-xs" />
              </Field>
              <Field label="RAM (GB)" hint="Not detectable here; type it for the suggestions.">
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={draft.ramGb || ""}
                  placeholder="e.g. 16"
                  onChange={(e) => edit((d) => void (d.ramGb = Math.max(0, Math.floor(Number(e.target.value)) || 0)))}
                />
              </Field>
              <div className="flex flex-wrap items-center gap-2 pb-5">
                <span className="field-label">Suggestions</span>
                {mavenOptsSuggestions(draft.ramGb).map((s) => (
                  <Button key={s} size="sm" variant="outline" className="font-mono text-xs" onClick={() => edit((d) => void (d.mavenOpts = s))}>
                    {s}
                  </Button>
                ))}
              </div>
            </div>
            <Field
              label="MAVEN_OPTS"
              hint="Set as the MAVEN_OPTS environment variable for every build; empty leaves it unset. Matters most for Country, whose tests run inside Maven's JVM (-DforkCount=0)."
            >
              <Input
                value={draft.mavenOpts}
                onChange={(e) => edit((d) => void (d.mavenOpts = e.target.value))}
                className="font-mono text-xs"
                placeholder="-Xmx4g -XX:+UseParallelGC"
              />
            </Field>
          </div>
        </>
      ),
    },
    {
      id: "threads",
      label: "Threads",
      render: ({ rec }) => (
        <>
          <SectionHead title="Threads" desc="Parallel module builds (-T) per tier. Experimental: off by default." />
          <div className="bg-card space-y-4 border p-5">
            <h3 className="panel-title">{rec ? rec.name || "(unnamed)" : "Defaults"}: per tier</h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {TIER_KEYS.map((k) => (
                <ThreadsField key={k} tier={k} />
              ))}
            </div>
          </div>
        </>
      ),
    },
    {
      id: "skip",
      label: "Skip modules",
      render: ({ draft, rec }) => {
        // The defaults scope has no folders: list the modules of the active workspace.
        const source = rec ?? draft.profiles.find((p) => p.id === draft.activeProfileId) ?? draft.profiles[0];
        return (
          <>
            <SectionHead
              title="Skip modules"
              desc="Modules left out of the build when Skip packaging is on (run screen)."
            />
            <div className="bg-card space-y-4 border p-5">
              <h3 className="panel-title">{rec ? rec.name || "(unnamed)" : "Defaults"}: per tier</h3>
              {!rec && <div className="text-muted-foreground text-xs">Modules are listed from the folders of {source.name || "(unnamed)"}.</div>}
              {TIER_KEYS.map((k) => (
                <Overridable<string[]>
                  key={k}
                  path={`tiers.${k}.skipModules`}
                  label={`${tierRole(k)} skip modules`}
                  hint="Left out with -pl !A,!B when Skip packaging is on (run screen). No EAR/WAR is produced then, so not for deploy builds."
                >
                  {(v, set) => <ModulePicker path={source.tiers[k].path} selected={v} onChange={set} />}
                </Overridable>
              ))}
            </div>
          </>
        );
      },
    },
  ],
};
