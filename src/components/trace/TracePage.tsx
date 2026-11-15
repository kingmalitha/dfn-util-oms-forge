import { useEffect, useRef, useState } from "react";
import { AlertTriangle, GitCommitHorizontal, Search, Square } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { CopyButton, PathText } from "@/components/PathText";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { TraceMatrix } from "@/components/trace/TraceMatrix";
import { detectQuery, fetchAge, runTrace, summarize, toMarkdown, type TraceResult } from "@/lib/trace";
import { TIER_KEYS, getActiveProfile, tierLabel, tierRole, type Settings, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

const KIND_LABEL = { jira: "Jira id", hash: "Commit hash", text: "Text" } as const;
const parsePatterns = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** Is change X in branch Y? Searches the three tier repos of the active workspace; cherry-picks count. */
export function TracePage({ settings }: { settings: Settings }) {
  const profile = getActiveProfile(settings);
  const [query, setQuery] = useState("");
  const [tiers, setTiers] = useState<TierKey[]>([...TIER_KEYS]);
  // Branch patterns are edited for this session only; the saved list lives in Settings > Git > Trace.
  const [patternText, setPatternText] = useState(profile.traceBranchPatterns.join(", "));
  const [since, setSince] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<TraceResult | null>(null);
  const [error, setError] = useState("");
  const cancelled = useRef(false);

  const savedPatterns = profile.traceBranchPatterns.join(", ");
  useEffect(() => setPatternText(savedPatterns), [savedPatterns, profile.id]);
  // A result belongs to the workspace it was run in.
  useEffect(() => setResult(null), [profile.id]);

  const detected = query.trim() ? detectQuery(query) : null;
  const usable = TIER_KEYS.filter((k) => tiers.includes(k) && profile.tiers[k].path);
  const patterns = parsePatterns(patternText);
  const canRun = !busy && !!detected && detected.value !== "" && usable.length > 0 && patterns.length > 0;

  const start = async () => {
    if (!canRun) return;
    cancelled.current = false;
    setBusy(true);
    setError("");
    setProgress("Starting...");
    try {
      const r = await runTrace({ profile, tiers: usable, query, patterns, since, onProgress: setProgress, isCancelled: () => cancelled.current });
      if (!cancelled.current) setResult(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const summary = result ? summarize(result) : [];
  const stale = result ? result.tiers.filter((t) => fetchAge(t.fetchedAt).stale) : [];

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Trace" className="bg-card flex flex-col border">
        <PanelHeader
          title="Trace"
          actions={
            <>
              {busy && (
                <Button size="sm" variant="outline" onClick={() => (cancelled.current = true)}>
                  <Square /> Stop
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={!canRun} onClick={() => void start()}>
                <Search /> Trace
              </Button>
            </>
          }
        >
          {detected && detected.value && <span className="text-muted-foreground text-xs tracking-wider uppercase">{KIND_LABEL[detected.kind]}</span>}
        </PanelHeader>
        <div className="flex flex-col gap-3 px-5 py-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_11rem]">
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Change</span>
              <Input
                variant="box"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void start()}
                placeholder="Jira id, commit hash, or text"
                className="font-mono text-xs"
                aria-label="Jira id, commit hash or text to trace"
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Branches</span>
              <Input
                variant="box"
                value={patternText}
                onChange={(e) => setPatternText(e.target.value)}
                placeholder="main, develop*, release/*"
                className="font-mono text-xs"
                aria-label="Branch patterns for this trace"
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Since</span>
              <Input variant="box" type="date" value={since} onChange={(e) => setSince(e.target.value)} className="text-xs" aria-label="Only commits since" disabled={detected?.kind === "hash"} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="field-label">Tiers</span>
            {TIER_KEYS.map((k) => {
              const on = tiers.includes(k);
              const noPath = !profile.tiers[k].path;
              return (
                <Hint key={k} label={noPath ? "No folder set for this tier" : profile.tiers[k].path}>
                  <button
                    type="button"
                    aria-pressed={on}
                    disabled={noPath}
                    onClick={() => setTiers((t) => (on ? t.filter((x) => x !== k) : [...t, k]))}
                    className={cn(
                      "focus-visible:ring-ring/50 flex h-7 items-center gap-2 border px-3 text-[11px] font-semibold tracking-wider uppercase outline-none focus-visible:ring-2 disabled:opacity-40",
                      on ? "border-foreground text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tierRole(k)}
                    <span className="text-muted-foreground max-w-32 truncate font-mono text-[10px] normal-case">{tierLabel(profile, k)}</span>
                  </button>
                </Hint>
              );
            })}
            <span className="text-muted-foreground ml-auto text-xs">Branch patterns here apply to this trace only; save them in Settings &gt; Git &gt; Trace.</span>
          </div>
        </div>
        {busy && <div className="text-muted-foreground truncate border-t px-5 py-2 font-mono text-xs">{progress}</div>}
        {error && (
          <div role="alert" className="text-danger border-t px-5 py-2 text-sm">
            {error}
          </div>
        )}
        {!result && !busy && (
          <Empty className="m-5">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <GitCommitHorizontal />
              </EmptyMedia>
              <EmptyTitle>Nothing traced yet</EmptyTitle>
              <EmptyDescription>Enter a change to see which branches contain it, including cherry-picks. Reads local git data only and never fetches.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </section>

      {result && (
        <>
          <section aria-label="Trace result" className="bg-card flex flex-col border">
            <PanelHeader title="Result" actions={<CopyButton text={toMarkdown(result)} label="Copy as Markdown" />}>
              <span className="text-muted-foreground font-mono text-xs">{result.query}</span>
            </PanelHeader>
            <div className="flex flex-col gap-1 px-5 py-3">
              {result.tiers.map((t) => {
                const age = fetchAge(t.fetchedAt);
                return (
                  <div key={t.tier} className="flex min-w-0 items-center gap-3 text-xs">
                    <span className="field-label w-20 shrink-0">{t.role}</span>
                    <PathText path={t.path} className="min-w-0 flex-1" />
                    <Hint label="Time of the last git fetch. Remote branches show the state of that fetch; OMS Forge never fetches.">
                      <span className={cn("flex shrink-0 items-center gap-1.5 tabular-nums", age.stale ? "text-warning" : "text-muted-foreground")}>
                        {age.stale && <AlertTriangle className="size-3.5" />}
                        Fetched {age.text}
                      </span>
                    </Hint>
                  </div>
                );
              })}
              {stale.length > 0 && (
                <div role="status" className="text-warning pt-1 text-xs">
                  Remote branches of {stale.map((t) => t.role).join(", ")} may be out of date. Fetch in git, then trace again.
                </div>
              )}
            </div>
            {summary.length > 0 && (
              <ul className="flex flex-col gap-1 border-t px-5 py-3 text-xs">
                {summary.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            )}
          </section>
          <TraceMatrix result={result} />
        </>
      )}
    </div>
  );
}
