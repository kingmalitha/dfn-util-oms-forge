import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { GIT_ACTIONS } from "@/lib/gitCommands";
import { SectionHead, type SettingsGroupDef } from "./shared";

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
              desc="Every git command OMS Forge can run. A blocked command cannot run anywhere in the app; the places that use it show a note instead. Write commands (switch branch, fetch origin) are blocked by default."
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
  ],
};
