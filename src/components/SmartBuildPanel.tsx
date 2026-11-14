import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { listRuns } from "@/lib/history";
import type { TierSelection } from "@/lib/runner";
import { suggestBuild, type SmartSuggestion, type TierChange } from "@/lib/smartBuild";
import { TIER_KEYS, tierRole, type Profile, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

interface Props {
  profile: Profile;
  running: boolean;
  /** Preselect tiers (and modules per tier when narrowing is on). Never starts a build. */
  onApply: (selection: TierSelection, modules: Partial<Record<TierKey, string[]>>) => void;
}

const TONE: Record<TierChange, string> = {
  changed: "text-warning",
  unchanged: "text-success",
  unknown: "text-muted-foreground",
};

/** Smart build card: what changed per tier since its last successful build, and an Apply button. */
export function SmartBuildPanel({ profile, running, onApply }: Props) {
  const [result, setResult] = useState<SmartSuggestion | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [narrow, setNarrow] = useState(false);
  const [applied, setApplied] = useState(false);
  // The profile object is rebuilt on every render; reload only when its name or tier folders change.
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const profileKey = `${profile.name}|${TIER_KEYS.map((k) => profile.tiers[k].path).join("|")}`;

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    setApplied(false);
    try {
      setResult(await suggestBuild(profileRef.current, await listRuns("", 200)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileKey]);

  // Load on mount, when the workspace changes and when a run ends (its commits become the new baseline).
  useEffect(() => {
    if (!running) void refresh();
  }, [refresh, running]);

  const apply = () => {
    if (!result?.selection) return;
    const modules: Partial<Record<TierKey, string[]>> = {};
    if (narrow) {
      for (const k of result.buildTiers) {
        const t = result.tiers[k];
        // Only a tier changed on its own, inside modules only, can be narrowed; downstream and unknown tiers build whole.
        if (t.change === "changed" && !t.rootChanged) modules[k] = t.modules;
      }
    }
    onApply(result.selection, modules);
    setApplied(true);
  };
  const narrowable = !!result && result.buildTiers.some((k) => result.tiers[k].change === "changed" && !result.tiers[k].rootChanged && result.tiers[k].modules.length > 0);

  return (
    <div className="bg-card flex flex-col gap-3 border p-5">
      <div className="flex items-center gap-3">
        <h2 className="panel-title flex items-center gap-2">
          <Sparkles className="size-3.5" /> Smart build
        </h2>
        <span className="text-muted-foreground text-xs">A suggestion only: nothing starts until you press Run build.</span>
        <Button size="sm" variant="outline" className="ml-auto" disabled={loading || running} onClick={() => void refresh()}>
          <RefreshCw className={cn(loading && "animate-spin")} /> Refresh
        </Button>
      </div>

      {error && <span className="text-danger text-xs">{error}</span>}

      {result && (
        <div className="grid gap-px md:grid-cols-3">
          {TIER_KEYS.map((k) => {
            const t = result.tiers[k];
            return (
              <div key={k} className="bg-secondary flex min-w-0 flex-col gap-1 px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tracking-widest uppercase">{tierRole(k)}</span>
                  <span className={cn("text-[10px] font-semibold tracking-widest uppercase", TONE[t.change])}>
                    {t.change === "changed" ? `Changed (${t.files.length} file${t.files.length === 1 ? "" : "s"})` : t.change === "unchanged" ? "Unchanged" : "Unknown"}
                  </span>
                  <span className={cn("ml-auto text-[10px] font-semibold tracking-widest uppercase", t.build ? "text-foreground" : "text-muted-foreground")}>
                    {t.build ? "Build" : "Skip"}
                  </span>
                </div>
                <span className="text-muted-foreground text-xs">{t.reason}</span>
                {t.change === "changed" && (
                  <span className="font-mono text-xs break-words" title={t.files.slice(0, 40).join("\n")}>
                    {t.modules.length > 0 ? t.modules.join(", ") : "(no module)"}
                    {t.rootChanged && <span className="text-muted-foreground"> + files outside modules (root)</span>}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {result && (
        <div className="flex flex-wrap items-center gap-4">
          <Button size="sm" disabled={running || !result.selection} onClick={apply}>
            Apply suggestion
          </Button>
          <span className="text-muted-foreground text-xs">
            {result.buildTiers.length === 0
              ? "Nothing changed: no build needed."
              : `Suggests: ${result.buildTiers.map(tierRole).join(" → ")}`}
            {applied && " · applied to the controls below"}
          </span>
          <label
            className="ml-auto flex items-center gap-2"
            title="Limit a changed tier to its changed modules (-pl, with -am). Modules in the same tier that depend on them are not rebuilt, so leave this off when unsure."
          >
            <Switch checked={narrow} disabled={running || !narrowable} onCheckedChange={setNarrow} />
            <span className="field-label">Also pick changed modules</span>
          </label>
        </div>
      )}
    </div>
  );
}
