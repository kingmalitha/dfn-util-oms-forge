import { useEffect, useMemo, useState, type ReactNode } from "react";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { Play, Square } from "lucide-react";
import { Stepper } from "@/components/Stepper";
import { cn } from "@/lib/utils";
import { formatDuration } from "@/lib/duration";
import { LogViewer } from "@/components/LogViewer";
import { SlowestTests, TestModuleBars, TestTierBars } from "@/components/TestCharts";
import { TestDigest, type TestFilter } from "@/components/TestDigest";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { readModules } from "@/lib/pom";
import { findTestClasses, type TestTarget } from "@/lib/reports";
import type { LogStore } from "@/lib/logstore";
import type { TierResult } from "@/lib/runner";
import type { IdeConfig, TierKey } from "@/lib/settings";
import { PanelHeader } from "@/components/PanelHeader";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Hint } from "@/components/Hint";

/** Most test classes listed in the "Test classes" panel (the filter narrows within them). */
const LIST_CAP = 200;

interface Props {
  store: LogStore;
  tiers: Partial<Record<TierKey, TierResult>>;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  tierPaths: Record<TierKey, string>;
  /** Args of the build mode last run, reused in rerun commands. */
  modeArgs: string;
  offline: boolean;
  tierExtraArgs: Record<TierKey, string>;
  /** Starts one test run (goes through the pre-run gate). */
  onRunTest: (tier: TierKey, test: TestTarget) => void;
  /** A run is going: starting tests is disabled. */
  busy: boolean;
  /** IDE for "Open" on failed tests. */
  ide?: IdeConfig;
  /** "Re-run failed" bar and its result, shown above the failed tests. */
  rerun?: ReactNode;
  /** "Re-run failed" bar, shown above the pickers (false when nothing failed). */
  rerunBar?: ReactNode;
  /** 0 = SELECT, 1 = OUTPUT, 2 = RESULTS. */
  step: number;
  onStep: (i: number) => void;
  runningTier?: TierKey;
  /** Epoch ms, ticks while a run is live. */
  now: number;
  /** Asks to stop the run (opens the app's confirm dialog). */
  onStop: () => void;
  failedCount: number;
  /** The latest run has a result to show. */
  hasResult: boolean;
  passed: boolean;
  /** Failed-test filter (tier or module), shared with the Build result so "View in Tests" keeps it. */
  filter?: TestFilter;
  onFilter: (f: TestFilter | undefined) => void;
}

/** Modules of a tier, read from its root pom.xml once a tier folder is set. */
function useModules(path: string): { modules: string[]; error: string } {
  const [modules, setModules] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    setModules([]);
    setError("");
    if (!path.trim()) return;
    let alive = true;
    readTextFile(`${path.replace(/[\\/]+$/, "")}\\pom.xml`).then(
      (src) => alive && setModules(readModules(src)),
      (e) => alive && setError(`Could not read pom.xml: ${e instanceof Error ? e.message : String(e)}`),
    );
    return () => {
      alive = false;
    };
  }, [path]);
  return { modules, error };
}

/** Test classes of one module; scanned only once a module is chosen. */
function useTestClasses(path: string, module: string): string[] {
  const [classes, setClasses] = useState<string[]>([]);
  useEffect(() => {
    setClasses([]);
    if (!module || !path.trim()) return;
    let alive = true;
    findTestClasses(path, module).then(
      (c) => alive && setClasses(c),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [path, module]);
  return classes;
}

interface PickerProps {
  tier: TierKey;
  onTier: (t: TierKey) => void;
  module: string;
  onModule: (m: string) => void;
  modules: string[];
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
}

function TierModulePicker({ tier, onTier, module, onModule, modules, tierKeys, tierLabels }: PickerProps) {
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="field-label">Tier</span>
        <Select value={tier} onValueChange={(v) => onTier(v as TierKey)}>
          <SelectTrigger aria-label="Tier" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {tierKeys.map((k) => (
              <SelectItem key={k} value={k}>
                {tierLabels[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="field-label">Module</span>
        <Select value={module} onValueChange={onModule}>
          <SelectTrigger aria-label="Module" className="w-full">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {(modules.length > LIST_CAP && module && !modules.slice(0, LIST_CAP).includes(module) ? [...modules.slice(0, LIST_CAP), module] : modules.slice(0, LIST_CAP)).map((m) => (
              <SelectItem key={m} value={m}>
                {m}
              </SelectItem>
            ))}
            {modules.length > LIST_CAP && <div className="text-muted-foreground px-2 py-1.5 text-xs">Showing the first {LIST_CAP} of {modules.length.toLocaleString()} modules.</div>}
          </SelectContent>
        </Select>
      </div>
    </>
  );
}

function SourceSelect({ source, onSource }: { source: TestTarget["source"]; onSource: (s: TestTarget["source"]) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="field-label">Type</span>
      <Select value={source} onValueChange={(v) => onSource(v as TestTarget["source"])}>
        <SelectTrigger aria-label="Test type" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="surefire">Unit (test)</SelectItem>
          <SelectItem value="failsafe">IT (verify)</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

/** "Run a test": tier, module, Unit/IT and a class or Class#method with autocomplete. */
function RunTestPanel({ tierKeys, tierLabels, tierPaths, onRunTest, busy }: Pick<Props, "tierKeys" | "tierLabels" | "tierPaths" | "onRunTest" | "busy">) {
  const [tier, setTier] = useState<TierKey>(tierKeys[0]);
  const [module, setModule] = useState("");
  const [source, setSource] = useState<TestTarget["source"]>("surefire");
  const [text, setText] = useState("");
  const path = tierPaths[tier];
  const { modules, error } = useModules(path);
  const classes = useTestClasses(path, module);

  const [cls, method = ""] = text.trim().split("#");
  const ready = !!module && !!cls && !busy;
  const run = () => {
    if (!ready) return;
    onRunTest(tier, { module, className: cls, method, source });
  };

  return (
    <section aria-label="Run a test" className="bg-card flex min-w-0 flex-col border">
      <PanelHeader title="Run a test" />
      <div className="flex flex-col gap-4 p-5">
        <div className="grid grid-cols-1 gap-3 min-[1400px]:grid-cols-3">
          <TierModulePicker
            tier={tier}
            onTier={(t) => {
              setTier(t);
              setModule("");
            }}
            module={module}
            onModule={setModule}
            modules={modules}
            tierKeys={tierKeys}
            tierLabels={tierLabels}
          />
          <SourceSelect source={source} onSource={setSource} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="test-class" className="field-label">
            Test class or Class#method
          </label>
          <div className="flex gap-2">
            <Input
              id="test-class"
              list="test-class-list"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && run()}
              placeholder="OrderServiceTest#testCreate"
              className="font-mono text-xs"
            />
            <Hint label={busy ? "A run is in progress" : undefined}>
              <Button disabled={!ready} onClick={run}>
                <Play className="fill-current" /> Run
              </Button>
            </Hint>
          </div>
          <datalist id="test-class-list">
            {classes.slice(0, LIST_CAP).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <span className="text-muted-foreground text-xs">
            {error ||
              (module
                ? `${classes.length.toLocaleString()} test ${classes.length === 1 ? "class" : "classes"} found under ${module}/src/test/java. Add #method to run one method.`
                : "Choose a module to list its test classes.")}
          </span>
        </div>
      </div>
    </section>
  );
}

/** "Test classes": browse one module's test classes with a filter and a Run button each. */
function TestClassesPanel({ tierKeys, tierLabels, tierPaths, onRunTest, busy }: Pick<Props, "tierKeys" | "tierLabels" | "tierPaths" | "onRunTest" | "busy">) {
  const [tier, setTier] = useState<TierKey>(tierKeys[0]);
  const [module, setModule] = useState("");
  const [source, setSource] = useState<TestTarget["source"]>("surefire");
  const [filter, setFilter] = useState("");
  const path = tierPaths[tier];
  const { modules, error } = useModules(path);
  const classes = useTestClasses(path, module);

  const f = filter.trim().toLowerCase();
  const matching = useMemo(() => (f ? classes.filter((c) => c.toLowerCase().includes(f)) : classes), [classes, f]);
  const shown = matching.slice(0, LIST_CAP);

  return (
    <section aria-label="Test classes" className="bg-card flex min-w-0 flex-col border">
      <PanelHeader title="Test classes" />
      <div className="flex flex-col gap-4 p-5">
        <div className="grid grid-cols-1 gap-3 min-[1400px]:grid-cols-3">
          <TierModulePicker
            tier={tier}
            onTier={(t) => {
              setTier(t);
              setModule("");
            }}
            module={module}
            onModule={setModule}
            modules={modules}
            tierKeys={tierKeys}
            tierLabels={tierLabels}
          />
          <SourceSelect source={source} onSource={setSource} />
        </div>
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter classes" aria-label="Filter test classes" className="text-xs" disabled={!module} />
        <div className="bg-secondary max-h-56 min-h-16 overflow-auto">
          {error ? (
            <div className="text-danger p-3 text-xs [overflow-wrap:anywhere]">{error}</div>
          ) : !module ? (
            <Empty compact>
              <EmptyDescription>Choose a module to list its test classes.</EmptyDescription>
            </Empty>
          ) : shown.length === 0 ? (
            <Empty compact>
              <EmptyDescription>{classes.length === 0 ? "No test classes found." : "No class matches the filter."}</EmptyDescription>
            </Empty>
          ) : (
            shown.map((c) => (
              <div key={c} className="hover:bg-accent flex items-center gap-2 px-3 py-1">
                <Hint label={c}>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">
                    {c}
                  </span>
                </Hint>
                <Hint label={busy ? "A run is in progress" : `Run ${c}`} wrap>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    disabled={busy}
                    onClick={() => onRunTest(tier, { module, className: c, method: "", source })}
                  >
                    <Play className="fill-current" /> Run
                  </Button>
                </Hint>
              </div>
            ))
          )}
        </div>
        {module && matching.length > shown.length && (
          <span className="text-muted-foreground text-xs">
            Showing the first {LIST_CAP} of {matching.length.toLocaleString()} classes. Use the filter to narrow the list.
          </span>
        )}
      </div>
    </section>
  );
}

/** Tests page in three steps: SELECT (pick tests), OUTPUT (live log), RESULTS (failures and charts). */
export function TestsPage({ store, tiers, tierKeys, tierLabels, tierPaths, modeArgs, offline, tierExtraArgs, onRunTest, busy, ide, rerun, rerunBar, step, onStep, runningTier, now, onStop, failedCount, hasResult, passed, filter, onFilter: setFilter }: Props) {
  const startedAt = runningTier ? tiers[runningTier]?.startedAt : undefined;
  return (
    <>
      <Stepper
        label="Test steps"
        steps={[
          { label: "SELECT", enabled: true },
          { label: "OUTPUT", enabled: true, dot: busy ? "bg-foreground animate-pulse" : undefined },
          {
            label: "RESULTS",
            enabled: true,
            dot: hasResult ? (passed ? "bg-success" : "bg-danger") : undefined,
            badge: failedCount > 0 ? `${failedCount} failed` : undefined,
          },
        ]}
        step={step}
        onStep={onStep}
        reached={2}
      />

      {step === 0 && (
        <>
          {rerunBar}
          <div className="grid shrink-0 grid-cols-1 gap-4 min-[960px]:grid-cols-2">
            <RunTestPanel tierKeys={tierKeys} tierLabels={tierLabels} tierPaths={tierPaths} onRunTest={onRunTest} busy={busy} />
            <TestClassesPanel tierKeys={tierKeys} tierLabels={tierLabels} tierPaths={tierPaths} onRunTest={onRunTest} busy={busy} />
          </div>
        </>
      )}

      {/* Kept mounted and hidden when another step is open, so the log keeps its state. */}
      <div className={cn("min-h-72 flex-1 flex-col gap-2", step === 1 ? "flex" : "hidden")}>
        {busy && (
          <div className="bg-card flex shrink-0 items-center gap-3 border px-4 py-2 text-xs">
            <span className="bg-foreground size-2 shrink-0 animate-pulse rounded-full" aria-hidden />
            <span className="field-label">{runningTier ? tierLabels[runningTier] : "Starting"}</span>
            {startedAt !== undefined && <span className="text-muted-foreground tabular-nums">{formatDuration(Math.max(0, now - startedAt))}</span>}
            <Button size="sm" variant="destructive" className="ml-auto" onClick={onStop}>
              <Square className="fill-current" /> Stop
            </Button>
          </div>
        )}
        <div className="flex min-h-0 flex-1 flex-col">
          <LogViewer store={store} tierKeys={tierKeys} tierLabels={tierLabels} emptyText="Test output appears here once you run a test." />
        </div>
      </div>

      {step === 2 &&
        (hasResult ? (
          <>
            <section aria-label="Failed tests panel" className="bg-card flex shrink-0 flex-col border">
              <PanelHeader title="Failed tests" />
              <div className="flex flex-col gap-3 p-5">
                {rerun}
                <TestDigest
                  tiers={tiers}
                  tierKeys={tierKeys}
                  tierLabels={tierLabels}
                  tierPaths={tierPaths}
                  modeArgs={modeArgs}
                  offline={offline}
                  tierExtraArgs={tierExtraArgs}
                  onRunTest={onRunTest}
                  busy={busy}
                  ide={ide}
                  emptyText="No failed tests in the latest run."
                  filter={filter}
                  onClearFilter={() => setFilter(undefined)}
                  className="max-h-72 border-0 p-0"
                />
              </div>
            </section>
            <TestTierBars tiers={tiers} tierKeys={tierKeys} tierLabels={tierLabels} tierPaths={tierPaths} onFilter={setFilter} />
            <TestModuleBars tiers={tiers} tierKeys={tierKeys} tierLabels={tierLabels} onFilter={setFilter} />
            <SlowestTests tiers={tiers} tierKeys={tierKeys} tierLabels={tierLabels} />
          </>
        ) : (
          <div className="bg-card text-muted-foreground border px-5 py-8 text-center text-sm">No test run yet. Run a test to see results.</div>
        ))}
    </>
  );
}
