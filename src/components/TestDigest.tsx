import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { rerunCommand } from "@/lib/reports";
import type { TierResult } from "@/lib/runner";
import type { TierKey } from "@/lib/settings";

interface Props {
  tiers: Partial<Record<TierKey, TierResult>>;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
}

/** Failed tests per tier (from surefire/failsafe reports) and crash files, with copy-rerun actions. */
export function TestDigest({ tiers, tierKeys, tierLabels }: Props) {
  const shown = tierKeys.filter((k) => {
    const r = tiers[k];
    return r && ((r.digest && r.digest.failed.length > 0) || r.crashed);
  });
  if (shown.length === 0) return null;
  return (
    <div className="max-h-56 space-y-3 overflow-auto rounded-md border p-3 text-xs">
      {shown.map((k) => {
        const r = tiers[k]!;
        const d = r.digest;
        return (
          <div key={k} className="space-y-1">
            <div className="font-medium">
              {tierLabels[k]}
              {d && (
                <span className="text-muted-foreground font-normal">
                  {" "}
                  - {d.tests} tests, {d.failures} failures, {d.errors} errors, {d.skipped} skipped
                </span>
              )}
            </div>
            {r.crashed && (
              <div className="text-amber-300">
                Forked VM crash detected.
                {r.crashFiles && r.crashFiles.length > 0 ? (
                  <ul className="font-mono">
                    {r.crashFiles.map((f) => (
                      <li key={f.copy} title={f.source}>
                        {f.copy}
                      </li>
                    ))}
                  </ul>
                ) : (
                  " No crash files found."
                )}
              </div>
            )}
            {d?.failed.map((t, i) => {
              const cmd = rerunCommand(t);
              return (
                <div key={i} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1" title={t.trace}>
                    <span className="text-red-300">
                      {t.className}#{t.method}
                    </span>
                    {t.module && <span className="text-muted-foreground"> [{t.module}]</span>}
                    <div className="text-muted-foreground truncate">{t.message}</div>
                  </div>
                  <Button size="sm" variant="ghost" title={cmd} onClick={() => void navigator.clipboard.writeText(cmd)}>
                    <Copy /> Copy rerun
                  </Button>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
