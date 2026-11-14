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
  /** Tier role in caps (CORE, COUNTRY, CUSTOM). */
  role: string;
  selected: boolean;
  result?: TierResult;
  /** Re-render each second while running so the duration ticks. */
  now: number;
}

export function TierCard({ label, path, role, selected, result, now }: Props) {
  const status = result?.status ?? "idle";
  const tone = STATUS_TONE[status];
  const duration = status === "running" && result?.startedAt ? now - result.startedAt : result?.durationMs;
  const d = result?.digest;
  return (
    <section
      aria-label={`${label}, ${status}`}
      className={cn(
        "bg-card relative min-w-0 flex-1 overflow-hidden border p-5 transition-colors",
        tone.ring,
        !selected && "opacity-45",
      )}
    >
      {/* Left rail carries the state colour. */}
      <span className={cn("absolute inset-y-0 left-0 w-0.5", tone.dot)} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="panel-title">
            {role}
            {selected ? "" : " (not selected)"}
          </h2>
          <div className="text-muted-foreground mt-1 truncate text-sm" title={label}>
            {label}
          </div>
        </div>
        <StatusBadge status={status} />
      </div>
      <div className="mt-4 flex items-center gap-1">
        <PathText path={path} className="flex-1" />
        <CopyButton text={path} label="Copy folder path" />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-px">
        <div className="bg-secondary px-3 py-2.5">
          <div className="field-label">Duration</div>
          <div className="mt-1 text-xl font-bold tabular-nums">{formatDuration(duration)}</div>
        </div>
        <div className="bg-secondary px-3 py-2.5">
          <div className="field-label">Tests</div>
          <div className="mt-1 text-xl font-bold tabular-nums">{d && d.tests > 0 ? d.tests : "-"}</div>
          <div className="text-muted-foreground mt-0.5 min-h-4 text-[11px]">
            {d && d.failures + d.errors > 0 && <span className="text-danger">{d.failures + d.errors} failed</span>}
            {result?.crashed && <span className="text-warning ml-2">VM crash</span>}
          </div>
        </div>
      </div>
      {result?.reason && status === "failed" && (
        <div className="text-danger mt-3 line-clamp-3 text-xs" title={result.reason}>
          {result.reason}
        </div>
      )}
      {/* Thin progress line. */}
      <span className="bg-border absolute inset-x-0 bottom-0 h-px" aria-hidden />
      <span
        className={cn(
          "absolute bottom-0 left-0 h-px",
          tone.dot,
          status === "idle" || status === "skipped" ? "w-0" : "w-full",
          status === "running" && "animate-pulse",
        )}
        aria-hidden
      />
    </section>
  );
}
