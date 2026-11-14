import { ArrowDown, ArrowUp, GitBranch } from "lucide-react";
import { CopyButton, PathText } from "@/components/PathText";
import { StatusBadge, STATUS_TONE } from "@/components/status";
import type { GitInfo } from "@/lib/git";
import type { TierResult } from "@/lib/runner";
import { cn } from "@/lib/utils";

export function formatDuration(ms?: number): string {
  if (ms === undefined) return "-";
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

/** Running clock, e.g. 2:14. */
function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

interface Props {
  label: string;
  /** Absolute tier folder. */
  path: string;
  /** Tier role in caps (CORE, COUNTRY, CUSTOM). */
  role: string;
  selected: boolean;
  result?: TierResult;
  /** Git state of the tier folder (undefined until first read). */
  git?: GitInfo;
  /** Re-render each second while running so the duration ticks. */
  now: number;
  /** Duration of the last passed run with the same command, if any. */
  lastMs?: number;
}

export function TierCard({ label, path, role, selected, result, git, now, lastMs }: Props) {
  const status = result?.status ?? "idle";
  const tone = STATUS_TONE[status];
  const duration = status === "running" && result?.startedAt ? now - result.startedAt : result?.durationMs;
  const running = status === "running";
  const elapsed = duration === undefined || status === "idle" || status === "skipped" ? "" : running ? formatClock(duration) : formatDuration(duration);
  return (
    <section
      aria-label={`${label}, ${status}`}
      className={cn(
        "bg-card relative min-w-0 flex-1 overflow-hidden border px-4 py-3 transition-colors",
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
          <div className="text-muted-foreground truncate text-sm" title={label}>
            {label}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <StatusBadge status={status} />
          {elapsed && <span className="text-muted-foreground text-xs tabular-nums">· {elapsed}</span>}
        </div>
      </div>
      {lastMs !== undefined && (
        <div className="text-muted-foreground mt-1 text-xs tabular-nums" title="Duration of the last passed run with this command">
          last {formatDuration(lastMs)}
        </div>
      )}
      <div className="mt-2 flex items-center gap-1">
        <PathText path={path} className="flex-1" />
        <CopyButton text={path} label="Copy folder path" />
      </div>
      <GitLine git={git} />
      {result?.crashed && <div className="text-warning mt-2 text-xs">VM crash</div>}
      {result?.reason && status === "failed" && (
        <div className="text-danger mt-2 line-clamp-3 text-xs" title={result.reason}>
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

function GitLine({ git }: { git?: GitInfo }) {
  if (!git) return <div className="text-muted-foreground mt-2 min-h-5 text-xs">Reading git...</div>;
  if (!git.ok) {
    return (
      <div className="text-muted-foreground mt-2 flex min-h-5 items-center gap-1.5 text-xs" title={git.error}>
        <GitBranch className="size-3.5 shrink-0" /> <span className="truncate">Git unavailable{git.error ? `: ${git.error}` : ""}</span>
      </div>
    );
  }
  const branch = git.branch || `detached @ ${git.hash ?? "?"}`;
  const upTitle = git.baseRef ? `${git.ahead} ahead of ${git.baseRef} (cached ref)` : git.baseNote;
  return (
    <div className="mt-2 space-y-0.5 text-xs">
      <div className="flex min-h-5 items-center gap-x-3 gap-y-1">
        <span className="flex min-w-0 items-center gap-1.5 font-mono" title={`${branch}${git.hash ? ` @ ${git.hash}` : ""}`}>
          <GitBranch className="text-muted-foreground size-3.5 shrink-0" />
          <span className="truncate">{branch}</span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2 tabular-nums">
          {git.ahead !== undefined && git.behind !== undefined ? (
            <>
              <span className={git.ahead > 0 ? "" : "text-muted-foreground"} title={upTitle}>
                <ArrowUp className="inline size-3" />
                {git.ahead}
              </span>
              <span className={git.behind > 0 ? "text-warning" : "text-muted-foreground"} title={`${git.behind} behind ${git.baseRef} (cached ref)`}>
                <ArrowDown className="inline size-3" />
                {git.behind}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground" title={git.baseNote}>
              no base
            </span>
          )}
        </span>
      </div>
      <div className="text-muted-foreground flex items-center gap-3">
        <span className={git.tracked > 0 ? "text-warning" : ""}>{git.tracked} changed</span>
        <span>{git.untracked} untracked</span>
      </div>
    </div>
  );
}
