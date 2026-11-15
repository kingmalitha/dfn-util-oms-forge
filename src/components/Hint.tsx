import type { ReactElement, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const MAX_LINES = 30;

/**
 * Themed tooltip (the only tooltip in the app; never a native `title`).
 * - Works on any child that forwards a ref (button, span, label, tab trigger, SVG element) via `asChild`.
 * - `label` can be multi-line (newlines kept, capped at 30 lines with "…and N more"), long paths wrap. A falsy label shows nothing.
 * - `wrap`: for a disabled control (Radix tooltips do not fire on disabled elements): the control is wrapped
 *   in a focusable span that carries the tooltip, so the reason still shows.
 * Keep the control's aria-label when the tooltip was its only accessible name.
 */
export function Hint({
  label,
  kbd,
  side,
  wrap,
  children,
}: {
  label?: ReactNode;
  kbd?: string;
  side?: "top" | "right" | "bottom" | "left";
  wrap?: boolean;
  children: ReactElement;
}) {
  if (typeof label === "string") {
    const lines = label.split("\n");
    if (lines.length > MAX_LINES) label = lines.slice(0, MAX_LINES).join("\n") + `\n…and ${lines.length - MAX_LINES} more`;
  }
  const has = label !== undefined && label !== null && label !== false && label !== "";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {wrap ? (
          <span tabIndex={has ? 0 : undefined} className="inline-flex max-w-full">
            {children}
          </span>
        ) : (
          children
        )}
      </TooltipTrigger>
      {has && (
        <TooltipContent side={side} className="max-w-[28rem]">
          <span className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-line">{label}</span>
          {kbd && (
            <kbd data-slot="kbd" className="text-muted-foreground border px-1 font-mono text-[10px] tracking-wider">
              {kbd}
            </kbd>
          )}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
