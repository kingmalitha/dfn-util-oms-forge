import { useEffect, useState } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { SlidersHorizontal } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { DEFAULT_TRACE_OPTS, type TraceOpts } from "@/lib/trace";

interface Props {
  options: TraceOpts;
  onChange: (o: TraceOpts) => void;
  disabled?: boolean;
}

const changed = (o: TraceOpts) => (Object.keys(DEFAULT_TRACE_OPTS) as (keyof TraceOpts)[]).some((k) => JSON.stringify(o[k]) !== JSON.stringify(DEFAULT_TRACE_OPTS[k]));

function Row({ title, cost, checked, onChange, children }: { title: string; cost: string; checked: boolean; onChange: (v: boolean) => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
      <label className="flex items-center justify-between gap-4">
        <span className="text-xs">{title}</span>
        <Switch checked={checked} onCheckedChange={onChange} aria-label={title} />
      </label>
      <span className="text-muted-foreground text-xs">{cost}</span>
      {children}
    </div>
  );
}

/** Comma separated list that keeps the raw text while typing. */
function PrefixInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(", "));
  const parse = (x: string) => x.split(",").map((p) => p.trim()).filter(Boolean);
  useEffect(() => {
    if (parse(text).join("\n") !== value.join("\n")) setText(value.join(", "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <Input
      variant="box"
      value={text}
      placeholder="REL"
      className="font-mono text-xs"
      aria-label="Exclude commits whose subject starts with"
      onChange={(e) => {
        setText(e.target.value);
        onChange(parse(e.target.value));
      }}
    />
  );
}

/** Settings icon next to the Trace button: the costly checks as opt-in toggles (stored globally in trace.json). */
export function TraceOptionsPopover({ options, onChange, disabled }: Props) {
  const set = (p: Partial<TraceOpts>) => onChange({ ...options, ...p });
  return (
    <PopoverPrimitive.Root>
      <Hint label="Trace options" wrap>
        <PopoverPrimitive.Trigger asChild>
          <Button variant="outline" size="icon" aria-label="Trace options" disabled={disabled} className="relative">
            <SlidersHorizontal />
            {changed(options) && <span className="bg-brand absolute top-1 right-1 size-1.5 rounded-full" role="img" aria-label="Options differ from the defaults" />}
          </Button>
        </PopoverPrimitive.Trigger>
      </Hint>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="end" sideOffset={4} className="bg-popover text-popover-foreground z-50 flex w-96 max-w-[90vw] flex-col gap-3 border p-4 shadow-none outline-none">
          <div className="flex items-center justify-between">
            <h3 className="panel-title">Trace options</h3>
            <Button size="sm" variant="outline" disabled={!changed(options)} onClick={() => onChange({ ...DEFAULT_TRACE_OPTS })}>
              Defaults
            </Button>
          </div>
          <div className="flex flex-col">
            <Row title="Cherry-pick check (selected branches)" cost="One git log per branch. Finds copies with the same patch under another hash." checked={options.cherrySelected} onChange={(v) => set({ cherrySelected: v })} />
            <Row title="Cherry-pick check (all-branches mode)" cost="Runs automatically after the contains step: one git log per branch, for the shown branches plus the most recent others. Off: use the button in the result." checked={options.cherryAll} onChange={(v) => set({ cherryAll: v })}>
              <label className="flex items-center gap-2 pt-1">
                <span className="field-label">Branch limit</span>
                <Input
                  variant="box"
                  type="number"
                  min={5}
                  max={100}
                  value={options.cherryAllLimit}
                  disabled={!options.cherryAll}
                  onChange={(e) => set({ cherryAllLimit: Math.min(100, Math.max(5, Math.round(Number(e.target.value)) || 5)) })}
                  className="w-20 font-mono text-xs"
                  aria-label="Branch limit for the all-branches cherry-pick check"
                />
                <span className="text-muted-foreground text-xs">5 to 100</span>
              </label>
            </Row>
            <Row title="Message mention check (selected branches)" cost="One git log --grep per branch. Finds merge commits and messages that name the query." checked={options.mention} onChange={(v) => set({ mention: v })} />
            <div className="flex flex-col gap-1 border-b py-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs">Exclude commits whose subject starts with</span>
                <PrefixInput value={options.excludePrefixes} onChange={(v) => set({ excludePrefixes: v })} />
              </label>
              <span className="text-muted-foreground text-xs">Comma separated, case-insensitive; the prefix must be followed by a space, | : - or the end. Excluded commits stay listed, unticked, and do not count in the status.</span>
            </div>
            <Row title="Skip branches older than the commit" cost="Free, and saves git calls: a branch whose tip is dated before the commit cannot contain it." checked={options.skipOlder} onChange={(v) => set({ skipOlder: v })} />
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
