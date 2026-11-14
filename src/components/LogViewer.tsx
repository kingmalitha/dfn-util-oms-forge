import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, ChevronUp, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { lineLevel, type LogLine, type LogStore } from "@/lib/logstore";
import type { TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

const ROW = 18;
const OVERSCAN = 20;

const LEVEL_CLASS = {
  error: "text-red-400",
  warn: "text-amber-300",
  info: "text-sky-300",
  plain: "text-foreground/80",
} as const;

interface Props {
  store: LogStore;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
}

/** Virtualized log view: only the visible rows are in the DOM, so large Maven output stays cheap. */
export function LogViewer({ store, tierKeys, tierLabels }: Props) {
  const version = useSyncExternalStore(store.subscribe, store.getVersion);
  const [tab, setTab] = useState<"all" | TierKey>("all");
  const [query, setQuery] = useState("");
  const [matchPos, setMatchPos] = useState(0);
  const [autoScroll, setAutoScroll] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  const box = useRef<HTMLDivElement>(null);

  // `version` changes whenever the store has new lines; the arrays are mutated in place.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines: LogLine[] = useMemo(
    () => (tab === "all" ? store.all.slice() : store.all.filter((l) => l.tier === tab)),
    [version, tab, store],
  );

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return [] as number[];
    const out: number[] = [];
    for (let i = 0; i < lines.length; i++) if (lines[i].text.toLowerCase().includes(q)) out.push(i);
    return out;
  }, [lines, q]);
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const currentMatch = matches.length ? matches[Math.min(matchPos, matches.length - 1)] : -1;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = box.current;
    if (autoScroll && el) el.scrollTop = el.scrollHeight;
  }, [lines.length, autoScroll]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    if (autoScroll && el.scrollHeight - el.scrollTop - el.clientHeight > 40) setAutoScroll(false);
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
          matchSet.has(i) && "bg-yellow-500/15",
          i === currentMatch && "bg-yellow-500/40",
        )}
        style={{ top: i * ROW, height: ROW, lineHeight: `${ROW}px` }}
      >
        {l.text}
      </div>,
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {(["all", ...tierKeys] as const).map((k) => (
            <Button key={k} size="sm" variant={tab === k ? "secondary" : "ghost"} onClick={() => setTab(k)}>
              {k === "all" ? "All" : tierLabels[k]}
            </Button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMatchPos(0);
            }}
            onKeyDown={(e) => e.key === "Enter" && step(e.shiftKey ? -1 : 1)}
            placeholder="Search log"
            className="h-8 w-48"
          />
          <span className="text-muted-foreground w-16 text-xs tabular-nums">
            {q ? `${matches.length ? Math.min(matchPos, matches.length - 1) + 1 : 0}/${matches.length}` : ""}
          </span>
          <Button size="icon" variant="ghost" className="size-8" onClick={() => step(-1)} title="Previous match">
            <ChevronUp />
          </Button>
          <Button size="icon" variant="ghost" className="size-8" onClick={() => step(1)} title="Next match">
            <ChevronDown />
          </Button>
          <Button size="sm" variant="outline" onClick={jumpFirstError} title="Jump to first [ERROR] line">
            <AlertCircle /> First error
          </Button>
          <label className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
            Auto-scroll
          </label>
        </div>
      </div>
      <div
        ref={box}
        onScroll={onScroll}
        className="bg-background relative min-h-0 flex-1 overflow-auto rounded-md border font-mono text-xs"
      >
        <div className="relative" style={{ height: lines.length * ROW }}>
          {rows}
        </div>
      </div>
      <div className="text-muted-foreground text-xs">
        {lines.length.toLocaleString()} lines
        {store.dropped > 0 &&
          ` (oldest ${store.dropped.toLocaleString()} dropped from view; the full log is saved in the run folder)`}
      </div>
    </div>
  );
}
