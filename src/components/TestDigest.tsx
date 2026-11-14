import { AlertTriangle, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { rerunCommand } from "@/lib/reports";
import type { TierResult } from "@/lib/runner";
import type { TierKey } from "@/lib/settings";

interface Props {
  tiers: Partial<Record<TierKey, TierResult>>;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  /** Absolute tier folders, used to prefix copied rerun commands with `cd`. */
  tierPaths: Record<TierKey, string>;
  /** Args of the build mode last run (e.g. the IT profile), reused in rerun commands. */
  modeArgs: string;
  offline: boolean;
}

/** Failed tests per tier (from surefire/failsafe reports) and crash files, with copy-rerun actions. */
export function TestDigest({ tiers, tierKeys, tierLabels, tierPaths, modeArgs, offline }: Props) {
  const shown = tierKeys.filter((k) => {
    const r = tiers[k];
    return r && ((r.digest && r.digest.failed.length > 0) || r.crashed);
  });
  if (shown.length === 0) return null;
  return (
    <section aria-label="Failed tests" className="bg-card max-h-56 shrink-0 space-y-4 overflow-auto rounded-xl border p-3.5 text-xs shadow-sm">
      {shown.map((k) => {
        const r = tiers[k]!;
        const d = r.digest;
        return (
          <div key={k} className="space-y-1.5">
            <div className="flex items-baseline gap-2">
              <h3 className="text-sm font-semibold">{tierLabels[k]}</h3>
              {d && (
                <span className="text-muted-foreground tabular-nums">
                  {d.tests} tests, {d.failures} failures, {d.errors} errors, {d.skipped} skipped
                </span>
              )}
            </div>
            {r.crashed && (
              <div className="text-warning bg-warning/10 border-warning/30 rounded-md border px-2.5 py-2">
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
            {d?.failed.map((t, i) => {
              const cmd = rerunCommand(t, tierPaths[k], modeArgs, offline);
              return (
                <div key={i} className="hover:bg-secondary/40 flex items-start gap-2 rounded-md px-1.5 py-1">
                  <div className="min-w-0 flex-1" title={t.trace}>
                    <span className="text-danger font-mono">
                      {t.className}#{t.method}
                    </span>
                    {t.module && <span className="text-muted-foreground"> [{t.module}]</span>}
                    <div className="text-muted-foreground truncate">{t.message}</div>
                  </div>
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
