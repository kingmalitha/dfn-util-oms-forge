import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { GIT_ACTIONS } from "@/lib/gitCommands";
import { Overridable, SectionHead, type SettingsGroupDef } from "./shared";

export const gitGroup: SettingsGroupDef = {
  id: "git",
  label: "Git",
  sections: [
    {
      id: "commands",
      label: "Commands",
      render: ({ draft, edit }) => {
        const toggle = (id: string, allowed: boolean) =>
          edit((d) => {
            const rest = d.git.blocked.filter((x) => x !== id);
            d.git.blocked = allowed ? rest : [...rest, id];
          });
        return (
          <>
            <SectionHead
              title="Git commands"
              desc="Every git command OMS Forge can run. A blocked command cannot run anywhere in the app; the places that use it show a note instead. Write commands are blocked by default. OMS Forge never fetches."
            />
            <div className="bg-card border">
              {GIT_ACTIONS.map((a) => {
                const allowed = !a.planned && !draft.git.blocked.includes(a.id);
                return (
                  <div key={a.id} className="grid grid-cols-[1fr_auto] items-center gap-4 border-b p-4 last:border-b-0">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-sm">{a.label}</span>
                        <Badge variant={a.kind === "write" ? "warning" : "neutral"}>{a.kind}</Badge>
                        {a.planned && <Badge variant="neutral">Not available</Badge>}
                      </div>
                      <div className="font-mono text-xs break-all">git {a.args}</div>
                      <div className="text-muted-foreground text-xs">
                        {a.description} Used by: {a.usedBy}.
                      </div>
                    </div>
                    <label className="flex items-center gap-2">
                      <span className="field-label">Allowed</span>
                      <Switch
                        checked={allowed}
                        disabled={a.planned}
                        aria-label={`Allow git ${a.args}`}
                        onCheckedChange={(v) => toggle(a.id, v)}
                      />
                    </label>
                  </div>
                );
              })}
            </div>
          </>
        );
      },
    },
    {
      id: "trace",
      label: "Trace",
      render: ({ rec }) => (
        <>
          <SectionHead title="Trace" desc="The Trace page checks a change against these branches in every tier repo." />
          <div className="bg-card space-y-4 border p-5">
            <h3 className="panel-title">{rec ? rec.name || "(unnamed)" : "Defaults"}</h3>
            <Overridable<string[]>
              path="traceBranchPatterns"
              label="Branch patterns"
              hint="Comma separated; * matches any text. Matched against short branch names, local and origin (for example development, hotfix/*)."
            >
              {(v, set) => <PatternsInput value={v} onChange={set} />}
            </Overridable>
          </div>
        </>
      ),
    },
  ],
};

/** Comma separated list editor that keeps the raw text while typing. */
function PatternsInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(", "));
  const parse = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  useEffect(() => {
    if (parse(text).join("\n") !== value.join("\n")) setText(value.join(", "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <Input
      value={text}
      className="font-mono text-xs"
      placeholder="main, develop*, release/*"
      onChange={(e) => {
        setText(e.target.value);
        onChange(parse(e.target.value));
      }}
    />
  );
}
