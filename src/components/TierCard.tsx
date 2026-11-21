import { GitBranch } from "lucide-react";
import { CopyButton } from "@/components/PathText";
import { StatusBadge, STATUS_TONE } from "@/components/status";
import type { GitInfo } from "@/lib/git";
import type { TierResult } from "@/lib/runner";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/Hint";
import { formatDuration } from "@/lib/duration";

export { formatDuration };

/** Running clock, e.g. 2:14, or 1:02:14 from one hour up. */
function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const sec = String(s % 60).padStart(2, "0");
  if (s >= 3600) return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${sec}`;
  return `${Math.floor(s / 60)}:${sec}`;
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
}

/** Parent folder with a trailing separator; the folder name itself is the label line. */
function parentPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const i = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return i > 0 ? trimmed.slice(0, i + 1) : trimmed;
}

export function TierCard({ label, path, role, selected, result, git, now }: Props) {
  const status = result?.status ?? "idle";
  const tone = STATUS_TONE[status];
  const duration = status === "running" && result?.startedAt ? now - result.startedAt : result?.durationMs;
  // Unselected: body dims, the role title stays at full strength.
  const dim = selected ? "" : "opacity-60";
  const running = status === "running";
  const elapsed = duration === undefined || status === "idle" || status === "skipped" ? "" : running ? formatClock(duration) : formatDuration(duration);
  return (
    <section
      aria-label={`${label}, ${status}`}
      className={cn(
        "bg-card relative min-w-0 flex-1 overflow-hidden border px-4 py-2.5 transition-colors",
        tone.ring,
      )}
    >
      {/* Left rail carries the state colour. */}
      <span className={cn("absolute inset-y-0 left-0 w-0.5", tone.dot)} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="panel-title truncate">
            {role}
            {selected ? "" : <span className="text-muted-foreground"> (not selected)</span>}
          </h2>
          <Hint label={label}>
            <div className={cn("text-muted-foreground truncate text-sm", dim)}>
              {label}
            </div>
          </Hint>
        </div>
        <div className={cn("flex shrink-0 items-center gap-1.5", dim)}>
          <StatusBadge status={status} />
          {elapsed && <span className="text-muted-foreground text-xs tabular-nums">· {elapsed}</span>}
        </div>
      </div>
      <div className={dim}>
      <div className="mt-2 flex items-center gap-1">
        {path ? (
          <Hint label={path}>
            <span className="text-muted-foreground min-w-0 flex-1 truncate font-mono text-xs">
              {parentPath(path)}
            </span>
          </Hint>
        ) : (
          <span className="text-muted-foreground flex-1 font-mono text-xs italic">No folder set</span>
        )}
        <CopyButton text={path} label="Copy folder path" />
      </div>
      <GitLine git={git} />
      {(result?.crashed || (result?.reason && status === "failed")) && (
      <div className="mt-2 flex items-center gap-2 text-xs">
        {result?.crashed && <span className="text-warning shrink-0">VM crash</span>}
        {result?.reason && status === "failed" && (
          <Hint label={result.reason}>
            <span className="text-danger truncate">
              {result.reason}
            </span>
          </Hint>
        )}
      </div>
      )}
      </div>
      {/* Thin progress line. */}
      <span className="bg-border absolute inset-x-0 bottom-0 h-px" aria-hidden />
      <span
        className={cn(
          "absolute bottom-0 left-0 h-px w-full origin-left transition-transform duration-300 ease-out",
          tone.dot,
          status === "idle" || status === "skipped" ? "scale-x-0" : "scale-x-100",
          status === "running" && "animate-[pulse_1.6s_cubic-bezier(0.4,0,0.6,1)_infinite]",
        )}
        aria-hidden
      />
    </section>
  );
}

/** Only the branch name; the GIT popup in the header has the full detail. The line is always reserved so the card does not jump. */
function GitLine({ git }: { git?: GitInfo }) {
  if (!git) return <div className="text-muted-foreground mt-2 min-h-5 text-xs">Reading git...</div>;
  if (!git.ok) {
    return (
      <Hint label={git.error}>
        <div className="text-muted-foreground mt-2 flex min-h-5 items-center gap-1.5 text-xs">
          <GitBranch className="size-3.5 shrink-0" /> <span className="truncate">Git unavailable{git.error ? `: ${git.error}` : ""}</span>
        </div>
      </Hint>
    );
  }
  const branch = git.branch || `detached @ ${git.hash ?? "?"}`;
  return (
    <div className="mt-2 flex min-h-5 items-center gap-1.5 text-xs">
      <GitBranch className="text-muted-foreground size-3.5 shrink-0" />
      <Hint label={branch}>
        <span className="truncate font-mono">
          {branch}
        </span>
      </Hint>
    </div>
  );
}
