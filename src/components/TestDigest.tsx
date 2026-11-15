import { useState } from "react";
import { AlertTriangle, Copy, ExternalLink, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { openFailedTest, openFrame, type OpenResult } from "@/lib/ide";
import { rerunCommand, type FailedTest } from "@/lib/reports";
import type { TierResult } from "@/lib/runner";
import { tierRole, type IdeConfig, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

/** Narrows the list to one tier and/or one module (module "" is the tier root). */
export interface TestFilter {
  tier?: TierKey;
  module?: string;
}

interface Props {
  tiers: Partial<Record<TierKey, TierResult>>;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  /** Absolute tier folders, used to prefix copied rerun commands with `cd`. */
  tierPaths: Record<TierKey, string>;
  /** Args of the build mode last run (e.g. the IT profile), reused in rerun commands. */
  modeArgs: string;
  offline: boolean;
  /** Each tier's saved extra args, added to rerun commands (like a "Run test" run). */
  tierExtraArgs?: Record<TierKey, string>;
  /** Shows a "Run" button per failed test (the live run screen only). */
  onRunTest?: (tier: TierKey, test: FailedTest) => void;
  /** Disables the Run buttons while a build runs. */
  busy?: boolean;
  /** Shown instead of nothing when there are no failures (the Tests page). */
  emptyText?: string;
  /** Only list failed tests of this tier/module; a chip shows it and clears it via onClearFilter. */
  filter?: TestFilter;
  onClearFilter?: () => void;
  /** IDE for "Open"; without it the open buttons and clickable stack frames are not shown. */
  ide?: IdeConfig;
  /** Extra classes for the panel (e.g. a taller max height). */
  className?: string;
}

/** Failed tests per tier (from surefire/failsafe reports) and crash files, with copy-rerun actions. */
export function TestDigest({ tiers, tierKeys, tierLabels, tierPaths, modeArgs, offline, tierExtraArgs, onRunTest, busy, emptyText, filter, onClearFilter, ide, className }: Props) {
  const [note, setNote] = useState<OpenResult | null>(null);
  const show = (p: Promise<OpenResult>) => void p.then(setNote);
  const inFilter = (k: TierKey, t: FailedTest) => (!filter?.tier || filter.tier === k) && (filter?.module === undefined || t.module === filter.module);
  const shown = tierKeys.filter((k) => {
    const r = tiers[k];
    if (filter?.tier && filter.tier !== k) return false;
    if (filter?.module !== undefined) return !!r?.digest?.failed.some((t) => inFilter(k, t));
    return r && ((r.digest && r.digest.failed.length > 0) || r.crashed);
  });
  const chip = filter && (filter.tier || filter.module !== undefined) && (
    <button
      type="button"
      onClick={onClearFilter}
      aria-label="Clear failed tests filter"
      className="bg-secondary hover:bg-accent flex items-center gap-1.5 self-start border px-2 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-white/40"
    >
      Filtered: {[filter.tier && tierRole(filter.tier), filter.module !== undefined && (filter.module || "(root)")].filter(Boolean).join(" · ")}
      <X className="size-3" />
    </button>
  );
  if (shown.length === 0) {
    const none = filter ? "No failed tests match this filter." : emptyText;
    return chip || none ? (
      <div className="flex flex-col gap-2">
        {chip}
        {none && <p className="text-muted-foreground text-xs">{none}</p>}
      </div>
    ) : null;
  }
  return (
    <section aria-label="Failed tests" className={cn("bg-card max-h-56 shrink-0 space-y-5 overflow-auto border p-5 text-xs", className)}>
      {chip}
      {note && (
        <div role="status" className={cn("flex items-center gap-2", note.ok ? "text-muted-foreground" : "text-warning")}>
          <span className="min-w-0 flex-1 break-all">{note.message}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNote(null)} className="shrink-0 outline-none hover:opacity-80">
            <X className="size-3" />
          </button>
        </div>
      )}
      {shown.map((k) => {
        const r = tiers[k]!;
        const d = r.digest;
        return (
          <div key={k} className="space-y-1.5">
            <div className="flex items-baseline gap-2">
              <h3 className="panel-title">{tierLabels[k]}</h3>
              {d && (
                <span className="text-muted-foreground tabular-nums">
                  {d.tests} tests, {d.failures} failures, {d.errors} errors, {d.skipped} skipped
                </span>
              )}
            </div>
            {r.crashed && (
              <div className="text-warning bg-secondary border-warning/30 border px-3 py-2.5">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="size-3.5" /> Forked VM crash detected
                </div>
                {r.crashFiles && r.crashFiles.length > 0 ? (
                  <ul className="text-muted-foreground mt-1 font-mono">
                    {r.crashFiles.map((f) => (
                      <li key={f.copy} title={f.source}>
                        {f.copy}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-muted-foreground mt-0.5">No crash files were found.</div>
                )}
              </div>
            )}
            {d?.failed.filter((t) => inFilter(k, t)).map((t, i) => {
              const cmd = rerunCommand(t, tierPaths[k], modeArgs, offline, tierExtraArgs?.[k]);
              return (
                <div key={i} className="hover:bg-secondary flex items-start gap-2 px-2 py-1.5">
                  <div className="min-w-0 flex-1" title={t.trace}>
                    {ide ? (
                      <button
                        type="button"
                        className="text-danger text-left font-mono outline-none hover:underline focus-visible:underline"
                        title="Open in IDE"
                        onClick={() => show(openFailedTest(ide, tierPaths[k], t))}
                      >
                        {t.className}#{t.method}
                      </button>
                    ) : (
                      <span className="text-danger font-mono">
                        {t.className}#{t.method}
                      </span>
                    )}
                    {t.module && <span className="text-muted-foreground"> [{t.module}]</span>}
                    <div className="text-muted-foreground truncate">{t.message}</div>
                    {ide && t.trace && (
                      <details className="mt-1">
                        <summary className="text-muted-foreground cursor-pointer select-none">Stack trace</summary>
                        <pre className="mt-1 max-h-48 overflow-auto font-mono whitespace-pre-wrap">
                          {t.trace.split("\n").map((line, j) => {
                            const m = /^\s*at\s+([\w.$]+)\.[^\s(.]+\(\w+\.java:(\d+)\)/.exec(line);
                            return m ? (
                              <button
                                key={j}
                                type="button"
                                className="block text-left outline-none hover:underline focus-visible:underline"
                                title="Open in IDE"
                                onClick={() => show(openFrame(ide, tierPaths[k], t.module, m[1], Number(m[2])))}
                              >
                                {line}
                              </button>
                            ) : (
                              <div key={j}>{line}</div>
                            );
                          })}
                        </pre>
                      </details>
                    )}
                  </div>
                  {ide && (
                    <Button size="icon" variant="ghost" className="size-7" aria-label="Open in IDE" title="Open in IDE" onClick={() => show(openFailedTest(ide, tierPaths[k], t))}>
                      <ExternalLink />
                    </Button>
                  )}
                  {onRunTest && (
                    <Button size="sm" variant="ghost" className="h-7" disabled={busy} title="Run only this test" onClick={() => onRunTest(k, t)}>
                      <Play /> Run
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" className="h-7" title={cmd} onClick={() => void navigator.clipboard.writeText(cmd)}>
                    <Copy /> Copy rerun
                  </Button>
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
