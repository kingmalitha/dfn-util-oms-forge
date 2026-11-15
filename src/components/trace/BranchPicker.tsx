import { useMemo, useState } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { ChevronDown } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { commonPrefix, groupBranches, shortBranchName, type BranchOption } from "@/lib/trace";

interface Props {
  /** Refs of this repo only, local and origin merged by name. */
  options: BranchOption[];
  /** Checked-out branch ("Current" group). */
  current: string;
  selected: string[];
  onChange: (names: string[]) => void;
  loading: boolean;
  /** Tier off: the trigger shows "Tier off" and does not open. */
  disabled: boolean;
}

/** Rows rendered per group before "Show more" (repos can have thousands of refs; search always covers all of them). */
const PAGE = 100;

const tag = (o: BranchOption) => (o.local && o.remote ? "L+O" : o.remote ? "O" : "L");

/** Per-repo branch multiselect. The trigger shows a summary (first branch and +N); picking happens in the popover. */
export function BranchPicker({ options, current, selected, onChange, loading, disabled }: Props) {
  const [q, setQ] = useState("");
  const [more, setMore] = useState<Record<string, number>>({});
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    return groupBranches(t ? options.filter((o) => o.name.toLowerCase().includes(t)) : options, current);
  }, [options, current, q]);
  const prefix = useMemo(() => commonPrefix(options), [options]);
  const sel = new Set(selected);
  const toggle = (n: string) => onChange(sel.has(n) ? selected.filter((x) => x !== n) : [...selected, n]);

  const row = (n: string, o?: BranchOption) => (
    <label key={n} className="hover:bg-accent flex cursor-pointer items-center gap-2 border-b px-3 py-1.5 text-xs last:border-b-0">
      <input type="checkbox" className="accent-foreground size-3.5 shrink-0" checked={sel.has(n)} onChange={() => toggle(n)} />
      <span className="min-w-0 flex-1 truncate font-mono">{n}</span>
      {o && <span className="text-muted-foreground shrink-0 font-mono text-[10px] tracking-wider">{tag(o)}</span>}
    </label>
  );

  const summary = disabled ? (
    <span className="text-muted-foreground italic">Tier off</span>
  ) : selected.length === 0 ? (
    <span className="text-muted-foreground">{loading ? "Loading..." : "All branches"}</span>
  ) : (
    <>
      <span className="min-w-0 truncate font-mono">{shortBranchName(selected[0], prefix)}</span>
      {selected.length > 1 && <span className="text-muted-foreground shrink-0 font-mono text-[10px]">+{selected.length - 1}</span>}
    </>
  );

  const trigger = (
    <Button type="button" size="sm" variant="outline" disabled={disabled} aria-label="Choose branches" className="w-full min-w-0 justify-between gap-2 px-3 text-xs font-normal normal-case tracking-normal">
      <span className="flex min-w-0 items-center gap-2">{summary}</span>
      <ChevronDown className="shrink-0" />
    </Button>
  );

  return (
    <PopoverPrimitive.Root
      onOpenChange={(o) => {
        if (o) {
          setQ("");
          setMore({});
        }
      }}
    >
      <Hint label={selected.length > 0 ? selected.join("\n") : undefined} wrap>
        <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      </Hint>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="start" sideOffset={4} className="bg-popover text-popover-foreground z-50 flex w-[34rem] max-w-[90vw] flex-col gap-2 border p-3 shadow-none outline-none">
          <Input variant="box" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${options.length} branches`} aria-label="Search branches" className="text-xs" />
          <div className="max-h-80 overflow-y-auto border" role="listbox" aria-multiselectable="true" aria-label="Branches">
            {selected.length > 0 && (
              <div>
                <div className="field-label bg-surface-input sticky top-0 z-10 flex items-center justify-between border-b px-3 py-1">
                  <span>Selected ({selected.length})</span>
                  <button type="button" onClick={() => onChange([])} className="text-muted-foreground hover:text-foreground tracking-wider uppercase underline-offset-4 outline-none hover:underline focus-visible:underline">
                    Clear
                  </button>
                </div>
                {selected.slice(0, PAGE).map((n) => row(n, options.find((o) => o.name === n)))}
                {selected.length > PAGE && <div className="text-muted-foreground border-b px-3 py-1.5 text-xs">and {selected.length - PAGE} more</div>}
              </div>
            )}
            {groups.length === 0 && <div className="text-muted-foreground px-3 py-4 text-xs">{loading ? "Loading..." : "No branches."}</div>}
            {groups.map((g) => {
              const shown = more[g.id] ?? PAGE;
              return (
                <div key={g.id}>
                  <div className="field-label bg-surface-input sticky top-0 z-10 border-b px-3 py-1">
                    {g.label} ({g.items.length})
                  </div>
                  {g.items.slice(0, shown).map((o) => row(o.name, o))}
                  {g.items.length > shown && (
                    <button type="button" onClick={() => setMore((m) => ({ ...m, [g.id]: shown + PAGE }))} className="text-muted-foreground hover:text-foreground hover:bg-accent w-full border-b px-3 py-1.5 text-left text-xs outline-none">
                      Show more ({g.items.length - shown} left; search finds all)
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
