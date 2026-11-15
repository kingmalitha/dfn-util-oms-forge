import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Play, Square } from "lucide-react";
import { SmartBuildPanel } from "@/components/SmartBuildPanel";
import { ModuleSelect } from "@/components/ModuleSelect";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CUSTOM_MODE, type BuildMode } from "@/lib/maven";
import type { TierSelection } from "@/lib/runner";
import { tierRole, type BuildModeConfig, type Profile, type TierKey } from "@/lib/settings";
import { Hint } from "@/components/Hint";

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
  /** Profile for the embedded Smart build section. */
  profile: Profile;
  /** Smart build Apply: preselect tiers and modules. Never starts a build. */
  onSmartApply: (selection: TierSelection, modules: Partial<Record<TierKey, string[]>>) => void;
}

const GROUP_RING = "focus-within:ring-1 focus-within:ring-foreground/40";

export function RunControls(p: Props) {
  const [confirmStop, setConfirmStop] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const runRef = useRef<HTMLButtonElement>(null);
  const focusGroup = (g: "mode" | "tiers" | "run" | "custom") => {
    const root = cardRef.current;
    if (!root) return;
    const el =
      g === "run"
        ? runRef.current
        : g === "custom"
          ? root.querySelector<HTMLElement>("#custom-args")
          : root.querySelector<HTMLElement>('[data-kgroup="' + g + '"] [role="tab"][data-state="active"]');
    el?.focus();
  };
  // Wizard flow: Enter moves mode -> tiers -> run; Shift+Enter or Escape goes back. Inputs and dialogs are left alone.
  const onCardKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (p.running || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key !== "Enter" && e.key !== "Escape") return;
    const t = e.target as HTMLElement;
    if (!e.currentTarget.contains(t) || t.closest('[role="dialog"]')) return; // portal events (dialogs) bubble through React
    const back = e.key === "Escape" || e.shiftKey;
    if (t.id === "custom-args") {
      e.preventDefault();
      focusGroup(back ? "mode" : "tiers");
      return;
    }
    if (t.closest("input, textarea, select")) return;
    const g = t.closest<HTMLElement>("[data-kgroup]")?.dataset.kgroup ?? (t === runRef.current ? "run" : "");
    if (g === "mode" && !back) {
      e.preventDefault();
      focusGroup(p.mode === CUSTOM_MODE ? "custom" : "tiers");
    } else if (g === "tiers") {
      e.preventDefault();
      focusGroup(back ? (p.mode === CUSTOM_MODE ? "custom" : "mode") : "run");
    } else if (g === "run" && back) {
      e.preventDefault();
      focusGroup("tiers");
    }
  };
  // Start on the selected Build mode tab when the page opens.
  useEffect(() => {
    if (!p.running) focusGroup("mode");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const skipTotal = p.selectedTiers.reduce((n, k) => n + p.skipModules[k].length, 0);
  const picked = p.selectedTiers.some((k) => (p.moduleSel[k] ?? []).length > 0);
  const modulesSummary = picked
    ? p.selectedTiers
        .map((k) => {
          const sel = p.moduleSel[k] ?? [];
          return `${tierRole(k)}: ${sel.length === 0 ? "All" : sel.length <= 2 && sel.every((n) => n.length <= 40) ? sel.join(", ") : `${sel.length} module${sel.length === 1 ? "" : "s"}`}`;
        })
        .join(" · ")
    : "All";
  // Generic tier picker: ALL, FROM <middle tiers>, then each tier alone. "From first" is ALL and "from last" is that tier alone.
  const keys = p.tierKeys;
  const tierOptions = [
    { value: "all", label: "All", title: "All tiers" },
    ...keys.slice(1, -1).map((k) => ({ value: `from:${k}`, label: `${tierRole(k)} →`, title: `From ${tierRole(k)} (${p.tierLabels[k]}) onwards` })),
    ...keys.map((k) => ({ value: `single:${k}`, label: tierRole(k), title: `Only ${tierRole(k)} (${p.tierLabels[k]})` })),
  ].map((o, i) => ({ ...o, key: String(i + 1) }));
  const rawSel = p.selection.kind === "all" ? "all" : `${p.selection.kind}:${p.selection.tier}`;
  const selValue =
    p.selection.kind === "from" && p.selection.tier === keys[0]
      ? "all"
      : p.selection.kind === "from" && p.selection.tier === keys[keys.length - 1]
        ? `single:${p.selection.tier}`
        : rawSel;
  const onSel = (v: string) => {
    if (v === "all") return p.onSelection({ kind: "all" });
    const [kind, tier] = v.split(":") as ["from" | "single", TierKey];
    p.onSelection({ kind, tier });
  };
  useEffect(() => {
    // Alt+1..n picks a tier option (matches the order of the buttons).
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || p.running) return;
      const o = tierOptions.find((x) => x.key === e.key);
      if (!o) return;
      e.preventDefault();
      onSel(o.value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="flex flex-col gap-4">
    <div className="bg-card border">
      <SmartBuildPanel profile={p.profile} running={p.running} currentTiers={p.selectedTiers} onApply={p.onSmartApply} />
    </div>
    <div ref={cardRef} onKeyDown={onCardKey} className="bg-card group/card border">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4 p-5">
      <div className="flex flex-col gap-1">
        <span id="mode-label" className="field-label">
          Build mode
        </span>
        <Tabs value={p.mode} onValueChange={p.onMode} activationMode="automatic">
          <TabsList aria-labelledby="mode-label" data-kgroup="mode" className={GROUP_RING}>
            {p.modes.map((m) => (
              <Hint key={m.id} label={m.args || "No extra arguments"}>
                <TabsTrigger value={m.id} disabled={p.running} className="max-w-48 truncate">
                  {m.name || "(unnamed)"}
                </TabsTrigger>
              </Hint>
            ))}
            <Hint label="Your own Maven arguments">
              <TabsTrigger value={CUSTOM_MODE} disabled={p.running}>
                Custom
              </TabsTrigger>
            </Hint>
          </TabsList>
        </Tabs>
      </div>

      {p.mode === CUSTOM_MODE && (
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <label htmlFor="custom-args" className="field-label">
            Maven arguments (added after the mode arguments)
          </label>
          <Input variant="box"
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
        <span id="tiers-label" className="field-label">Tiers</span>
        <Tabs value={selValue} onValueChange={onSel} activationMode="automatic">
          <TabsList aria-labelledby="tiers-label" data-kgroup="tiers" className={GROUP_RING}>
            {tierOptions.map((o) => (
              <Hint key={o.value} label={o.title} kbd={`Alt+${o.key}`}>
                <TabsTrigger value={o.value} disabled={p.running}>
                  {o.label}
                </TabsTrigger>
              </Hint>
            ))}
          </TabsList>
        </Tabs>
      </div>

      <label className="flex items-center gap-2 self-end pb-1 text-sm">
        <Switch checked={p.continueOnFailure} disabled={p.running} onCheckedChange={p.onContinueOnFailure} />
        <span className="field-label">Continue after a failed tier</span>
      </label>

      <Hint
        label={
          skipTotal === 0
            ? "No skip modules are set for the selected tiers (Settings > Performance)"
            : "Leaves out: " + p.selectedTiers.map((k) => `${k.toUpperCase()}: ${p.skipModules[k].join(", ") || "-"}`).join(" | ")
        }
      >
        <label className="flex items-center gap-2 self-end pb-1 text-sm">
          <Switch checked={p.skipPackaging} disabled={p.running || skipTotal === 0} onCheckedChange={p.onSkipPackaging} />
          <span className="field-label">Skip packaging</span>
          {p.skipPackaging && <span className="text-warning text-xs">No EAR/WAR is produced: not for deploy builds</span>}
          {p.skipPackaging && picked && <span className="text-muted-foreground text-xs">(not applied to tiers with picked modules)</span>}
        </label>
      </Hint>

      <div className="ml-auto flex items-center gap-2 self-end">
        {p.running ? (
          <Button variant="destructive" className="h-10 min-w-40 px-6" onClick={() => setConfirmStop(true)}>
            <Square className="fill-current" /> Stop
          </Button>
        ) : (
          <Button ref={runRef} className="h-10 min-w-40 px-6" onClick={p.onStart}>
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
            <span className="text-foreground max-w-[40ch] truncate font-mono text-xs font-normal tracking-normal normal-case">{modulesSummary}</span>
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
              <Hint label="Also build the modules the picked ones depend on (-am), within the tier. Lower tiers still come from ~/.m2.">
                <label className="ml-2 flex items-center gap-2">
                  <Switch checked={p.alsoMake} disabled={p.running || !picked} onCheckedChange={p.onAlsoMake} />
                  <span className="field-label">Also make</span>
                </label>
              </Hint>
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
    </div>
    </div>
  );
}
