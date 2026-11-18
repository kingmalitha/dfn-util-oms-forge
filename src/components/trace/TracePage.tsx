import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CloudDownload, GitCommitHorizontal, RotateCcw, Search, Square } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ComparePanel } from "@/components/trace/ComparePanel";
import { TraceOptionsPopover } from "@/components/trace/TraceOptionsPopover";
import { BranchPicker } from "@/components/trace/BranchPicker";
import { ResultPanel } from "@/components/trace/ResultPanel";
import { DEFAULT_TRACE_OPTS, checkCherryPicks, defaultSelection, detectQuery, fetchAge, fetchOrigin, listTierBranches, readFetchedAt, runTrace, type BranchOption, type TierTrace, type TraceOpts, type TraceResult } from "@/lib/trace";
import { loadOptions, loadSelections, saveOptions, saveSelections, type TraceSelections } from "@/lib/traceStore";
import { TIER_KEYS, getActiveProfile, tierLabel, tierRole, type Settings, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

const KIND_LABEL = { jira: "Jira id", hash: "Commit hash", text: "Text" } as const;

interface TierData {
  options: BranchOption[];
  current: string;
  fetchedAt: Date | "unknown";
}

/** Is change X in branch Y? Searches the three tier repos of the active workspace, each against its own branches; cherry-picks count. */
export function TracePage({ settings }: { settings: Settings }) {
  const profile = getActiveProfile(settings);
  // The open tab survives a reload (sessionStorage), like the page itself.
  const [mode, setMode] = useState<"trace" | "compare">(() => (sessionStorage.getItem("omsforge.traceTab") === "compare" ? "compare" : "trace"));
  useEffect(() => {
    sessionStorage.setItem("omsforge.traceTab", mode);
  }, [mode]);
  const [query, setQuery] = useState("");
  const [since, setSince] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<TraceResult | null>(null);
  const [error, setError] = useState("");
  const cancelled = useRef(false);
  // The costly checks (global, kept in trace.json).
  const [options, setOptions] = useState<TraceOpts>(DEFAULT_TRACE_OPTS);
  useEffect(() => {
    void loadOptions().then(setOptions);
  }, []);
  const changeOptions = (o: TraceOpts) => {
    setOptions(o);
    void saveOptions(o);
  };

  // Per tier: the repo's branches and the remembered selection (tier on/off + branch names, kept in trace.json).
  const pathKey = TIER_KEYS.map((k) => profile.tiers[k].path).join("|");
  const [data, setData] = useState<Partial<Record<TierKey, TierData>>>({});
  const [sel, setSel] = useState<TraceSelections>({});
  const selRef = useRef<TraceSelections>({});
  const [loading, setLoading] = useState(false);
  const loadId = useRef(0);

  const [fetching, setFetching] = useState<TierKey[]>([]);
  const [fetchErrors, setFetchErrors] = useState<Partial<Record<TierKey, string>>>({});
  const [confirm, setConfirm] = useState<TierKey[] | null>(null);
  const fetchBlocked = settings.git.blocked.includes("fetch");

  const profileRef = useRef(profile);
  profileRef.current = profile;

  const commit = useCallback((next: TraceSelections) => {
    selRef.current = next;
    setSel(next);
    void saveSelections(profileRef.current.id, next);
  }, []);

  /** Read every repo's branches and fetch age. `init` also loads the remembered selection; otherwise the current one is kept. Names that no longer exist are dropped. */
  const reload = useCallback(
    async (init: boolean) => {
      const id = ++loadId.current;
      const p = profileRef.current;
      setLoading(true);
      const stored = init ? await loadSelections(p.id) : selRef.current;
      const entries = await Promise.all(
        TIER_KEYS.map(async (k) => {
          const path = p.tiers[k].path;
          if (!path) return [k, undefined] as const;
          const [b, fetchedAt] = await Promise.all([listTierBranches(path).catch(() => ({ options: [] as BranchOption[], current: "" })), readFetchedAt(path)]);
          return [k, { ...b, fetchedAt }] as const;
        }),
      );
      if (id !== loadId.current) return;
      const nextData: Partial<Record<TierKey, TierData>> = {};
      const next: TraceSelections = {};
      for (const [k, d] of entries) {
        if (!d) {
          next[k] = { enabled: false, branches: [] };
          continue;
        }
        nextData[k] = d;
        const have = new Set(d.options.map((o) => o.name));
        const s = stored[k];
        // Nothing usable stored (no entry, or none of its names exist, e.g. an empty list saved before the refs could be read):
        // the current branch, development* and the newest hotfix. A refresh (after a fetch) keeps what is picked.
        const valid = (s?.branches ?? []).filter((n) => have.has(n));
        next[k] = { enabled: s?.enabled ?? true, custom: s?.custom, branches: valid.length > 0 || !init || s?.custom ? valid : defaultSelection(d.options, d.current) };
      }
      setData(nextData);
      selRef.current = next;
      setSel(next);
      setLoading(false);
    },
    [],
  );

  // On open and when the workspace (or a tier folder) changes.
  useEffect(() => {
    setResult(null);
    setFetchErrors({});
    void reload(true);
  }, [profile.id, pathKey, reload]);

  const patch = (k: TierKey, p: Partial<{ enabled: boolean; branches: string[]; custom: boolean }>) => commit({ ...selRef.current, [k]: { enabled: true, branches: [], ...selRef.current[k], ...p } });

  const detected = query.trim() ? detectQuery(query) : null;
  const plan = TIER_KEYS.filter((k) => profile.tiers[k].path && sel[k]?.enabled);
  const anyEnabled = plan.length > 0;
  const blockedReason = busy
    ? ""
    : fetching.length > 0
      ? "A fetch is running"
      : !detected || detected.value === ""
        ? "Enter a Jira id, commit hash or text"
        : !anyEnabled
          ? "Turn on at least one tier"
          : "";
  const canRun = !busy && blockedReason === "";

  const start = async () => {
    if (!canRun) return;
    cancelled.current = false;
    setBusy(true);
    setError("");
    setProgress("Starting...");
    try {
      const r = await runTrace({ profile, options, tiers: plan.map((k) => ({ tier: k, branches: sel[k]!.branches })), query, since, onProgress: setProgress, isCancelled: () => cancelled.current });
      if (!cancelled.current) setResult(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const doCherry = async (t: TierTrace) => {
    cancelled.current = false;
    setBusy(true);
    setProgress("Checking cherry-picks...");
    try {
      const next = await checkCherryPicks({ tier: t, limit: options.cherryAllLimit, skipOlder: options.skipOlder, onProgress: setProgress, isCancelled: () => cancelled.current });
      if (!cancelled.current) setResult((r) => (r ? { ...r, tiers: r.tiers.map((x) => (x.tier === next.tier ? next : x)) } : r));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const doFetch = async (list: TierKey[]) => {
    setConfirm(null);
    setFetching(list);
    setFetchErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !list.includes(k as TierKey))));
    await Promise.all(
      list.map(async (k) => {
        const err = await fetchOrigin(profile.tiers[k].path);
        if (err) setFetchErrors((e) => ({ ...e, [k]: err }));
        setFetching((f) => f.filter((x) => x !== k));
      }),
    );
    await reload(false);
  };

  const withPath = TIER_KEYS.filter((k) => profile.tiers[k].path);
  const blockHint = "Fetch is blocked. Allow it in Settings > Git > Commands (Fetch origin).";

  return (
    <div className="flex flex-col gap-4">
      <Tabs value={mode} onValueChange={(v) => setMode(v as "trace" | "compare")}>
        <TabsList>
          <TabsTrigger value="trace">Trace</TabsTrigger>
          <TabsTrigger value="compare">Compare</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className={cn(mode !== "compare" && "hidden")}>
        <ComparePanel settings={settings} options={options} onOptionsChange={changeOptions} />
      </div>
      <div className={cn("flex flex-col gap-4", mode !== "trace" && "hidden")}>
      <section aria-label="Trace" className="bg-card flex flex-col border">
        <PanelHeader
          title="Trace"
          actions={
            <div className="flex items-center gap-2">
              <Hint label={fetchBlocked ? blockHint : "Fetch origin in every tier with a folder"} wrap>
                <Button variant="outline" disabled={fetchBlocked || busy || fetching.length > 0 || withPath.length === 0} onClick={() => setConfirm(withPath)}>
                  <CloudDownload /> Fetch all
                </Button>
              </Hint>
              {busy ? (
                <Button onClick={() => (cancelled.current = true)}>
                  <Square /> Stop
                </Button>
              ) : (
                <Hint label={blockedReason} wrap>
                  <Button disabled={!canRun} onClick={() => void start()}>
                    <Search /> Trace
                  </Button>
                </Hint>
              )}
              <TraceOptionsPopover options={options} onChange={changeOptions} disabled={busy} />
            </div>
          }
        >
          {detected && detected.value && <span className="text-muted-foreground text-xs tracking-wider uppercase">{KIND_LABEL[detected.kind]}</span>}
        </PanelHeader>
        <div className="grid grid-cols-1 items-end gap-3 border-b px-5 py-4 md:grid-cols-[minmax(0,1fr)_11rem]">
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="field-label">Change</span>
            <Input
              variant="box"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void start()}
              placeholder="Jira id (NTPSFC-1199), commit hash, or text"
              className="font-mono text-xs"
              aria-label="Jira id, commit hash or text to trace"
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="field-label">Since</span>
            <Input variant="box" type="date" value={since} onChange={(e) => setSince(e.target.value)} className="text-xs" aria-label="Only commits since" disabled={detected?.kind === "hash"} />
          </label>
        </div>
        {busy && <div className="text-muted-foreground truncate border-b px-5 py-2 font-mono text-xs">{progress}</div>}
        {error && (
          <div role="alert" className="text-danger border-b px-5 py-2 text-sm">
            {error}
          </div>
        )}
        <div className="flex flex-col">
          {TIER_KEYS.map((k) => {
            const path = profile.tiers[k].path;
            const d = data[k];
            const s = sel[k] ?? { enabled: false, branches: [] };
            const on = !!path && s.enabled;
            const age = d ? fetchAge(d.fetchedAt) : null;
            const isFetching = fetching.includes(k);
            return (
              <div key={k} className="border-b last:border-b-0">
                <div className={cn("grid min-h-10 grid-cols-[1.25rem_4.5rem_minmax(5rem,11rem)_minmax(0,1fr)_auto_auto_auto] items-center gap-3 px-5 py-1 text-xs")}>
                  <input type="checkbox" className="accent-foreground size-3.5" checked={on} disabled={!path || busy} aria-label={`Include ${tierRole(k)}`} onChange={(e) => patch(k, { enabled: e.target.checked })} />
                  <span className="field-label">{tierRole(k)}</span>
                  <Hint label={path || "No folder set"}>
                    <span className="text-muted-foreground min-w-0 truncate font-mono text-meta">{tierLabel(profile, k)}</span>
                  </Hint>
                  {path ? <BranchPicker options={d?.options ?? []} current={d?.current ?? ""} selected={s.branches} onChange={(b) => patch(k, { branches: b, custom: true })} loading={loading} disabled={!on} /> : <span />}
                  {path && age ? (
                    <Hint label="Time of the last git fetch. Remote branches show the state of that fetch.">
                      <span className={cn("flex shrink-0 items-center gap-1 text-meta whitespace-nowrap tabular-nums", age.stale ? "text-warning" : "text-muted-foreground")}>
                        {age.stale && <AlertTriangle className="size-3" />}
                        {age.text}
                      </span>
                    </Hint>
                  ) : (
                    <span />
                  )}
                  <Hint label={fetchBlocked ? blockHint : `Fetch origin (${tierRole(k)})`} wrap>
                    <Button size="icon" variant="outline" aria-label={`Fetch ${tierRole(k)}`} disabled={!path || fetchBlocked || busy || fetching.length > 0} onClick={() => setConfirm([k])}>
                      <CloudDownload className={cn(isFetching && "animate-pulse motion-reduce:animate-none")} />
                    </Button>
                  </Hint>
                  <Hint label="Reset to the default: current branch, development* and the newest hotfix" wrap>
                    <Button size="icon" variant="outline" aria-label={`Reset ${tierRole(k)} branches`} disabled={!on || !d || busy} onClick={() => d && patch(k, { branches: defaultSelection(d.options, d.current), custom: false })}>
                      <RotateCcw />
                    </Button>
                  </Hint>
                </div>
                {fetchErrors[k] && (
                  <div role="alert" className="text-danger max-h-32 overflow-auto px-5 pb-2 pl-[8.5rem] text-xs break-words whitespace-pre-wrap">
                    {fetchErrors[k]}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {!result && !busy && (
        <Empty className="bg-card border p-5">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GitCommitHorizontal />
            </EmptyMedia>
            <EmptyTitle>Nothing traced yet</EmptyTitle>
            <EmptyDescription>Enter a change to see which branches contain it, including cherry-picks. Tracing reads local git data only; Fetch updates the origin branches.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {result && <ResultPanel result={result} options={options} busy={busy} onCherry={(t) => void doCherry(t)} />}

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="max-w-md" showClose={false}>
          <DialogHeader>
            <DialogTitle>Fetch from origin?</DialogTitle>
            <DialogDescription>
              Runs <span className="font-mono">git fetch --prune origin</span> in {(confirm ?? []).map(tierRole).join(", ")}. It updates the origin/* branches (and removes ones deleted on the remote); your branches and files are not touched. If git needs a login, it fails and the error is shown.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button onClick={() => confirm && void doFetch(confirm)}>
              <CloudDownload /> Fetch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}
