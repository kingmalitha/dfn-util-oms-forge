import { useDeferredValue, type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, ArrowDownToLine, ChevronDown, ChevronUp, Maximize2, Minimize2, Search, Terminal } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyMedia } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { lineLevel, type LogLine, type LogStore } from "@/lib/logstore";
import { onLogAction } from "@/lib/uiBus";
import { tierRole, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

const ROW = 18;
const OVERSCAN = 20;

const LEVEL_CLASS = {
  error: "text-danger",
  warn: "text-warning",
  info: "text-brand",
  plain: "text-foreground/80",
} as const;

interface Props {
  store: LogStore;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  /** Shown when the log is empty. */
  emptyText?: string;
  /** Start without following the tail (for saved logs). */
  initialFollow?: boolean;
  /** Extra header content next to the title (e.g. the Build page step switch). */
  headerExtra?: ReactNode;
}

/** Virtualized log view: only the visible rows are in the DOM, so large Maven output stays cheap. */
export function LogViewer({ store, tierKeys, tierLabels, emptyText = "Maven output appears here once you run a build.", initialFollow = true, headerExtra }: Props) {
  const version = useSyncExternalStore(store.subscribe, store.getVersion);
  const [tab, setTab] = useState<"all" | TierKey>("all");
  const [query, setQuery] = useState("");
  const [matchPos, setMatchPos] = useState(0);
  const [autoScroll, setAutoScroll] = useState(initialFollow);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  const [maximized, setMaximized] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const lastTop = useRef(0);
  const section = useRef<HTMLElement>(null);
  const hadLines = useRef(false);

  // `version` changes whenever the store has new lines; the arrays are mutated in place.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines: LogLine[] = useMemo(
    () => (tab === "all" ? store.all : store.all.filter((l) => l.tier === tab)),
    [version, tab, store],
  );

  const q = useDeferredValue(query.trim().toLowerCase());
  const matches = useMemo(() => {
    if (!q) return [] as number[];
    const out: number[] = [];
    for (let i = 0; i < lines.length; i++) if (lines[i].text.toLowerCase().includes(q)) out.push(i);
    return out;
    // `version` too: for the "all" tab the array is the store's own, mutated in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, q, version]);
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const currentMatch = matches.length ? matches[Math.min(matchPos, matches.length - 1)] : -1;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Maximize/restore and window resizes change the box size: recompute the visible window.
    const sync = () => {
      setHeight(el.clientHeight);
      setScrollTop(el.scrollTop);
    };
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    sync();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!maximized) return;
    // An open dialog or palette handles Esc first (it marks the event as handled).
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && setMaximized(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [maximized]);

  useEffect(() => {
    const el = box.current;
    if (autoScroll && el) el.scrollTop = el.scrollHeight;
    // A new run while following: bring the whole log panel into view, so its tail is not below the page fold.
    if (autoScroll && lines.length > 0 && !hadLines.current) section.current?.scrollIntoView({ block: "end" });
    hadLines.current = lines.length > 0;
  }, [lines.length, version, autoScroll]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    // Only an upward scroll means the user left the tail. While following, new lines can grow the
    // content between our programmatic scroll and its (async) scroll event, so "far from bottom" alone is not intent.
    const movedUp = el.scrollTop < lastTop.current - 2;
    lastTop.current = el.scrollTop;
    if (autoScroll && movedUp && el.scrollHeight - el.scrollTop - el.clientHeight > 40) setAutoScroll(false);
  };

  const jumpTo = (idx: number) => {
    const el = box.current;
    if (!el || idx < 0) return;
    setAutoScroll(false);
    el.scrollTop = Math.max(0, idx * ROW - el.clientHeight / 2);
  };

  const step = (d: 1 | -1) => {
    if (!matches.length) return;
    const next = (matchPos + d + matches.length) % matches.length;
    setMatchPos(next);
    jumpTo(matches[next]);
  };

  const jumpFirstError = () => {
    const i = lines.findIndex((l) => lineLevel(l) === "error");
    if (i >= 0) jumpTo(i);
  };

  // Command palette actions. The handler is kept in a ref so it always sees the current lines.
  const actionRef = useRef<(a: "toggle-maximize" | "first-error" | "focus-search") => void>(() => {});
  actionRef.current = (a) => {
    if (a === "toggle-maximize") setMaximized((m) => !m);
    else if (a === "first-error") jumpFirstError();
    else searchBox.current?.focus();
  };
  useEffect(() => onLogAction((a) => actionRef.current(a)), []);

  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
  const last = Math.min(lines.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN);
  const rows = [];
  for (let i = first; i < last; i++) {
    const l = lines[i];
    rows.push(
      <div
        key={l.n}
        className={cn(
          "absolute left-0 min-w-full px-3 whitespace-pre",
          LEVEL_CLASS[lineLevel(l)],
          matchSet.has(i) && "bg-warning/15",
          i === currentMatch && "bg-warning/35",
        )}
        style={{ top: i * ROW, height: ROW, lineHeight: `${ROW}px` }}
      >
        {l.text}
      </div>,
    );
  }

  return (
    <section
      ref={section}
      aria-label="Build log"
      className={cn(
        "bg-card flex flex-col overflow-hidden border",
        // Maximized: fills the page content area (the `relative` wrapper in App), not the whole window.
        maximized ? "absolute inset-0 z-20" : "min-h-40 flex-1",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-5 py-3">
        <h2 className="panel-title">Build log</h2>
        {headerExtra}
        <Tabs value={tab} onValueChange={(v) => setTab(v as "all" | TierKey)}>
          <TabsList size="sm" aria-label="Log source">
            {(["all", ...tierKeys] as const).map((k) => (
              <Hint key={k} label={k === "all" ? "All tiers" : tierLabels[k]}>
                <TabsTrigger value={k} className="max-w-36">
                  <span className="truncate">{k === "all" ? "ALL" : tierRole(k)}</span>
                </TabsTrigger>
              </Hint>
            ))}
          </TabsList>
        </Tabs>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input
              variant="box"
              ref={searchBox}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setMatchPos(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") step(e.shiftKey ? -1 : 1);
                else if (e.key === "Escape" && query) {
                  // Clear first; a second Escape reaches the maximize/dialog handlers.
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                  setMatchPos(0);
                }
              }}
              placeholder="Search log"
              aria-label="Search log"
              className="w-56 pr-2 pl-7"
            />
          </div>
          <span className="text-muted-foreground min-w-10 text-xs tabular-nums" aria-live="polite">
            {q ? `${matches.length ? Math.min(matchPos, matches.length - 1) + 1 : 0}/${matches.length}` : ""}
          </span>
          <div className="flex gap-1">
            <Hint label="Previous match" kbd="Shift+Enter">
              <Button size="icon-sm" variant="outline" onClick={() => step(-1)} aria-label="Previous match">
                <ChevronUp />
              </Button>
            </Hint>
            <Hint label="Next match" kbd="Enter">
              <Button size="icon-sm" variant="outline" onClick={() => step(1)} aria-label="Next match">
                <ChevronDown />
              </Button>
            </Hint>
          </div>
          <Hint label="Jump to the first [ERROR] line">
            <Button size="sm" variant="outline" onClick={jumpFirstError}>
              <AlertCircle className="text-danger" /> First error
            </Button>
          </Hint>
          <Hint label="Scroll to the last line">
            <Button
              size="icon-sm"
              variant="outline"
              disabled={lines.length === 0}
              onClick={() => {
                const el = box.current;
                if (el) el.scrollTop = el.scrollHeight;
              }}
              aria-label="Go to bottom"
            >
              <ArrowDownToLine />
            </Button>
          </Hint>
          <label className="field-label has-focus-visible:ring-ring/50 flex h-8 cursor-pointer items-center gap-2 border px-2 has-focus-visible:ring-2">
            <Switch checked={autoScroll} onCheckedChange={setAutoScroll} aria-label="Auto-scroll" />
            Follow
          </label>
          <Hint label={maximized ? "Restore" : "Maximize"} kbd={maximized ? "Esc" : undefined}>
            <Button
              size="icon-sm"
              variant="outline"
              onClick={() => setMaximized((m) => !m)}
              aria-label={maximized ? "Restore log (Esc)" : "Maximize log"}
            >
              {maximized ? <Minimize2 /> : <Maximize2 />}
            </Button>
          </Hint>
        </div>
      </div>
      <div
        ref={box}
        onScroll={onScroll}
        tabIndex={0}
        aria-label="Log output"
        className="bg-log focus-visible:ring-ring/50 relative min-h-0 flex-1 overflow-auto font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset"
      >
        {lines.length === 0 ? (
          <Empty compact className="h-full font-sans">
            <EmptyMedia variant="icon">
              <Terminal />
            </EmptyMedia>
            <EmptyDescription>{emptyText}</EmptyDescription>
          </Empty>
        ) : (
          <div className="relative" style={{ height: lines.length * ROW }}>
            {rows}
          </div>
        )}
      </div>
      <div className="text-muted-foreground border-t px-5 py-2 text-xs tabular-nums">
        {lines.length.toLocaleString()} lines
        {store.dropped > 0 &&
          ` (oldest ${store.dropped.toLocaleString()} dropped from view; the full log is saved in the run folder)`}
      </div>
    </section>
  );
}
