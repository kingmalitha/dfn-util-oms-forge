import { useState } from "react";
import { Check, CheckCircle2, Copy, MinusCircle, RotateCcw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { rerunCommandLines, type RerunOptions, type RerunOutcome, type TierFailures, type UpstreamCheck } from "@/lib/rerunFailed";
import { tierRole, type TierKey } from "@/lib/settings";
import { useCopied } from "@/lib/useCopied";
import { cn } from "@/lib/utils";
import { PanelHeader } from "@/components/PanelHeader";
import { Hint } from "@/components/Hint";

interface BarProps {
  failures: TierFailures[];
  tierPaths: Record<TierKey, string>;
  /** Maven options of one tier, with the "-am" choice of this bar. */
  optsFor: (tier: TierKey, alsoMake: boolean) => RerunOptions;
  /** Runs the failed tests (absent on History: copy only). */
  onRun?: (alsoMake: boolean) => void;
  busy?: boolean;
}

/** "Re-run failed (N)" with the -am choice and a button that copies the per-tier commands. */
export function RerunFailedBar({ failures, tierPaths, optsFor, onRun, busy }: BarProps) {
  const [alsoMake, setAlsoMake] = useState(true);
  const [copied, flashCopied] = useCopied();
  const n = failures.reduce((s, f) => s + f.tests.length, 0);
  if (n === 0) return null;
  const copy = () => {
    const text = rerunCommandLines(failures, tierPaths, (t) => optsFor(t, alsoMake)).join("\n");
    void navigator.clipboard.writeText(text).then(flashCopied);
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      {onRun && (
        <Hint label={busy ? "A run is in progress" : "One Maven command per tier with failures"}>
          <Button size="sm" disabled={busy} onClick={() => onRun(alsoMake)}>
            <RotateCcw /> Re-run failed ({n.toLocaleString()})
          </Button>
        </Hint>
      )}
      <Hint label="Copy one command per tier">
        <Button size="sm" variant="outline" onClick={copy}>
          {copied ? <Check className="text-success" /> : <Copy />} {copied ? "Copied" : onRun ? "Copy commands" : `Copy re-run failed command (${n.toLocaleString()})`}
        </Button>
      </Hint>
      <Hint label="Also make: rebuild the changed dependency modules of the tier (-am)">
        <label className="field-label flex items-center gap-2">
          <Switch size="sm" checked={alsoMake} onCheckedChange={setAlsoMake} />
          <span>-am (rebuild changed dependencies in the tier)</span>
        </label>
      </Hint>
    </div>
  );
}

const STATUS = {
  passing: { text: "Now passing", cls: "text-success", Icon: CheckCircle2 },
  failing: { text: "Still failing", cls: "text-danger", Icon: XCircle },
  "not-run": { text: "Did not run", cls: "text-warning", Icon: MinusCircle },
} as const;

/** Result of the latest failed-tests re-run: per test, now passing or still failing. */
export function RerunOutcomes({ outcomes }: { outcomes: RerunOutcome[] }) {
  if (outcomes.length === 0) return null;
  const count = (s: RerunOutcome["status"]) => outcomes.filter((o) => o.status === s).length;
  return (
    <section aria-label="Re-run result" className="bg-card flex shrink-0 flex-col border text-xs">
      <PanelHeader title="Re-run result">
        <span className="text-muted-foreground tabular-nums">
          {count("passing").toLocaleString()} now passing, {count("failing").toLocaleString()} still failing{count("not-run") > 0 ? `, ${count("not-run").toLocaleString()} did not run` : ""}
        </span>
      </PanelHeader>
      <div className="max-h-56 overflow-auto p-5">
        {outcomes.map((o, i) => {
          const s = STATUS[o.status];
          return (
            <div key={i} className="hover:bg-secondary flex items-center gap-2 px-2 py-1">
              <span className={cn("flex w-28 shrink-0 items-center gap-1.5", s.cls)}>
                <s.Icon className="size-3.5" /> {s.text}
              </span>
              <Hint label={`${o.test.className}#${o.test.method}`}>
                <span className="min-w-0 flex-1 truncate font-mono">
                  {o.test.className.split(".").pop()}
                  {o.test.method && `#${o.test.method}`}
                </span>
              </Hint>
              <Hint label={`${tierRole(o.tier)}${o.test.module ? ` · ${o.test.module}` : ""}`}>
                <span className="text-muted-foreground max-w-[40%] min-w-0 truncate">
                  {tierRole(o.tier)}
                  {o.test.module ? ` · ${o.test.module}` : ""}
                </span>
              </Hint>
            </div>
          );
        })}
      </div>
    </section>
  );
}

interface DialogProps {
  check: UpstreamCheck | null;
  onBuildFirst: () => void;
  onAnyway: () => void;
  onCancel: () => void;
}

/** Shown when an upstream tier changed since its last build: the failed tests would run against the old copy in .m2. */
export function StaleUpstreamDialog({ check, onBuildFirst, onAnyway, onCancel }: DialogProps) {
  const stale = check?.stale ?? [];
  const build = check?.buildTiers ?? [];
  const names = (ts: { tier: TierKey }[] | TierKey[]) => ts.map((t) => tierRole(typeof t === "string" ? t : t.tier));
  const range = build.length > 1 ? `${tierRole(build[0])}..${tierRole(build[build.length - 1])}` : build.length === 1 ? tierRole(build[0]) : "";
  return (
    <Dialog open={!!check} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="max-w-lg" showClose={false}>
        <DialogHeader>
          <DialogTitle>Upstream tier is out of date</DialogTitle>
          <DialogDescription>
            {stale.map((s) => `${tierRole(s.tier)} ${s.change === "changed" ? "changed since its last build" : "has no known successful build"}`).join("; ")}; these tests would run against the old{" "}
            {names(stale).join(", ")} in .m2.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
        <ul className="text-muted-foreground space-y-1 text-xs">
          {stale.map((s) => (
            <li key={s.tier}>
              <span className="text-foreground font-semibold">{tierRole(s.tier)}</span> · {s.reason}
            </li>
          ))}
        </ul>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={onAnyway}>
            Re-run anyway
          </Button>
          <Button onClick={onBuildFirst}>Build {range} first, then re-run failed</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
