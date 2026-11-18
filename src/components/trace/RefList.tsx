import type { KeyboardEvent, ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface RefItem {
  key: string;
  label: string;
  /** Right-aligned small text (origin tag, date). */
  meta?: ReactNode;
  selected: boolean;
  onSelect: () => void;
}

export interface RefGroupData {
  id: string;
  label: string;
  /** Total refs in the group, shown in the header. */
  count: number;
  items: RefItem[];
  /** Refs hidden behind "Show more". */
  left?: number;
  /** Right side of the header (for example Clear). */
  headerAction?: ReactNode;
  footer?: ReactNode;
}

interface Props {
  groups: RefGroupData[];
  /** Multi select shows check boxes; single select highlights the picked row. */
  multi?: boolean;
  ariaLabel: string;
  empty: ReactNode;
  /** Show the empty text; defaults to "no groups". */
  showEmpty?: boolean;
  onMore: (groupId: string) => void;
}

/** ArrowUp/ArrowDown move focus between options and "Show more"; Enter and Space select (native button). */
function navigate(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const els = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-nav]"));
  const i = els.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  els[Math.max(0, Math.min(els.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
}

/** Grouped, scrollable option list shared by the branch and ref pickers. */
export function RefList({ groups, multi, ariaLabel, empty, showEmpty, onMore }: Props) {
  let first = true;
  return (
    <div className="max-h-80 overflow-y-auto border" role="listbox" aria-multiselectable={multi || undefined} aria-label={ariaLabel} onKeyDown={navigate}>
      {(showEmpty ?? groups.length === 0) && <div className="text-muted-foreground px-3 py-4 text-xs">{empty}</div>}
      {groups.map((g) => (
        <div key={g.id} role="group" aria-label={g.label}>
          <div className="field-label bg-surface-input sticky top-0 z-10 flex items-center justify-between border-b px-3 py-1">
            <span>
              {g.label} ({g.count})
            </span>
            {g.headerAction}
          </div>
          {g.items.map((it) => {
            const tab = first ? 0 : -1;
            first = false;
            return (
              <button key={it.key} type="button" role="option" aria-selected={it.selected} data-nav tabIndex={tab} onClick={it.onSelect} className={cn("focus-ring hover:bg-accent flex w-full items-center gap-2 border-b px-3 py-1.5 text-left text-xs", !multi && it.selected && "bg-accent")}>
                {multi && <span className="grid size-3.5 shrink-0 place-items-center border">{it.selected && <Check className="size-3" />}</span>}
                <span className="min-w-0 flex-1 truncate font-mono">{it.label}</span>
                {it.meta}
              </button>
            );
          })}
          {g.footer}
          {!!g.left && g.left > 0 && (
            <button type="button" data-nav onClick={() => onMore(g.id)} className="focus-ring text-muted-foreground hover:text-foreground hover:bg-accent w-full border-b px-3 py-1.5 text-left text-xs">
              Show more ({g.left} left; search finds all)
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
