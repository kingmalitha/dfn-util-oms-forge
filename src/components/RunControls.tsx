import { useState } from "react";
import { Play, Square } from "lucide-react";
import { ModuleSelect } from "@/components/ModuleSelect";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CUSTOM_MODE, type BuildMode } from "@/lib/maven";
import type { TierSelection } from "@/lib/runner";
import { tierRole, type BuildModeConfig, type TierKey } from "@/lib/settings";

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
  skipPackaging: boolean;
  onSkipPackaging: (v: boolean) => void;
  /** Configured skip modules per tier (what the switch leaves out). */
  skipModules: Record<TierKey, string[]>;
  /** Tier folders, for the module pickers. */
  tierPaths: Record<TierKey, string>;
  /** Modules picked per tier (empty: the whole tier). */
  moduleSel: Partial<Record<TierKey, string[]>>;
  onModules: (tier: TierKey, modules: string[]) => void;
  alsoMake: boolean;
  onAlsoMake: (v: boolean) => void;
  running: boolean;
  /** Tier currently building, for the stop confirmation. */
  runningTier?: TierKey;
  onStart: () => void;
  onStop: () => void;
}

export function RunControls(p: Props) {
  const [confirmStop, setConfirmStop] = useState(false);
  const skipTotal = p.selectedTiers.reduce((n, k) => n + p.skipModules[k].length, 0);
  const picked = p.selectedTiers.some((k) => (p.moduleSel[k] ?? []).length > 0);
  const modulesSummary = picked
    ? p.selectedTiers
        .map((k) => {
          const sel = p.moduleSel[k] ?? [];
          return `${tierRole(k)}: ${sel.length === 0 ? "All" : sel.length <= 2 ? sel.join(", ") : `${sel.length} modules`}`;
        })
        .join(" · ")
    : "All";
  const selValue = p.selection.kind === "all" ? "all" : `${p.selection.kind}:${p.selection.tier}`;
  const onSel = (v: string) => {
    if (v === "all") return p.onSelection({ kind: "all" });
    const [kind, tier] = v.split(":") as ["from" | "single", TierKey];
    p.onSelection({ kind, tier });
  };
  return (
    <div className="bg-card flex flex-wrap items-center gap-x-6 gap-y-4 border p-5">
      <div className="flex flex-col gap-1">
        <span id="mode-label" className="field-label">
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
          <label htmlFor="custom-args" className="field-label">
            Maven arguments (added after the mode arguments)
          </label>
          <Input
            id="custom-args"
            value={p.customArgs}
            onChange={(e) => p.onCustomArgs(e.target.value)}
            disabled={p.running}
            placeholder="-DskipTests -Pfoo"
            className="font-mono text-xs"
          />
        </div>
      )}

      <div className="flex flex-col gap-1">
        <span className="field-label">Tiers</span>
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
        <span className="field-label">Continue after a failed tier</span>
      </label>

      <label
        className="flex items-center gap-2 self-end pb-1 text-sm"
        title={
          skipTotal === 0
            ? "No skip modules are set for the selected tiers (Settings > Performance)"
            : "Leaves out: " + p.selectedTiers.map((k) => `${k.toUpperCase()}: ${p.skipModules[k].join(", ") || "-"}`).join(" | ")
        }
      >
        <Switch checked={p.skipPackaging} disabled={p.running || skipTotal === 0} onCheckedChange={p.onSkipPackaging} />
        <span className="field-label">Skip packaging</span>
        {p.skipPackaging && <span className="text-warning text-xs">No EAR/WAR is produced: not for deploy builds</span>}
        {p.skipPackaging && picked && <span className="text-muted-foreground text-xs">(not applied to tiers with picked modules)</span>}
      </label>

      <div className="ml-auto flex items-center gap-2 self-end">
        {p.running ? (
          <Button variant="destructive" className="h-10 min-w-40 px-6" onClick={() => setConfirmStop(true)}>
            <Square className="fill-current" /> Stop
          </Button>
        ) : (
          <Button className="h-10 min-w-40 px-6" onClick={p.onStart}>
            <Play className="fill-current" /> Run build
          </Button>
        )}
      </div>

      <Dialog open={confirmStop && p.running} onOpenChange={setConfirmStop}>
        <DialogContent className="max-w-md" showClose={false}>
          <DialogHeader>
            <DialogTitle>Stop the build?</DialogTitle>
            <DialogDescription>
              This kills the Maven process tree{p.runningTier ? ` for ${tierRole(p.runningTier)}` : ""}. Remaining tiers will be skipped.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmStop(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmStop(false);
                p.onStop();
              }}
            >
              <Square className="fill-current" /> Stop build
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Accordion type="single" collapsible className="basis-full">
        <AccordionItem value="modules">
          <AccordionTrigger>
            Modules
            <span className="text-foreground font-mono text-xs font-normal tracking-normal normal-case">{modulesSummary}</span>
          </AccordionTrigger>
          <AccordionContent>
            <div className="flex flex-wrap items-center gap-1.5">
              {p.selectedTiers.map((k) => (
                <ModuleSelect
                  key={k}
                  role={tierRole(k)}
                  path={p.tierPaths[k]}
                  selected={p.moduleSel[k] ?? []}
                  onChange={(v) => p.onModules(k, v)}
                  disabled={p.running}
                />
              ))}
              <label className="ml-2 flex items-center gap-2" title="Also build the modules the picked ones depend on (-am), within the tier. Lower tiers still come from ~/.m2.">
                <Switch checked={p.alsoMake} disabled={p.running || !picked} onCheckedChange={p.onAlsoMake} />
                <span className="field-label">Also make</span>
              </label>
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>

      <Accordion type="single" collapsible className="basis-full">
        <AccordionItem value="commands">
          <AccordionTrigger>
            Commands ({(p.selectedTiers.length ? p.selectedTiers : p.tierKeys).length})
          </AccordionTrigger>
          <AccordionContent>
            <div className="bg-secondary space-y-1 px-3 py-2.5 font-mono text-xs break-all select-text">
              {(p.selectedTiers.length ? p.selectedTiers : p.tierKeys).map((k) => (
                <div key={k} className="flex gap-2">
                  <span className="text-muted-foreground w-16 shrink-0 font-semibold">{k.toUpperCase()}</span>
                  <span>{p.previews[k]}</span>
                </div>
              ))}
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
