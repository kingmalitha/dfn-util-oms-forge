import { useState } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SettingsGroupDef } from "./shared";

interface Props {
  groups: SettingsGroupDef[];
  activeGroup: string;
  activeSection: string;
  onSelect: (group: string, section?: string) => void;
}

/** Secondary navigation: groups (expandable) with their sections as sub-items, plus a name filter. */
export function SettingsNav({ groups, activeGroup, activeSection, onSelect }: Props) {
  const [query, setQuery] = useState("");
  // Groups the user collapsed; the active group is expanded unless it is in here.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const q = query.trim().toLowerCase();

  const visible = groups
    .map((g) => {
      if (!q || g.label.toLowerCase().includes(q)) return { g, sections: g.sections };
      return { g, sections: g.sections.filter((s) => s.label.toLowerCase().includes(q)) };
    })
    .filter((x) => x.sections.length > 0);

  const isOpen = (id: string) => (q ? true : id === activeGroup ? !collapsed.has(id) : expanded.has(id));

  const toggle = (id: string) => {
    if (id !== activeGroup) {
      setExpanded((s) => new Set(s).add(id));
      setCollapsed((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
      onSelect(id);
      return;
    }
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  return (
    <nav aria-label="Settings" className="flex w-[216px] shrink-0 flex-col border-r border-[#1f1f1f] bg-log">
      <div className="p-3">
        <label className="relative block">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search settings"
            aria-label="Search settings"
            className="placeholder:text-muted-foreground focus-visible:ring-ring/50 h-8 w-full border border-[#262626] bg-transparent pr-2 pl-7 text-xs outline-none focus-visible:ring-2"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {visible.length === 0 && <div className="text-muted-foreground px-2 py-2 text-xs">No matching settings.</div>}
        {visible.map(({ g, sections }) => {
          const open = isOpen(g.id);
          const Chevron = open ? ChevronDown : ChevronRight;
          return (
            <div key={g.id} className="mb-1">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => (q ? onSelect(g.id) : toggle(g.id))}
                className={cn(
                  "focus-visible:ring-ring/50 flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] font-semibold tracking-[0.14em] uppercase outline-none transition-colors focus-visible:ring-2",
                  g.id === activeGroup ? "text-[#e5e5e5]" : "text-[#737373] hover:text-[#e5e5e5]",
                )}
              >
                <Chevron className="size-3.5 shrink-0" strokeWidth={1.5} />
                <span className="truncate">{g.label}</span>
              </button>
              {open && (
                <div className="mt-0.5 flex flex-col gap-px">
                  {sections.map((s) => {
                    const active = g.id === activeGroup && s.id === activeSection;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        aria-current={active ? "location" : undefined}
                        onClick={() => onSelect(g.id, s.id)}
                        className={cn(
                          "focus-visible:ring-ring/50 truncate border py-1.5 pr-2 pl-7 text-left text-[13px] outline-none transition-colors focus-visible:ring-2",
                          active
                            ? "border-[#2a2a2a] bg-[#1a1a1a] text-[#e5e5e5]"
                            : "border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]",
                        )}
                      >
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
