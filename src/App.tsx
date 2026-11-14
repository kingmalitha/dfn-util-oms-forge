import { useEffect, useState } from "react";
import { TierCard } from "@/components/TierCard";
import { RunControls } from "@/components/RunControls";
import { LogViewer } from "@/components/LogViewer";
import { useBuild } from "@/lib/useBuild";
import { selectedTiers, type TierSelection } from "@/lib/runner";
import { getActiveProfile, type TierKey } from "@/lib/settings";
import type { BuildMode } from "@/lib/maven";

function App() {
  const b = useBuild();
  const [mode, setMode] = useState<BuildMode>("fast");
  const [customArgs, setCustomArgs] = useState("");
  const [selection, setSelection] = useState<TierSelection>({ kind: "all" });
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
          className={`ml-auto font-mono text-xs ${b.java?.error ? "text-red-300" : "text-muted-foreground"}`}
          title={b.java?.error}
        >
          {b.java ? (b.java.version ?? `java check failed: ${b.java.error}`) : "checking java..."}
        </span>
      </header>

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

      <LogViewer store={b.store} tierKeys={b.tierKeys} tierLabels={tierLabels} />
    </main>
  );
}

export default App;
