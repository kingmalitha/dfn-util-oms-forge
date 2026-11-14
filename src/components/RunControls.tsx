import { Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CUSTOM_MODE, type BuildMode } from "@/lib/maven";
import type { TierSelection } from "@/lib/runner";
import type { BuildModeConfig, TierKey } from "@/lib/settings";

interface Props {
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  modes: BuildModeConfig[];
  mode: BuildMode;
  /** Resolved full command per tier for the current mode. */
  previews: Record<TierKey, string>;
  selectedTiers: readonly TierKey[];
  onMode: (m: BuildMode) => void;
  customArgs: string;
  onCustomArgs: (s: string) => void;
  selection: TierSelection;
  onSelection: (s: TierSelection) => void;
  continueOnFailure: boolean;
  onContinueOnFailure: (v: boolean) => void;
  running: boolean;
  onStart: () => void;
  onStop: () => void;
}

export function RunControls(p: Props) {
  const selValue = p.selection.kind === "all" ? "all" : `${p.selection.kind}:${p.selection.tier}`;
  const onSel = (v: string) => {
    if (v === "all") return p.onSelection({ kind: "all" });
    const [kind, tier] = v.split(":") as ["from" | "single", TierKey];
    p.onSelection({ kind, tier });
  };
  return (
    <div className="bg-card flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border p-3 shadow-sm">
      <div className="flex flex-col gap-1">
        <span id="mode-label" className="text-muted-foreground text-[11px] font-medium">
          Build mode
        </span>
        <Tabs value={p.mode} onValueChange={p.onMode}>
          <TabsList aria-labelledby="mode-label">
            {p.modes.map((m) => (
              <TabsTrigger key={m.id} value={m.id} disabled={p.running} title={m.args || "No extra arguments"}>
                {m.name || "(unnamed)"}
              </TabsTrigger>
            ))}
            <TabsTrigger value={CUSTOM_MODE} disabled={p.running} title="Your own Maven arguments">
              Custom
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {p.mode === CUSTOM_MODE && (
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <label htmlFor="custom-args" className="text-muted-foreground text-[11px] font-medium">
            Maven arguments (added after the mode arguments)
          </label>
          <Input
            id="custom-args"
            value={p.customArgs}
            onChange={(e) => p.onCustomArgs(e.target.value)}
            disabled={p.running}
            placeholder="-DskipTests -Pfoo"
            className="h-8 font-mono text-xs"
          />
        </div>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-[11px] font-medium">Tiers</span>
        <Select value={selValue} onValueChange={onSel} disabled={p.running}>
          <SelectTrigger aria-label="Tiers to build" className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All tiers</SelectItem>
            {p.tierKeys.map((k) => (
              <SelectItem key={`from:${k}`} value={`from:${k}`}>
                From {p.tierLabels[k]}
              </SelectItem>
            ))}
            {p.tierKeys.map((k) => (
              <SelectItem key={`single:${k}`} value={`single:${k}`}>
                Only {p.tierLabels[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <label className="flex items-center gap-2 self-end pb-1 text-sm">
        <Switch checked={p.continueOnFailure} disabled={p.running} onCheckedChange={p.onContinueOnFailure} />
        <span className="text-muted-foreground">Continue after a failed tier</span>
      </label>

      <div className="ml-auto self-end">
        {p.running ? (
          <Button variant="destructive" className="h-10 min-w-32 px-6 text-sm font-semibold" onClick={p.onStop}>
            <Square className="fill-current" /> Stop
          </Button>
        ) : (
          <Button className="h-10 min-w-32 px-6 text-sm font-semibold" onClick={p.onStart}>
            <Play className="fill-current" /> Run build
          </Button>
        )}
      </div>

      <div className="flex basis-full flex-col gap-1">
        <span className="text-muted-foreground text-[11px] font-medium">Command (per tier, run in the tier folder)</span>
        <div className="bg-secondary/40 space-y-0.5 rounded-md border px-2.5 py-1.5 font-mono text-xs break-all select-text">
          {(p.selectedTiers.length ? p.selectedTiers : p.tierKeys).map((k) => (
            <div key={k} className="flex gap-2">
              <span className="text-muted-foreground w-16 shrink-0 font-semibold">{k.toUpperCase()}</span>
              <span>{p.previews[k]}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
