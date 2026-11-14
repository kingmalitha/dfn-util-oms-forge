import { Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BUILD_MODES, type BuildMode } from "@/lib/maven";
import type { TierSelection } from "@/lib/runner";
import type { TierKey } from "@/lib/settings";

const MODE_LABEL: Record<BuildMode, string> = { fast: "Fast", unit: "Unit", it: "IT", custom: "Custom" };
const MODE_HINT: Record<BuildMode, string> = {
  fast: "Skips tests (-DskipTests -o)",
  unit: "Runs unit tests (-o)",
  it: "Runs integration tests (-PIntegrationTestL1 -o)",
  custom: "Your own Maven arguments",
};

interface Props {
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  mode: BuildMode;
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
        <Tabs value={p.mode} onValueChange={(v) => p.onMode(v as BuildMode)}>
          <TabsList aria-labelledby="mode-label">
            {BUILD_MODES.map((m) => (
              <TabsTrigger key={m} value={m} disabled={p.running} title={MODE_HINT[m]}>
                {MODE_LABEL[m]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {p.mode === "custom" && (
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <label htmlFor="custom-args" className="text-muted-foreground text-[11px] font-medium">
            Maven arguments (after clean install)
          </label>
          <Input
            id="custom-args"
            value={p.customArgs}
            onChange={(e) => p.onCustomArgs(e.target.value)}
            disabled={p.running}
            placeholder="-DskipTests -o -Pfoo"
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
    </div>
  );
}
