import { useMemo, useState } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { ChevronDown } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RefList, type RefGroupData, type RefItem } from "@/components/trace/RefList";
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

  const item = (n: string, o?: BranchOption): RefItem => ({
    key: n,
    label: n,
    selected: sel.has(n),
    onSelect: () => toggle(n),
    meta: o && <span className="text-muted-foreground text-2xs shrink-0 font-mono tracking-wider">{tag(o)}</span>,
  });
  const listGroups: RefGroupData[] = [
    ...(selected.length > 0
      ? [
          {
            id: "selected",
            label: "Selected",
            count: selected.length,
            items: selected.slice(0, PAGE).map((n) => item(n, options.find((o) => o.name === n))),
            headerAction: (
              <button type="button" onClick={() => onChange([])} className="focus-ring text-muted-foreground hover:text-foreground tracking-wider uppercase underline-offset-4 hover:underline">
                Clear
              </button>
            ),
            footer: selected.length > PAGE ? <div className="text-muted-foreground border-b px-3 py-1.5 text-xs">and {selected.length - PAGE} more</div> : undefined,
          },
        ]
      : []),
    ...groups.map((g) => {
      const shown = more[g.id] ?? PAGE;
      return { id: g.id, label: g.label, count: g.items.length, items: g.items.slice(0, shown).map((o) => item(o.name, o)), left: g.items.length - shown };
    }),
  ];

  const summary = disabled ? (
    <span className="text-muted-foreground italic">Tier off</span>
  ) : selected.length === 0 ? (
    <span className="text-muted-foreground">{loading ? "Loading..." : "All branches"}</span>
  ) : (
    <>
      <span className="min-w-0 truncate font-mono">{shortBranchName(selected[0], prefix)}</span>
      {selected.length > 1 && <span className="text-muted-foreground shrink-0 font-mono text-2xs">+{selected.length - 1}</span>}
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
        <PopoverPrimitive.Content align="start" sideOffset={4} className="bg-popover text-popover-foreground z-50 flex w-[34rem] max-w-[90vw] flex-col gap-2 popover-motion border p-3 shadow-none outline-none">
          <Input variant="box" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${options.length} branches`} aria-label="Search branches" className="text-xs" />
          <RefList groups={listGroups} multi ariaLabel="Branches" empty={loading ? "Loading..." : "No branches."} showEmpty={groups.length === 0} onMore={(id) => setMore((m) => ({ ...m, [id]: (m[id] ?? PAGE) + PAGE }))} />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
