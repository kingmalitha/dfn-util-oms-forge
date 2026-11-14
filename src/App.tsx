import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Coffee, FolderOpen, Settings as SettingsIcon } from "lucide-react";
import { TierCard } from "@/components/TierCard";
import { RunControls } from "@/components/RunControls";
import { LogViewer } from "@/components/LogViewer";
import { TestDigest } from "@/components/TestDigest";
import { SettingsPage } from "@/components/SettingsPage";
import { CopyButton } from "@/components/PathText";
import { StatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useBuild } from "@/lib/useBuild";
import { selectedTiers, type TierSelection } from "@/lib/runner";
import { getActiveProfile, tierLabel, tierPath, tierRole, type TierKey } from "@/lib/settings";
import { CUSTOM_MODE, buildMavenArgs, formatCommand, modeArgsText, splitArgs, type BuildMode } from "@/lib/maven";
import { cn } from "@/lib/utils";

function App() {
  const b = useBuild();
  const [mode, setMode] = useState<BuildMode>("");
  const [customArgs, setCustomArgs] = useState("");
  const [selection, setSelection] = useState<TierSelection>({ kind: "all" });
  const [page, setPage] = useState<"dashboard" | "settings">("dashboard");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!b.running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [b.running]);

  if (!b.settings) {
    return <main className="text-muted-foreground p-6 text-sm">{b.error || "Loading settings..."}</main>;
  }
  const profile = getActiveProfile(b.settings);
  const modes = b.settings.buildModes;
  // Fall back to the first configured mode if the selection no longer exists.
  const activeMode = mode === CUSTOM_MODE || modes.some((m) => m.id === mode) ? mode : (modes[0]?.id ?? CUSTOM_MODE);
  const previewArgs = (k: TierKey) => buildMavenArgs(b.settings!, activeMode, profile.tiers[k].extraArgs, customArgs);
  const previews = Object.fromEntries(b.tierKeys.map((k) => [k, formatCommand(previewArgs(k))])) as Record<TierKey, string>;
  const ranMode = b.ranOptions?.mode ?? activeMode;
  const rerunModeArgs = ranMode === CUSTOM_MODE ? splitArgs(b.ranOptions?.customArgs ?? "").join(" ") : modeArgsText(b.settings, ranMode);
  // Labels and paths come from profile data, never hard-coded.
  const tierLabels = Object.fromEntries(b.tierKeys.map((k) => [k, tierLabel(profile, k)])) as Record<TierKey, string>;
  const tierPaths = Object.fromEntries(b.tierKeys.map((k) => [k, tierPath(profile, k)])) as Record<TierKey, string>;
  const selected = selectedTiers(selection);
  const noFolders = b.tierKeys.every((k) => !tierPaths[k]);
  const inSettings = page === "settings";

  const javaBadge = b.java?.error ? (
    <Badge variant="danger" title={b.java.error} className="font-mono">
      <Coffee /> {b.jdk?.name ?? "No JDK"}: check failed
    </Badge>
  ) : (
    <Badge variant="neutral" title="JDK used by this profile (details in Settings)" className="font-mono">
      <Coffee /> {b.jdk?.name ?? "No JDK"} {b.java ? b.java.version : "checking..."}
    </Badge>
  );

  return (
    <TooltipProvider>
      <main className="mx-auto flex h-screen max-w-[1500px] flex-col gap-4 p-6">
        <header className="flex items-center gap-3">
          <div className="flex items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center bg-[#e5e5e5] p-1">
              <img src="/oms-forge-logo.svg" alt="" className="size-full object-contain" />
            </div>
            <h1 className="text-sm font-bold tracking-[0.18em] uppercase">OMS Forge</h1>
          </div>
          <div className="bg-border mx-1 h-5 w-px" aria-hidden />
          <Select
            value={profile.id}
            onValueChange={(v) => void b.updateSettings({ activeProfileId: v })}
            disabled={b.running || inSettings}
          >
            <SelectTrigger aria-label="Active profile" className="h-8 min-w-36 text-xs font-semibold tracking-wider uppercase">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {b.settings.profiles.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name || "(unnamed)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="ml-auto flex items-center gap-2">
            {javaBadge}
            <Button
              size="sm"
              variant={inSettings ? "secondary" : "ghost"}
              disabled={b.running}
              onClick={() => setPage(inSettings ? "dashboard" : "settings")}
            >
              {inSettings ? <ArrowLeft /> : <SettingsIcon />}
              {inSettings ? "Back to builds" : "Settings"}
            </Button>
          </div>
        </header>

        {inSettings ? (
          <SettingsPage key={JSON.stringify(b.settings)} settings={b.settings} onSave={b.updateSettings} />
        ) : (
          <>
            {noFolders && (
              <div className="bg-card border-warning/30 text-warning flex items-center gap-3 border px-4 py-3 text-sm">
                <FolderOpen className="size-4 shrink-0" />
                <span className="flex-1">No tier folders are set for this profile. Choose them in Settings before running a build.</span>
                <Button size="sm" variant="outline" onClick={() => setPage("settings")}>
                  Open settings
                </Button>
              </div>
            )}

            {/* Tier chain: the build order, with connectors that take the upstream tier's state. */}
            <div className="flex items-stretch gap-0" role="list" aria-label="Tier build order">
              {b.tierKeys.map((k, i) => {
                const upstream = i > 0 ? b.tiers[b.tierKeys[i - 1]]?.status : undefined;
                return (
                  <div key={k} role="listitem" className="flex min-w-0 flex-1 items-stretch">
                    {i > 0 && (
                      <div className="flex w-9 shrink-0 items-center justify-center" aria-hidden>
                        <div
                          className={cn(
                            "h-px flex-1 transition-colors",
                            upstream === "passed" ? "bg-success/70" : upstream === "failed" ? "bg-danger/60" : "bg-foreground/20",
                          )}
                        />
                        <ChevronRight
                          className={cn(
                            "-ml-1 size-4 shrink-0",
                            upstream === "passed" ? "text-success" : upstream === "failed" ? "text-danger" : "text-muted-foreground",
                          )}
                        />
                      </div>
                    )}
                    <TierCard
                      label={tierLabels[k]}
                      path={tierPaths[k]}
                      role={tierRole(k)}
                      selected={selected.includes(k)}
                      result={b.tiers[k]}
                      now={now}
                    />
                  </div>
                );
              })}
            </div>

            <RunControls
              tierKeys={b.tierKeys}
              tierLabels={tierLabels}
              modes={modes}
              mode={activeMode}
              onMode={setMode}
              previews={previews}
              selectedTiers={selected}
              customArgs={customArgs}
              onCustomArgs={setCustomArgs}
              selection={selection}
              onSelection={setSelection}
              continueOnFailure={b.settings.continueOnFailure}
              onContinueOnFailure={(v) => void b.updateSettings({ continueOnFailure: v })}
              running={b.running}
              onStart={() => void b.start({ mode: activeMode, customArgs, selection })}
              onStop={b.cancel}
            />

            {b.error && (
              <div role="alert" className="bg-card border-danger/30 text-danger border px-4 py-3 text-sm">
                {b.error}
              </div>
            )}
            {b.result && (
              <div className="text-muted-foreground flex items-center gap-2 text-xs">
                <StatusBadge status={b.result.status} />
                {b.runDir && (
                  <>
                    <span>Logs saved to</span>
                    <span className="min-w-0 truncate font-mono" title={b.runDir}>
                      {b.runDir}
                    </span>
                    <CopyButton text={b.runDir} label="Copy run folder path" />
                  </>
                )}
              </div>
            )}

            <TestDigest tiers={b.tiers} tierKeys={b.tierKeys} tierLabels={tierLabels} tierPaths={tierPaths} modeArgs={rerunModeArgs} offline={b.settings.offline} />

            <LogViewer store={b.store} tierKeys={b.tierKeys} tierLabels={tierLabels} />
          </>
        )}
      </main>
    </TooltipProvider>
  );
}

export default App;
