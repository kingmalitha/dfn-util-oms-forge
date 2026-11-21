import { useEffect, useState } from "react";
import { RotateCcw, Square } from "lucide-react";
import { LogViewer } from "@/components/LogViewer";
import { CopyButton } from "@/components/PathText";
import { StatusBadge } from "@/components/status";
import { formatDuration } from "@/components/TierCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { LogStore } from "@/lib/logstore";
import { isFinished, resumeStep, type ReleaseRecord } from "@/lib/release";
import { tierRole, type Settings, type TierKey } from "@/lib/settings";
import type { ReleaseApi } from "@/lib/useRelease";
import { cn } from "@/lib/utils";
import { FilePath, OUTCOME, Panel, TYPE_LABEL } from "./parts";
import { ReleaseUpload } from "./ReleaseUpload";
import { Hint } from "@/components/Hint";

interface Props {
  rel: ReleaseApi;
  record: ReleaseRecord;
  live: boolean;
  running: boolean;
  store: LogStore;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  onStop: () => void;
  /** Changes when the command palette asks to resume. */
  resumeRequest?: number;
  /** Leave out the Result panel (the Create release stepper has its own Result step). */
  hideResult?: boolean;
  settings?: Settings;
}

function StepDot({ status, accepted }: { status: string; accepted: boolean }) {
  const tone =
    status === "passed" ? "bg-success" : status === "failed" ? (accepted ? "bg-warning" : "bg-danger") : status === "running" ? "bg-brand" : status === "cancelled" ? "bg-warning" : "bg-muted-foreground/40";
  return <span className={cn("size-2.5 rounded-full", tone, status === "running" && "status-ping")} />;
}

/** The step timeline (the running step expands into the live log), the failure decision and the result. */
export function RunSections({ rel, record, live, running, store, tierKeys, tierLabels, onStop, resumeRequest, hideResult, settings }: Props) {
  const [now, setNow] = useState(Date.now());
  const [reason, setReason] = useState("");
  const [deciding, setDeciding] = useState(false);
  const [resumeOpen, setResumeOpen] = useState(false);

  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live]);

  useEffect(() => {
    if (resumeRequest) setResumeOpen(true);
  }, [resumeRequest]);

  const pendingDecision = !live && record.status === "interrupted" && !!resumeStep(record);
  const awaiting = live && record.status === "awaiting";
  const needsDecision = (awaiting || pendingDecision) && !isFinished(record.status);
  const failedStep = needsDecision ? resumeStep(record) : undefined;
  const resumable = !live && !isFinished(record.status) && !running;
  const status = live && record.status === "running" ? "running" : record.status;

  const decide = async (d: Parameters<ReleaseApi["decide"]>[0]) => {
    setDeciding(true);
    try {
      await rel.decide(d);
      setReason("");
    } finally {
      setDeciding(false);
    }
  };

  const earPath = record.deliveredTo && record.artifact ? `${record.deliveredTo}\\${record.artifact.deliveredName}` : "";
  const evDir = record.evidenceDir ?? record.deliveredTo ?? record.dir;
  const o = OUTCOME[record.status];

  return (
    <>
      <Panel
        title="Steps"
        action={
          <>
            <span className={cn("text-[10px] font-semibold tracking-widest uppercase", OUTCOME[status].tone)}>{OUTCOME[status].label}</span>
            {live && (
              <Button size="sm" variant="destructive" onClick={onStop}>
                <Square className="fill-current" /> Stop
              </Button>
            )}
          </>
        }
      >
        <ol className="relative">
          {record.steps.map((s, i) => {
            const isRunning = s.status === "running";
            const ms = isRunning && s.startedAt ? now - s.startedAt : s.durationMs;
            const t = s.tests;
            return (
              <li key={`${s.index}-${s.attempts}`} className="relative flex gap-4 pb-4 last:pb-0">
                {i < record.steps.length - 1 && <span className="bg-border absolute top-5 bottom-0 left-[7px] w-px" aria-hidden />}
                <span className="bg-card relative z-10 mt-0.5 flex size-4 shrink-0 items-center justify-center">
                  <StepDot status={s.status} accepted={!!s.accepted} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    <span className="font-semibold tracking-wider uppercase">
                      {tierRole(s.tier)} <span className="text-muted-foreground">{s.modeName}</span>
                    </span>
                    <StatusBadge status={s.status} />
                    <span className="text-muted-foreground tabular-nums">{formatDuration(ms)}</span>
                    {t && (
                      <span className="text-muted-foreground tabular-nums">
                        {t.run} tests
                        {t.failures > 0 && <span className="text-danger"> · {t.failures} failed</span>}
                        {t.errors > 0 && <span className="text-danger"> · {t.errors} errors</span>}
                        {t.skipped > 0 && <span> · {t.skipped} skipped</span>}
                      </span>
                    )}
                    {s.accepted && <span className="text-warning text-[10px] font-semibold tracking-widest uppercase">Accepted</span>}
                  </div>
                  {s.reason && s.status !== "passed" && <div className="text-muted-foreground mt-1 text-xs break-words">{s.reason}</div>}
                  {isRunning && live && (
                    <div className="mt-3 flex h-96 flex-col">
                      <LogViewer store={store} tierKeys={tierKeys} tierLabels={tierLabels} />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </Panel>

      {needsDecision && failedStep && (
        <Panel title="Step failed">
          <div className="space-y-3 text-xs">
            <div>
              <span className="font-semibold">
                {tierRole(failedStep.tier)} {failedStep.modeName}
              </span>{" "}
              did not pass{failedStep.reason ? `: ${failedStep.reason}` : "."}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="release-reason" className="field-label">
                Reason (required to continue or package anyway)
              </label>
              <Input id="release-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it acceptable to release anyway?" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={deciding || (!live && running)} onClick={() => (live ? void decide({ kind: "retry" }) : void rel.resume())}>
                <RotateCcw /> Resume (rerun this step)
              </Button>
              <Button variant="outline" disabled={deciding || !reason.trim() || (!live && running)} onClick={() => void decide({ kind: "continue", reason })}>
                Continue anyway
              </Button>
              <Hint label={rel.canPackage ? undefined : "No artifact was built in this release yet"} wrap>
                <Button
                  variant="outline"
                  disabled={deciding || !reason.trim() || !rel.canPackage || (!live && running)}
                  onClick={() => void decide({ kind: "package", reason })}
                >
                  Package anyway
                </Button>
              </Hint>
              <Button variant="ghost" disabled={deciding || (!live && running)} onClick={() => void decide({ kind: "abort" })}>
                Abort
              </Button>
            </div>
            <div className="text-muted-foreground">
              Continue anyway runs the remaining steps; Package anyway skips them and delivers the artifact built in this release. Either way the evidence is
              marked RELEASED WITH FAILURES with your reason.
            </div>
          </div>
        </Panel>
      )}

      {!live && !needsDecision && !hideResult && (
        <Panel
          title="Result"
          action={
            resumable && (
              <Button size="sm" variant="outline" onClick={() => setResumeOpen(true)}>
                <RotateCcw /> Resume
              </Button>
            )
          }
        >
          <div className="space-y-2">
            <div className={cn("text-xs font-semibold tracking-widest uppercase", o.tone)}>
              {record.status === "released-with-failures" ? "RELEASED WITH FAILURES" : o.label} · {TYPE_LABEL[record.type]} · {record.label}
            </div>
            {record.overrides.map((x, i) => (
              <div key={i} className="text-warning text-xs">
                {x.kind === "continue" ? "Continued anyway" : "Packaged anyway"} at step {x.step + 1}: {x.reason}
              </div>
            ))}
            {record.error && <div className="text-danger text-xs break-words">{record.error}</div>}
            {earPath && <FilePath label="Artifact" path={earPath} />}
            {record.artifact && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground w-24 shrink-0">SHA-256</span>
                <Hint label={record.artifact.sha256}>
                  <span className="min-w-0 truncate font-mono">
                    {record.artifact.sha256}
                  </span>
                </Hint>
                <CopyButton text={record.artifact.sha256} label="Copy SHA-256" />
              </div>
            )}
            {record.evidence?.map((f) => (
              <FilePath key={f} label="Evidence" path={`${evDir}\\${f}`} />
            ))}
            {record.notePath && <FilePath label="Release note" path={record.notePath} />}
            <FilePath label="Release folder" path={record.dir} />
            {settings && <ReleaseUpload rel={rel} record={record} settings={settings} />}
          </div>
        </Panel>
      )}

      <Dialog open={resumeOpen} onOpenChange={setResumeOpen}>
        <DialogContent className="max-w-md" showClose={false}>
          <DialogHeader>
            <DialogTitle>Resume release {record.label}?</DialogTitle>
            <DialogDescription>
              {resumeStep(record)
                ? `Continues at ${tierRole(resumeStep(record)!.tier)} ${resumeStep(record)!.modeName}. Steps that already passed are not rerun.`
                : "All steps are done; this retries the artifact copy and the evidence."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResumeOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={running}
              onClick={() => {
                setResumeOpen(false);
                void rel.resume();
              }}
            >
              <RotateCcw /> Resume
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
