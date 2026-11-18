import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { AlertTriangle, ArrowLeftRight, ChevronDown, GitCompareArrows, Square } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CompareResultBlock, DEFAULT_FILTERS, STATE, type CompareFilters } from "@/components/trace/CompareResult";
import { RefList, type RefGroupData, type RefItem } from "@/components/trace/RefList";
import { TraceOptionsPopover } from "@/components/trace/TraceOptionsPopover";
import { commonPrefix, shortBranchName, compareBranches, loadMoreCompare, fetchAge, groupBranches, listTierBranches, listTierRefs, readFetchedAt, type BranchOption, type CompareResult, type CompareState, type RawRef, type TraceOpts } from "@/lib/trace";
import { loadCompareSelections, saveCompareSelections, type CompareSelections } from "@/lib/traceStore";
import { TIER_KEYS, getActiveProfile, tierLabel, tierRole, type Settings, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

interface TierData {
  refs: RawRef[];
  options: BranchOption[];
  current: string;
  fetchedAt: Date | "unknown";
}

/** Rows rendered per group before "Show more" (search always covers all refs). */
const PAGE = 100;

/** Single-select picker over the refs of one repo (local and origin rows apart), grouped like the Trace branch picker. */
function RefPicker({ data, value, onChange, disabled, label }: { data?: TierData; value?: string; onChange: (label: string) => void; disabled: boolean; label: string }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState<Record<string, number>>({});
  const [kind, setKind] = useState<"branches" | "tags">("branches");
  const tags = useMemo(() => (data?.refs ?? []).filter((r) => r.tag), [data]);
  const shownTags = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? tags.filter((r) => r.name.toLowerCase().includes(t)) : tags;
  }, [tags, q]);
  const byName = useMemo(() => {
    const m = new Map<string, RawRef[]>();
    for (const r of data?.refs ?? []) if (!r.tag) m.set(r.name, [...(m.get(r.name) ?? []), r]);
    for (const list of m.values()) list.sort((x, y) => Number(y.remote) - Number(x.remote));
    return m;
  }, [data]);
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    const opts = data?.options ?? [];
    return groupBranches(t ? opts.filter((o) => o.name.toLowerCase().includes(t)) : opts, data?.current ?? "");
  }, [data, q]);

  const pick = (r: RawRef, meta: ReactNode, label: string): RefItem => ({
    key: r.ref,
    label,
    selected: r.label === value,
    meta,
    onSelect: () => {
      onChange(r.label);
      setOpen(false);
    },
  });
  const tagGroups: RefGroupData[] =
    shownTags.length === 0
      ? []
      : [
          {
            id: "tags",
            label: "Tags",
            count: shownTags.length,
            items: shownTags.slice(0, more.tags ?? PAGE).map((r) => pick(r, r.tipDate > 0 && <span className="text-muted-foreground text-2xs shrink-0 tabular-nums">{new Date(r.tipDate * 1000).toLocaleDateString()}</span>, r.name)),
            left: shownTags.length - (more.tags ?? PAGE),
          },
        ];
  const branchGroups: RefGroupData[] = groups.map((g) => {
    const shown = more[g.id] ?? PAGE;
    return {
      id: g.id,
      label: g.label,
      count: g.items.length,
      items: g.items.slice(0, shown).flatMap((o) => (byName.get(o.name) ?? []).map((r) => pick(r, <span className="text-muted-foreground text-2xs shrink-0 font-mono tracking-wider">{r.remote ? "O" : "L"}</span>, r.label))),
      left: g.items.length - shown,
    };
  });

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setQ("");
          setMore({});
          setKind(value?.startsWith("tags/") ? "tags" : "branches");
        }
      }}
    >
      <Hint label={value} wrap>
        <PopoverPrimitive.Trigger asChild>
          <Button type="button" size="sm" variant="outline" disabled={disabled} aria-label={label} className="w-full min-w-0 justify-between gap-2 px-3 text-xs font-normal normal-case tracking-normal">
            <span className={cn("min-w-0 truncate font-mono", !value && "text-muted-foreground")}>{value ?? "Choose a branch or tag"}</span>
            <ChevronDown className="shrink-0" />
          </Button>
        </PopoverPrimitive.Trigger>
      </Hint>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="start" sideOffset={4} className="bg-popover text-popover-foreground z-50 flex w-[34rem] max-w-[90vw] flex-col gap-2 popover-motion border p-3 shadow-none outline-none">
          <div className="flex gap-2">
            <div className="flex shrink-0 border" role="tablist" aria-label="Branches or tags">
              {(["branches", "tags"] as const).map((x) => (
                <button key={x} type="button" role="tab" aria-selected={kind === x} onClick={() => setKind(x)} className={cn("field-label focus-ring px-3", kind === x ? "bg-foreground text-background" : "hover:bg-accent")}>
                  {x === "branches" ? `Branches (${data?.options.length ?? 0})` : `Tags (${tags.length})`}
                </button>
              ))}
            </div>
            <Input variant="box" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === "branches" ? "Search branches" : "Search tags"} aria-label={kind === "branches" ? "Search branches" : "Search tags"} className="text-xs" />
          </div>
          <RefList groups={kind === "tags" ? tagGroups : branchGroups} ariaLabel={kind === "tags" ? "Tags" : "Branches"} empty={kind === "tags" ? "No tags." : "No branches."} onMore={(id) => setMore((m) => ({ ...m, [id]: (m[id] ?? PAGE) + PAGE }))} />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/** The default A: the checked-out branch; the default B: origin's development* branch, else a local one. */
function defaults(d: TierData): { a?: string; b?: string } {
  const labels = new Set(d.refs.map((r) => r.label));
  const dev = d.refs.filter((r) => !r.tag && /^development/i.test(r.name)).sort((x, y) => Number(y.remote) - Number(x.remote) || x.name.localeCompare(y.name))[0];
  return { a: d.current && labels.has(d.current) ? d.current : undefined, b: dev?.label };
}

/** Compare mode of the Trace page: the commits on branch A that are not on branch B, per tier repo, as a flat list. */
export function ComparePanel({ settings, options, onOptionsChange }: { settings: Settings; options: TraceOpts; onOptionsChange: (o: TraceOpts) => void }) {
  const profile = getActiveProfile(settings);
  const pathKey = TIER_KEYS.map((k) => profile.tiers[k].path).join("|");
  const [data, setData] = useState<Partial<Record<TierKey, TierData>>>({});
  const [sel, setSel] = useState<CompareSelections>({});
  const selRef = useRef<CompareSelections>({});
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<Partial<Record<TierKey, CompareResult>>>({});
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState<CompareFilters>(DEFAULT_FILTERS);
  const [progress, setProgress] = useState<Partial<Record<TierKey, string>>>({});
  const cancelled = useRef(false);
  const loadId = useRef(0);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const commit = useCallback((next: CompareSelections) => {
    selRef.current = next;
    setSel(next);
    void saveCompareSelections(profileRef.current.id, next);
  }, []);

  // On open and when the workspace (or a tier folder) changes: read the refs and the remembered picks; picks that no longer exist fall back to the defaults.
  useEffect(() => {
    const id = ++loadId.current;
    const p = profileRef.current;
    setResults({});
    setLoading(true);
    void (async () => {
      const stored = await loadCompareSelections(p.id);
      const entries = await Promise.all(
        TIER_KEYS.map(async (k) => {
          const path = p.tiers[k].path;
          if (!path) return [k, undefined] as const;
          const [b, refs, fetchedAt] = await Promise.all([listTierBranches(path).catch(() => ({ options: [] as BranchOption[], current: "" })), listTierRefs(path).catch(() => [] as RawRef[]), readFetchedAt(path)]);
          return [k, { ...b, refs, fetchedAt }] as const;
        }),
      );
      if (id !== loadId.current) return;
      const nextData: Partial<Record<TierKey, TierData>> = {};
      const next: CompareSelections = {};
      for (const [k, d] of entries) {
        if (!d) continue;
        nextData[k] = d;
        const have = new Set(d.refs.map((r) => r.label));
        const def = defaults(d);
        const s = stored[k];
        next[k] = { enabled: s?.enabled ?? true, a: s?.a && have.has(s.a) ? s.a : def.a, b: s?.b && have.has(s.b) ? s.b : def.b };
      }
      setData(nextData);
      selRef.current = next;
      setSel(next);
      setLoading(false);
    })();
  }, [profile.id, pathKey]);

  const patch = (k: TierKey, p: Partial<{ enabled: boolean; a: string; b: string }>) => commit({ ...selRef.current, [k]: { enabled: true, ...selRef.current[k], ...p } });

  const plan = TIER_KEYS.filter((k) => profile.tiers[k].path && sel[k]?.enabled && sel[k]?.a && sel[k]?.b);
  const blockedReason = busy ? "" : plan.length === 0 ? "Turn on a tier and pick branch A and branch B" : "";

  const runTier = (k: TierKey) =>
    compareBranches({
      path: profile.tiers[k].path,
      a: sel[k]!.a!,
      b: sel[k]!.b!,
      limit: options.compareLimit,
      offset: 0,
      excludePrefixes: options.excludePrefixes,
      lookbackDays: options.compareLookbackDays,
      onProgress: (t) => setProgress((x) => ({ ...x, [k]: t })),
      isCancelled: () => cancelled.current,
    });

  const start = async () => {
    if (busy || plan.length === 0) return;
    cancelled.current = false;
    setBusy(true);
    setResults({});
    try {
      const done = await Promise.all(plan.map(async (k) => [k, await runTier(k)] as const));
      if (!cancelled.current) setResults(Object.fromEntries(done));
    } finally {
      setBusy(false);
      setProgress({});
    }
  };

  const loadMore = async (k: TierKey, side: "a" | "b") => {
    const prev = results[k];
    if (busy || !prev) return;
    cancelled.current = false;
    setBusy(true);
    try {
      const r = await loadMoreCompare({
        path: profile.tiers[k].path,
        result: prev,
        side,
        limit: options.compareLimit,
        excludePrefixes: options.excludePrefixes,
        lookbackDays: options.compareLookbackDays,
        onProgress: (t) => setProgress((x) => ({ ...x, [k]: t })),
        isCancelled: () => cancelled.current,
      });
      if (!cancelled.current) setResults((x) => ({ ...x, [k]: r.error ? prev : r }));
    } finally {
      setBusy(false);
      setProgress({});
    }
  };

  const shown = TIER_KEYS.filter((k) => results[k]);
  const authors = useMemo(() => {
    const set = new Set<string>();
    for (const r of Object.values(results)) for (const x of [...r.sideA.commits, ...r.sideB.commits]) if (x.author) set.add(x.author);
    return [...set].sort((x, y) => x.localeCompare(y));
  }, [results]);
  const setState = (st: CompareState, on: boolean) => setFilters((f) => ({ ...f, states: { ...f.states, [st]: on } }));
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Compare branches" className="bg-card flex flex-col border">
        <PanelHeader
          title="Compare branches"
          actions={
            busy ? (
              <Button size="sm" onClick={() => (cancelled.current = true)}>
                <Square /> Cancel
              </Button>
            ) : (
              <>
                <Hint label={blockedReason} wrap>
                  <Button size="sm" disabled={blockedReason !== ""} onClick={() => void start()}>
                    <GitCompareArrows /> Compare
                  </Button>
                </Hint>
                <TraceOptionsPopover mode="compare" options={options} onChange={onOptionsChange} />
              </>
            )
          }
        />
        <div className="text-muted-foreground border-b px-5 py-2 text-xs">See what each branch has that the other doesn't. Origin branches are as of the last fetch.</div>
        <div className="flex flex-col">
          {TIER_KEYS.map((k) => {
            const path = profile.tiers[k].path;
            if (!path) return null;
            const d = data[k];
            const s = sel[k] ?? { enabled: false };
            const on = s.enabled;
            const age = d ? fetchAge(d.fetchedAt) : null;
            return (
              <div key={k} className="grid min-h-10 grid-cols-[1.25rem_4.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b px-5 py-2 text-xs last:border-b-0 min-[900px]:grid-cols-[1.25rem_4.5rem_minmax(5rem,9rem)_minmax(0,1fr)_auto_minmax(0,1fr)_auto] min-[900px]:gap-3 min-[900px]:py-1">
                <input type="checkbox" className="accent-foreground size-3.5" checked={on} disabled={busy} aria-label={`Include ${tierRole(k)}`} onChange={(e) => patch(k, { enabled: e.target.checked })} />
                <span className="field-label">{tierRole(k)}</span>
                <Hint label={path}>
                  <span className="text-muted-foreground col-span-2 min-w-0 truncate font-mono text-meta min-[900px]:col-auto">{tierLabel(profile, k)}</span>
                </Hint>
                <div className="col-span-3 flex min-w-0 items-center gap-2 min-[900px]:col-auto">
                  <span className="field-label">A</span>
                  <RefPicker data={d} value={s.a} onChange={(v) => patch(k, { a: v })} disabled={!on || busy || loading} label={`Branch A (${tierRole(k)})`} />
                </div>
                <Hint label="Swap A and B" wrap>
                  <Button size="icon" variant="outline" aria-label={`Swap A and B (${tierRole(k)})`} disabled={!on || busy || !s.a || !s.b} onClick={() => patch(k, { a: s.b, b: s.a })}>
                    <ArrowLeftRight />
                  </Button>
                </Hint>
                <div className="col-span-3 flex min-w-0 items-center gap-2 min-[900px]:col-auto">
                  <span className="field-label">B</span>
                  <RefPicker data={d} value={s.b} onChange={(v) => patch(k, { b: v })} disabled={!on || busy || loading} label={`Branch B (${tierRole(k)})`} />
                </div>
                {age ? (
                  <Hint label="Time of the last git fetch. Remote branches show the state of that fetch.">
                    <span className={cn("flex shrink-0 items-center gap-1 text-meta whitespace-nowrap tabular-nums", age.stale ? "text-warning" : "text-muted-foreground")}>
                      {age.stale && <AlertTriangle className="size-3" />}
                      {age.text}
                    </span>
                  </Hint>
                ) : (
                  <span />
                )}
              </div>
            );
          })}
        </div>
        {busy && <div className="text-muted-foreground truncate border-t px-5 py-2 font-mono text-xs">{Object.entries(progress).map(([k, t]) => `${tierRole(k as TierKey)}: ${t}`).join("   ")}</div>}
      </section>

      {shown.length === 0 && !busy && (
        <Empty className="bg-card border p-5">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GitCompareArrows />
            </EmptyMedia>
            <EmptyTitle>Nothing compared yet</EmptyTitle>
            <EmptyDescription>Pick two branches or tags per tier and press Compare.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {shown.length > 0 && (
        <div role="search" aria-label="Filter commits" className="bg-card flex flex-wrap items-center gap-x-4 gap-y-2 border px-5 py-2 text-xs">
          <div className="flex items-center gap-1">
            {(Object.keys(STATE) as CompareState[]).map((st) => (
              <Hint key={st} label={STATE[st].label} wrap>
                <Button type="button" size="sm" variant={filters.states[st] ? "default" : "outline"} aria-pressed={filters.states[st]} onClick={() => setState(st, !filters.states[st])}>
                  <span className={cn("font-mono", !filters.states[st] && STATE[st].text)}>{STATE[st].glyph}</span> {STATE[st].chip}
                </Button>
              </Hint>
            ))}
          </div>
          <Input variant="box" value={filters.query} onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))} placeholder="Search subject, hash, Jira id" aria-label="Search commits" className="w-64 text-xs" />
          <Select value={filters.author || "__all"} onValueChange={(v) => setFilters((f) => ({ ...f, author: v === "__all" ? "" : v }))}>
            <SelectTrigger size="sm" aria-label="Author filter" className="w-44 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">All authors</SelectItem>
              {authors.map((a) => (
                <SelectItem key={a} value={a}>
                  {a}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-foreground size-3.5" checked={filters.showExcluded} onChange={(e) => setFilters((f) => ({ ...f, showExcluded: e.target.checked }))} />
            Show excluded
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-foreground size-3.5" checked={filters.hideMatched} onChange={(e) => setFilters((f) => ({ ...f, hideMatched: e.target.checked }))} />
            Hide matched
          </label>
        </div>
      )}

      {shown.map((k) => (
        <CompareResultBlock key={k} k={k} r={results[k]!} limit={options.compareLimit} busy={busy} onMore={(side) => void loadMore(k, side)} label={tierLabel(profile, k)} prefix={commonPrefix(data[k]?.options ?? [])} short={shortBranchName} filters={filters} />
      ))}
    </div>
  );
}
