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
  idle: { text: "text-muted-foreground", ring: "border-border", dot: "bg-muted-foreground/40", soft: "" },
  running: { text: "text-brand", ring: "border-border", dot: "bg-brand", soft: "" },
  passed: { text: "text-success", ring: "border-border", dot: "bg-success", soft: "" },
  failed: { text: "text-danger", ring: "border-border", dot: "bg-danger", soft: "" },
  skipped: { text: "text-muted-foreground", ring: "border-border", dot: "bg-muted-foreground/40", soft: "" },
  cancelled: { text: "text-warning", ring: "border-border", dot: "bg-warning", soft: "" },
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
      return <Check className="size-3" />;
    case "failed":
      return <X className="size-3" />;
    case "cancelled":
      return <Ban className="size-3" />;
    case "skipped":
      return <Minus className="size-3" />;
    default:
      return <Circle className="size-2.5" />;
  }
}

/** Status tag: glyph plus word, so state never relies on colour alone. */
export function StatusBadge({ status, className }: { status: TierStatus; className?: string }) {
  const tone = STATUS_TONE[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-widest uppercase",
        tone.text,
        className,
      )}
    >
      <StatusGlyph status={status} />
      {STATUS_LABEL[status]}
    </span>
  );
}
