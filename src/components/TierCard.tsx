import { CopyButton, PathText } from "@/components/PathText";
import { StatusBadge, STATUS_TONE } from "@/components/status";
import type { TierResult } from "@/lib/runner";
import { cn } from "@/lib/utils";

export function formatDuration(ms?: number): string {
  if (ms === undefined) return "-";
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

interface Props {
  label: string;
  /** Absolute tier folder. */
  path: string;
  /** Position in the chain, shown to make the build order obvious. */
  step: number;
  selected: boolean;
  result?: TierResult;
  /** Re-render each second while running so the duration ticks. */
  now: number;
}

export function TierCard({ label, path, step, selected, result, now }: Props) {
  const status = result?.status ?? "idle";
  const tone = STATUS_TONE[status];
  const duration = status === "running" && result?.startedAt ? now - result.startedAt : result?.durationMs;
  const d = result?.digest;
  return (
    <section
      aria-label={`${label}, ${status}`}
      className={cn(
        "bg-card relative min-w-0 flex-1 overflow-hidden rounded-xl border p-3.5 shadow-sm transition-colors",
        tone.ring,
        !selected && "opacity-45",
      )}
    >
      {/* Left rail carries the state colour. */}
      <span className={cn("absolute inset-y-0 left-0 w-1", tone.dot)} aria-hidden />
      <div className="flex items-start justify-between gap-2 pl-1.5">
        <div className="min-w-0">
          <div className="text-muted-foreground text-[11px] font-medium">Step {step}{selected ? "" : " (not selected)"}</div>
          <h2 className="truncate text-base leading-tight font-semibold" title={label}>
            {label}
          </h2>
        </div>
        <StatusBadge status={status} />
      </div>
      <div className="mt-2 flex items-center gap-1 pl-1.5">
        <PathText path={path} className="flex-1" />
        <CopyButton text={path} label="Copy folder path" />
      </div>
      <div className="mt-2.5 flex items-center gap-3 pl-1.5 text-xs">
        <span className="text-muted-foreground tabular-nums">{formatDuration(duration)}</span>
        {d && d.tests > 0 && (
          <span className="text-muted-foreground tabular-nums">
            {d.tests} tests
            {d.failures + d.errors > 0 && <span className="text-danger">, {d.failures + d.errors} failed</span>}
          </span>
        )}
        {result?.crashed && <span className="text-warning">VM crash</span>}
      </div>
      {result?.reason && status === "failed" && (
        <div className="text-danger mt-2 line-clamp-3 pl-1.5 text-xs" title={result.reason}>
          {result.reason}
        </div>
      )}
    </section>
  );
}
