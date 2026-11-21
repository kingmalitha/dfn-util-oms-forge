import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { Hint } from "@/components/Hint";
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
  /** Tiers currently selected in the controls; Apply shows only when the suggestion differs. */
  currentTiers: readonly TierKey[];
  /** Preselect tiers (and modules per tier when narrowing is on). Never starts a build. */
  onApply: (selection: TierSelection, modules: Partial<Record<TierKey, string[]>>) => void;
}

const TONE: Record<TierChange, string> = {
  changed: "text-warning",
  unchanged: "text-success",
  unknown: "text-muted-foreground",
};

const SHORT_DATE = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Smart build section (top of the Run controls card): what changed per tier since its last successful build, and an Apply button. */
export function SmartBuildPanel({ profile, running, currentTiers, onApply }: Props) {
  const [result, setResult] = useState<SmartSuggestion | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [narrow, setNarrow] = useState(false);
  const [applied, setApplied] = useState(false);
  const [open, setOpen] = useState(false);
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

  const summary = result ? (
    result.buildTiers.length === 0 ? (
      "Nothing changed: no build needed."
    ) : (
      <>
        <span className="field-label mr-2">Suggests</span>
        <span className="text-foreground text-xs font-semibold tracking-widest uppercase">{result.buildTiers.map(tierRole).join(" → ")}</span>
      </>
    )
  ) : loading ? (
    "Checking..."
  ) : (
    ""
  );
  const differs = !!result?.selection && result.buildTiers.length > 0 && result.buildTiers.join() !== currentTiers.join();

  return (
    <div className="flex flex-col gap-2 px-5 py-2">
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="panel-title flex shrink-0 items-center gap-2 outline-none">
          <ChevronRight className={cn("size-3.5 transition-transform duration-200 ease-out", open && "rotate-90")} />
          Smart build
        </button>
        <span className="text-muted-foreground min-w-0 truncate text-xs">
          {summary}
          {applied && !differs && " · applied"}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {differs && (
            <Button size="xs" disabled={running} onClick={apply}>
              Apply
            </Button>
          )}
          <Hint label="Refresh">
            <Button size="icon-xs" variant="outline" aria-label="Refresh" disabled={loading || running} onClick={() => void refresh()}>
              <RefreshCw className={cn(loading && "animate-spin")} />
            </Button>
          </Hint>
        </div>
      </div>

      {error && <span className="text-danger text-xs">{error}</span>}

      {result && open && (
        <div className="grid gap-px md:grid-cols-3">
          {TIER_KEYS.map((k) => {
            const t = result.tiers[k];
            return (
              <div key={k} className="bg-secondary flex min-w-0 flex-col gap-1 px-3 py-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2">
                  <span className="text-xs font-semibold tracking-widest uppercase">{tierRole(k)}</span>
                  <span className={cn("text-[10px] font-semibold tracking-widest uppercase", TONE[t.change])}>
                    {t.change === "changed" ? `Changed (${t.files.length.toLocaleString()} file${t.files.length === 1 ? "" : "s"})` : t.change === "unchanged" ? "Unchanged" : "Unknown"}
                  </span>
                  <span className={cn("ml-auto text-[10px] font-semibold tracking-widest uppercase", t.build ? "text-foreground" : "text-muted-foreground")}>
                    {t.build ? "Build" : "Skip"}
                  </span>
                </div>
                <span className="text-muted-foreground text-xs text-pretty break-words">
                  {t.reason}
                  {t.at !== undefined && (
                    <Hint label={new Date(t.at).toLocaleString()}>
                      <span className="whitespace-nowrap"> · {SHORT_DATE.format(t.at).replace(",", "")}</span>
                    </Hint>
                  )}
                </span>
                {t.change === "changed" && (
                  <Hint label={t.files.join("\n")}>
                    <span className="font-mono text-xs break-words">
                      {t.modules.length > 0 ? t.modules.join(", ") : "(no module)"}
                      {t.rootChanged && <span className="text-muted-foreground"> + files outside modules (root)</span>}
                    </span>
                  </Hint>
                )}
              </div>
            );
          })}
        </div>
      )}

      {result && open && (
        <Hint label="Limit a changed tier to its changed modules (-pl, with -am). Modules in the same tier that depend on them are not rebuilt, so leave this off when unsure.">
          <label className="flex items-center gap-2">
            <Switch checked={narrow} disabled={running || !narrowable} onCheckedChange={setNarrow} />
            <span className="field-label">Also pick changed modules</span>
          </label>
        </Hint>
      )}
    </div>
  );
}
