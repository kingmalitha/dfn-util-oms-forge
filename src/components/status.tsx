import { Ban, Check, Circle, Minus, X } from "lucide-react";
import type { TierStatus } from "@/lib/runner";
import { cn } from "@/lib/utils";

export const STATUS_LABEL: Record<TierStatus, string> = {
  idle: "Idle",
  running: "Running",
  passed: "Passed",
  failed: "Failed",
  skipped: "Skipped",
  cancelled: "Cancelled",
};

/** Text, border and fill classes per state; the one place state colours are defined. */
export const STATUS_TONE: Record<TierStatus, { text: string; ring: string; dot: string; soft: string }> = {
  idle: { text: "text-muted-foreground", ring: "border-border", dot: "bg-muted-foreground/60", soft: "bg-secondary/50" },
  running: { text: "text-brand", ring: "border-brand/60", dot: "bg-brand", soft: "bg-brand/12" },
  passed: { text: "text-success", ring: "border-success/40", dot: "bg-success", soft: "bg-success/12" },
  failed: { text: "text-danger", ring: "border-danger/50", dot: "bg-danger", soft: "bg-danger/12" },
  skipped: { text: "text-muted-foreground", ring: "border-border", dot: "bg-muted-foreground/50", soft: "bg-secondary/50" },
  cancelled: { text: "text-warning", ring: "border-warning/40", dot: "bg-warning", soft: "bg-warning/12" },
};

function StatusGlyph({ status }: { status: TierStatus }) {
  switch (status) {
    case "running":
      return (
        <span className="relative flex size-2">
          <span className="status-ping bg-brand absolute inset-0 rounded-full" />
          <span className="bg-brand relative size-2 rounded-full" />
        </span>
      );
    case "passed":
      return <Check className="size-3.5" />;
    case "failed":
      return <X className="size-3.5" />;
    case "cancelled":
      return <Ban className="size-3.5" />;
    case "skipped":
      return <Minus className="size-3.5" />;
    default:
      return <Circle className="size-3" />;
  }
}

/** Status pill: glyph plus word, so state never relies on colour alone. */
export function StatusBadge({ status, className }: { status: TierStatus; className?: string }) {
  const tone = STATUS_TONE[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium",
        tone.text,
        tone.ring,
        tone.soft,
        className,
      )}
    >
      <StatusGlyph status={status} />
      {STATUS_LABEL[status]}
    </span>
  );
}
