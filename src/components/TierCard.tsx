import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { TierResult, TierStatus } from "@/lib/runner";
import { cn } from "@/lib/utils";

const STATUS_STYLE: Record<TierStatus, string> = {
  idle: "bg-muted text-muted-foreground",
  running: "bg-sky-500/20 text-sky-300 animate-pulse",
  passed: "bg-emerald-500/20 text-emerald-300",
  failed: "bg-red-500/20 text-red-300",
  skipped: "bg-zinc-500/20 text-zinc-300",
  cancelled: "bg-amber-500/20 text-amber-300",
};

export function formatDuration(ms?: number): string {
  if (ms === undefined) return "-";
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

interface Props {
  label: string;
  folder: string;
  selected: boolean;
  result?: TierResult;
  /** Re-render each second while running so the duration ticks. */
  now: number;
}

export function TierCard({ label, folder, selected, result, now }: Props) {
  const status = result?.status ?? "idle";
  const duration =
    status === "running" && result?.startedAt ? now - result.startedAt : result?.durationMs;
  return (
    <Card className={cn("flex-1 gap-2 py-4", !selected && "opacity-50")}>
      <CardHeader className="px-4">
        <CardTitle className="flex items-center justify-between text-base">
          {label}
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium capitalize", STATUS_STYLE[status])}>
            {status}
          </span>
        </CardTitle>
        <div className="text-muted-foreground truncate font-mono text-xs" title={folder}>
          {folder || "(no folder set)"}
        </div>
      </CardHeader>
      <CardContent className="space-y-1 px-4 text-xs">
        <div className="text-muted-foreground">Duration: {formatDuration(duration)}</div>
        {result?.reason && status === "failed" && (
          <div className="line-clamp-3 text-red-300" title={result.reason}>
            {result.reason}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
