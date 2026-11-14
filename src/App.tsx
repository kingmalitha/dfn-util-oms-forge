import { useEffect, useState } from "react";
import { TierCard } from "@/components/TierCard";
import { RunControls } from "@/components/RunControls";
import { LogViewer } from "@/components/LogViewer";
import { TestDigest } from "@/components/TestDigest";
import { SettingsPage } from "@/components/SettingsPage";
import { Button } from "@/components/ui/button";
import { Settings as SettingsIcon } from "lucide-react";
import { useBuild } from "@/lib/useBuild";
import { selectedTiers, type TierSelection } from "@/lib/runner";
import { getActiveProfile, type TierKey } from "@/lib/settings";
import type { BuildMode } from "@/lib/maven";

function App() {
  const b = useBuild();
  const [mode, setMode] = useState<BuildMode>("fast");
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
  // Tier labels come from profile data (folder names), never hard-coded.
  const tierLabels = Object.fromEntries(
    b.tierKeys.map((k) => [k, profile.tiers[k].folder || k]),
  ) as Record<TierKey, string>;
  const selected = selectedTiers(selection);

  return (
    <main className="flex h-screen flex-col gap-3 p-4">
      <header className="flex items-baseline gap-3">
        <h1 className="text-lg font-semibold">OMS Builder</h1>
        <span className="text-muted-foreground text-sm">{profile.name}</span>
        <span
          className={`ml-auto rounded-full px-2 py-0.5 font-mono text-xs ${b.java?.error ? "bg-red-500/20 text-red-300" : "bg-muted text-muted-foreground"}`}
          title={b.java?.error ?? "JDK used by this profile (details in Settings)"}
        >
          {b.jdk?.name ?? "No JDK"}: {b.java ? (b.java.version ?? "check failed") : "checking..."}
        </span>
        <Button
          size="sm"
          variant={page === "settings" ? "secondary" : "ghost"}
          disabled={b.running}
          onClick={() => setPage(page === "settings" ? "dashboard" : "settings")}
        >
          <SettingsIcon /> Settings
        </Button>
      </header>

      {page === "settings" ? (
        <SettingsPage key={JSON.stringify(b.settings)} settings={b.settings} onSave={b.updateSettings} />
      ) : (
        <>
      <div className="flex gap-3">
        {b.tierKeys.map((k) => (
          <TierCard
            key={k}
            label={tierLabels[k]}
            folder={profile.tiers[k].folder}
            selected={selected.includes(k)}
            result={b.tiers[k]}
            now={now}
          />
        ))}
      </div>

      <RunControls
        tierKeys={b.tierKeys}
        tierLabels={tierLabels}
        mode={mode}
        onMode={setMode}
        customArgs={customArgs}
        onCustomArgs={setCustomArgs}
        selection={selection}
        onSelection={setSelection}
        continueOnFailure={b.settings.continueOnFailure}
        onContinueOnFailure={(v) => void b.updateSettings({ continueOnFailure: v })}
        running={b.running}
        onStart={() => void b.start({ mode, customArgs, selection })}
        onStop={b.cancel}
      />

      {b.error && <div className="text-sm text-red-300">{b.error}</div>}
      {b.result && (
        <div className="text-muted-foreground text-xs">
          Run {b.result.status}.
          {b.runDir && (
            <>
              {" "}
              Logs: <span className="font-mono">{b.runDir}</span>
            </>
          )}
        </div>
      )}

      <TestDigest tiers={b.tiers} tierKeys={b.tierKeys} tierLabels={tierLabels} />

      <LogViewer store={b.store} tierKeys={b.tierKeys} tierLabels={tierLabels} />
        </>
      )}
    </main>
  );
}

export default App;
