import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TIER_KEYS } from "@/lib/settings";
import { Field, SectionHead, ThreadsField, mavenOptsSuggestions, type SettingsGroupDef } from "./shared";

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
          />
          <div className="bg-card space-y-4 border p-5">
            <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-[10rem_12rem_1fr]">
              <Field label="Logical CPUs">
                <Input readOnly value={navigator.hardwareConcurrency || "?"} className="font-mono text-xs" />
              </Field>
              <Field label="RAM (GB)">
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
          <SectionHead title="Threads" />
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
  ],
};
