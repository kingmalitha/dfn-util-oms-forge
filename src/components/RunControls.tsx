import { Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BUILD_MODES, type BuildMode } from "@/lib/maven";
import type { TierSelection } from "@/lib/runner";
import type { TierKey } from "@/lib/settings";

const MODE_LABEL: Record<BuildMode, string> = { fast: "Fast", unit: "Unit", it: "IT", custom: "Custom" };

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

const selectClass =
  "bg-background border-input h-8 rounded-md border px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function RunControls(p: Props) {
  const selValue = p.selection.kind === "all" ? "all" : `${p.selection.kind}:${p.selection.tier}`;
  const onSel = (v: string) => {
    if (v === "all") return p.onSelection({ kind: "all" });
    const [kind, tier] = v.split(":") as ["from" | "single", TierKey];
    p.onSelection({ kind, tier });
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex gap-1" role="group" aria-label="Build mode">
        {BUILD_MODES.map((m) => (
          <Button
            key={m}
            size="sm"
            variant={p.mode === m ? "secondary" : "ghost"}
            disabled={p.running}
            onClick={() => p.onMode(m)}
          >
            {MODE_LABEL[m]}
          </Button>
        ))}
      </div>
      {p.mode === "custom" && (
        <Input
          value={p.customArgs}
          onChange={(e) => p.onCustomArgs(e.target.value)}
          disabled={p.running}
          placeholder="e.g. -DskipTests -o -Pfoo"
          className="h-8 w-64 font-mono text-xs"
        />
      )}
      <select className={selectClass} value={selValue} disabled={p.running} onChange={(e) => onSel(e.target.value)}>
        <option value="all">All tiers</option>
        {p.tierKeys.map((k) => (
          <option key={`from:${k}`} value={`from:${k}`}>
            From {p.tierLabels[k]}
          </option>
        ))}
        {p.tierKeys.map((k) => (
          <option key={`single:${k}`} value={`single:${k}`}>
            Only {p.tierLabels[k]}
          </option>
        ))}
      </select>
      <label className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <input
          type="checkbox"
          checked={p.continueOnFailure}
          disabled={p.running}
          onChange={(e) => p.onContinueOnFailure(e.target.checked)}
        />
        Continue on failure
      </label>
      <div className="ml-auto">
        {p.running ? (
          <Button variant="destructive" size="sm" onClick={p.onStop}>
            <Square /> Stop
          </Button>
        ) : (
          <Button size="sm" onClick={p.onStart}>
            <Play /> Start
          </Button>
        )}
      </div>
    </div>
  );
}
