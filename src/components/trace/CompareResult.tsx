import { memo, useCallback, useEffect, useRef, useState } from "react";
import { PanelHeader } from "@/components/PanelHeader";
import { Hint } from "@/components/Hint";
import { CopyButton } from "@/components/PathText";
import { Button } from "@/components/ui/button";
import { DOT_CHAR, compareToMarkdown, type CompareCommit, type CompareResult, type CompareState } from "@/lib/trace";
import { tierRole, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

export const STATE: Record<CompareState, { glyph: string; text: string; label: string; chip: string }> = {
  missing: { glyph: DOT_CHAR.missing, text: "text-danger", label: "Missing: not on the other branch", chip: "Missing" },
  equivalent: { glyph: DOT_CHAR.equivalent, text: "text-warning", label: "Equivalent: the same patch is on the other branch under another hash", chip: "Cherry-picked" },
  mentioned: { glyph: "◐", text: "text-brand", label: "Mentioned: its Jira id appears in a commit message on the other branch, but no matching patch", chip: "Same Jira" },
};

export interface CompareFilters {
  states: Record<CompareState, boolean>;
  query: string;
  /** "" = all authors. */
  author: string;
  showExcluded: boolean;
  hideMatched: boolean;
}

export const DEFAULT_FILTERS: CompareFilters = { states: { missing: true, equivalent: true, mentioned: true }, query: "", author: "", showExcluded: false, hideMatched: false };

function passes(x: CompareCommit, f: CompareFilters): boolean {
  if (x.excluded && !f.showExcluded) return false;
  if (!f.states[x.state]) return false;
  if (f.hideMatched && x.match) return false;
  if (f.author && x.author !== f.author) return false;
  const q = f.query.trim().toLowerCase();
  if (q && !(x.subject.toLowerCase().includes(q) || x.hash.toLowerCase().includes(q) || (x.jira ?? "").toLowerCase().includes(q))) return false;
  return true;
}

const Row = memo(function Row({ k, x, otherName, hl, flash, onHover, onJump }: { k: TierKey; x: CompareCommit; otherName: string; hl: boolean; flash: 0 | 1 | 2; onHover: (h: string | undefined) => void; onJump: (hash: string) => void }) {
  const st = STATE[x.state];
  return (
    <div id={`cmp-${k}-${x.hash}`} role="listitem" tabIndex={0} onMouseEnter={() => onHover(x.match)} onMouseLeave={() => onHover(undefined)} onFocus={() => onHover(x.match)} onBlur={() => onHover(undefined)} className={cn("focus-ring flex flex-col gap-0.5 border-b px-4 py-1.5 text-xs transition-colors last:border-b-0 motion-reduce:transition-none", flash === 1 ? "duration-0" : flash === 2 ? "duration-[600ms]" : "duration-150", (hl || flash === 1) && "bg-accent", x.excluded && "opacity-60")}>
      <div className="flex min-w-0 items-center gap-3">
        <Hint label={st.label} wrap>
          <span className={cn("w-4 shrink-0 text-center font-mono text-sm", st.text)}>{st.glyph}</span>
        </Hint>
        <span className="flex shrink-0 items-center gap-1 font-mono">
          {x.short}
          <CopyButton text={x.hash} label="Copy full hash" className="size-6" />
        </span>
        <span className="text-muted-foreground shrink-0 tabular-nums">{x.date ? new Date(x.date * 1000).toLocaleDateString() : ""}</span>
        <span className="text-muted-foreground min-w-0 flex-1 truncate">{x.author}</span>
        {x.match && (
          <Hint label={`Show the counterpart on ${otherName}`} wrap>
            <button type="button" aria-label="Scroll to the counterpart" onClick={() => onJump(x.match!)} className={cn("focus-ring hover:bg-accent grid size-6 shrink-0 place-items-center font-mono text-sm", st.text)}>
              ⇄
            </button>
          </Hint>
        )}
      </div>
      <div className="min-w-0 pl-7">
        <Hint label={x.subject} wrap>
          <span className="block truncate">
            {x.subject}
            {x.excluded && <span className="text-muted-foreground ml-2 text-2xs tracking-wider uppercase">excluded</span>}
          </span>
        </Hint>
      </div>
    </div>
  );
});

function Column({ k, tag, name, full, other, commits, loaded, total, hasMore, filters, hover, flash, setHover, limit, busy, onMore, onJump }: {
  k: TierKey;
  tag: "A" | "B";
  name: string;
  full: string;
  other: string;
  commits: CompareCommit[];
  loaded: number;
  total: number;
  hasMore: boolean;
  filters: CompareFilters;
  hover?: string;
  flash?: { hash: string; phase: 1 | 2 };
  setHover: (h: string | undefined) => void;
  limit: number;
  busy: boolean;
  onMore: () => void;
  onJump: (hash: string) => void;
}) {
  const list = commits.filter((x) => passes(x, filters));
  const count = list.length < loaded ? `${list.length} / ${loaded} (${total})` : loaded === total ? `${total}` : `${loaded} (${total})`;
  return (
    <div className="flex min-w-0 flex-col">
      <div className="bg-surface-input flex items-center gap-2 border-b px-4 py-1.5">
        <span className="field-label min-w-0 truncate">
          Only in {tag} · <Hint label={full} wrap><span className="font-mono normal-case tracking-normal">{name}</span></Hint> · <span className="tabular-nums">{count}</span>
        </span>
      </div>
      {list.length === 0 ? (
        <div className="text-muted-foreground px-4 py-3 text-xs">{loaded === 0 ? `Nothing: every commit of ${full} is on ${other}.` : "No commits match the filters."}</div>
      ) : (
        <div role="list" aria-label={`Only in ${tag}`} className="flex flex-col">
          {list.map((x) => (
            <Row key={x.hash} k={k} x={x} otherName={other} hl={hover === x.hash} flash={flash?.hash === x.hash ? flash.phase : 0} onHover={setHover} onJump={onJump} />
          ))}
        </div>
      )}
      {hasMore && (
        <div className="flex items-center gap-3 border-t px-4 py-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={onMore}>
            Load next {limit}
          </Button>
          <span className="text-muted-foreground text-xs tabular-nums">
            {loaded} of {total} loaded
          </span>
        </div>
      )}
    </div>
  );
}

/** One tier's compare result: header plus two side-by-side columns (stacked below 1100px). */
export function CompareResultBlock({ k, r, label, prefix, short, filters, limit, busy, onMore }: {
  k: TierKey;
  r: CompareResult;
  label: string;
  prefix: string;
  short: (name: string, prefix: string) => string;
  filters: CompareFilters;
  limit: number;
  busy: boolean;
  onMore: (side: "a" | "b") => void;
}) {
  const [hover, setHover] = useState<string>();
  const [flash, setFlash] = useState<{ hash: string; phase: 1 | 2 }>();
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(window.clearTimeout), []);
  const jump = useCallback(
    (hash: string) => {
      document.getElementById(`cmp-${k}-${hash}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
      timers.current.forEach(window.clearTimeout);
      setFlash({ hash, phase: 1 });
      timers.current = [window.setTimeout(() => setFlash({ hash, phase: 2 }), 400), window.setTimeout(() => setFlash(undefined), 1050)];
    },
    [k],
  );
  const nameA = short(r.a, prefix);
  const nameB = short(r.b, prefix);
  return (
    <section aria-label={`${tierRole(k)} compare result`} className="bg-card flex flex-col border">
      <PanelHeader
        title={
          <>
            {tierRole(k)} <span className="text-muted-foreground font-mono text-meta font-normal normal-case tracking-normal">{label}</span>
          </>
        }
        actions={
          <>
            <Hint label={r.commands.join("\n")} wrap>
              <span className="text-muted-foreground text-meta tabular-nums">{(r.ms / 1000).toFixed(1)} s</span>
            </Hint>
            <CopyButton text={compareToMarkdown(r, filters.showExcluded)} label="Copy as Markdown" />
          </>
        }
      />
      {r.error ? (
        <div role="alert" className="text-danger px-5 py-3 text-sm break-words whitespace-pre-wrap">
          {r.error}
        </div>
      ) : (
        <div className="grid grid-cols-1 min-[1100px]:grid-cols-2 min-[1100px]:divide-x">
          <Column k={k} tag="A" name={nameA} full={r.a} other={nameB} commits={r.sideA.commits} loaded={r.sideA.commits.length} total={r.onlyA} hasMore={r.sideA.hasMore} filters={filters} hover={hover} flash={flash} setHover={setHover} limit={limit} busy={busy} onMore={() => onMore("a")} onJump={jump} />
          <Column k={k} tag="B" name={nameB} full={r.b} other={nameA} commits={r.sideB.commits} loaded={r.sideB.commits.length} total={r.onlyB} hasMore={r.sideB.hasMore} filters={filters} hover={hover} flash={flash} setHover={setHover} limit={limit} busy={busy} onMore={() => onMore("b")} onJump={jump} />
        </div>
      )}
    </section>
  );
}
