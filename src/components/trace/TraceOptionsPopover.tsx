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
  /** Which tab the popover belongs to; each shows only its own options. */
  mode?: "trace" | "compare";
}

/** The options each tab shows (and resets with Defaults). */
const KEYS: Record<"trace" | "compare", (keyof TraceOpts)[]> = {
  trace: ["cherrySelected", "cherryAll", "cherryAllLimit", "mention", "excludePrefixes", "skipOlder"],
  compare: ["compareLimit", "compareLookbackDays", "excludePrefixes"],
};

const changed = (o: TraceOpts, keys: (keyof TraceOpts)[]) => keys.some((k) => JSON.stringify(o[k]) !== JSON.stringify(DEFAULT_TRACE_OPTS[k]));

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

/** Number input that keeps the raw text while typing; clamps and commits on blur and Enter. */
function NumberField({ value, min, max, onCommit, disabled, className, label }: { value: number; min: number; max: number; onCommit: (v: number) => void; disabled?: boolean; className?: string; label: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = Math.min(max, Math.max(min, Math.round(Number(text)) || min));
    setText(String(v));
    onCommit(v);
  };
  return (
    <Input
      variant="box"
      type="number"
      min={min}
      max={max}
      value={text}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
      className={className}
      aria-label={label}
    />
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
export function TraceOptionsPopover({ options, onChange, disabled, mode = "trace" }: Props) {
  const set = (p: Partial<TraceOpts>) => onChange({ ...options, ...p });
  const keys = KEYS[mode];
  const isTrace = mode === "trace";
  const title = isTrace ? "Trace options" : "Compare options";
  const reset = () => onChange({ ...options, ...Object.fromEntries(keys.map((k) => [k, DEFAULT_TRACE_OPTS[k]])) });
  return (
    <PopoverPrimitive.Root>
      <Hint label={title} wrap>
        <PopoverPrimitive.Trigger asChild>
          <Button variant="outline" size="icon" aria-label={title} disabled={disabled} className="relative">
            <SlidersHorizontal />
            {changed(options, keys) && <span className="bg-brand absolute top-1 right-1 size-1.5 rounded-full" role="img" aria-label="Options differ from the defaults" />}
          </Button>
        </PopoverPrimitive.Trigger>
      </Hint>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="end" sideOffset={4} className="bg-popover text-popover-foreground z-50 flex w-96 max-w-[90vw] popover-motion flex-col gap-3 border p-4 shadow-none outline-none">
          <div className="flex items-center justify-between">
            <h3 className="panel-title">{title}</h3>
            <Button size="sm" variant="outline" disabled={!changed(options, keys)} onClick={reset}>
              Defaults
            </Button>
          </div>
          <div className="flex flex-col">
            {isTrace && (
              <>
            <Row title="Cherry-pick check (selected branches)" cost="One git log per branch. Finds copies with the same patch under another hash." checked={options.cherrySelected} onChange={(v) => set({ cherrySelected: v })} />
            <Row title="Cherry-pick check (all-branches mode)" cost="Runs automatically after the contains step: one git log per branch, for the shown branches plus the most recent others. Off: use the button in the result." checked={options.cherryAll} onChange={(v) => set({ cherryAll: v })}>
              <label className="flex items-center gap-2 pt-1">
                <span className="field-label">Branch limit</span>
                <NumberField value={options.cherryAllLimit} min={5} max={100} disabled={!options.cherryAll} onCommit={(v) => set({ cherryAllLimit: v })} className="w-20 font-mono text-xs" label="Branch limit for the all-branches cherry-pick check" />
                <span className="text-muted-foreground text-xs">5 to 100</span>
              </label>
            </Row>
            <Row title="Message mention check (selected branches)" cost="One git log --grep per branch. Finds merge commits and messages that name the query." checked={options.mention} onChange={(v) => set({ mention: v })} />
              </>
            )}
            <div className="flex flex-col gap-1 border-b py-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs">Exclude commits whose subject starts with</span>
                <PrefixInput value={options.excludePrefixes} onChange={(v) => set({ excludePrefixes: v })} />
              </label>
              <span className="text-muted-foreground text-xs">Comma separated, case-insensitive; the prefix must be followed by a space, | : - or the end. {isTrace ? "Excluded commits stay listed, unticked, and do not count in the status." : "Excluded commits are hidden unless Show excluded is on."}</span>
            </div>
            {!isTrace && (
            <div className="flex flex-col gap-1 py-3 last:pb-0">
              <label className="flex items-center gap-2">
                <span className="field-label">Page size</span>
                <NumberField value={options.compareLimit} min={10} max={500} onCommit={(v) => set({ compareLimit: v })} className="w-20 font-mono text-xs" label="Commits per page in Compare" />
                <span className="text-muted-foreground text-xs">10 to 500</span>
              </label>
              <span className="text-muted-foreground text-xs">Commits loaded per column at a time. Use Load next for more.</span>
              <label className="flex items-center gap-2 pt-2">
                <span className="field-label">Look back (days)</span>
                <NumberField value={options.compareLookbackDays} min={30} max={3650} onCommit={(v) => set({ compareLookbackDays: v })} className="w-24 font-mono text-xs" label="Look back (days)" />
                <span className="text-muted-foreground text-xs">30 to 3650</span>
              </label>
              <span className="text-muted-foreground text-xs">How far before the oldest listed commit to look for cherry-picks and Jira mentions.</span>
            </div>
            )}
            {isTrace && <Row title="Skip branches older than the commit" cost="Free, and saves git calls: a branch whose tip is dated before the commit cannot contain it." checked={options.skipOlder} onChange={(v) => set({ skipOlder: v })} />}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
