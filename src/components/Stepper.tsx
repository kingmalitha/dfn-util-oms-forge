import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface StepItem {
  label: string;
  /** Can be opened by the user. */
  enabled: boolean;
  /** Status dot colour class (e.g. `bg-success`), shown after the label. */
  dot?: string;
  /** Number tile in the danger colour. */
  bad?: boolean;
  /** Short text in the danger colour after the label (e.g. "3 failed"). */
  badge?: string;
}

interface Props {
  steps: StepItem[];
  step: number;
  onStep: (i: number) => void;
  /** Furthest step reached: connectors before it are drawn solid. */
  reached: number;
  label: string;
}

/** Numbered step bar shared by the Release and Build pages. */
export function Stepper({ steps, step, onStep, reached, label }: Props) {
  return (
    <ol className="bg-card flex items-center border px-5 py-3" aria-label={label}>
      {steps.map((s, i) => {
        const active = i === step;
        const done = i < step;
        return (
          <li key={s.label} className="flex min-w-0 items-center last:flex-none sm:flex-1 last:sm:flex-none">
            <button
              type="button"
              disabled={!s.enabled && !active}
              aria-current={active ? "step" : undefined}
              onClick={() => {
                if (!active) onStep(i);
              }}
              className={cn("flex min-w-0 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default", active ? "cursor-default" : "hover:text-foreground", !s.enabled && !active && "opacity-40")}
            >
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center border text-xs transition-colors duration-150 font-semibold tabular-nums",
                  active && "bg-foreground text-background border-foreground",
                  !active && done && "border-foreground/60",
                  s.bad && "border-danger text-danger bg-transparent",
                )}
              >
                {done && !active ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className={cn("field-label min-w-0 truncate", active ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
              {s.dot && <span className={cn("size-2 shrink-0 rounded-full", s.dot)} aria-hidden />}
              {s.badge && <span className="text-danger shrink-0 text-xs tabular-nums">{s.badge}</span>}
            </button>
            {i < steps.length - 1 && <span className={cn("mx-3 hidden h-px flex-1 transition-colors duration-150 sm:block", i < reached ? "bg-foreground/60" : "bg-border")} aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
