import { AlertTriangle, ArrowDown, ArrowUp, Check, Copy, GitBranch, Play, XCircle } from "lucide-react";
import { CopyButton } from "@/components/PathText";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CheckReport } from "@/lib/versionCheck";
import { shortFile, type VersionIssue } from "@/lib/versions";
import { TIER_KEYS, tierRole, type TierKey } from "@/lib/settings";
import { useCopied } from "@/lib/useCopied";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/Hint";

function CopyFix({ text }: { text: string }) {
  const [done, flash] = useCopied();
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(flash);
      }}
    >
      {done ? <Check className="text-success" /> : <Copy />} {done ? "Copied" : "Copy fix"}
    </Button>
  );
}

function IssueRow({ issue, onRunFrom, canRun }: { issue: VersionIssue; onRunFrom: (t: TierKey) => void; canRun: boolean }) {
  const isError = issue.severity === "error";
  const Icon = isError ? XCircle : AlertTriangle;
  return (
    <li className="bg-card relative space-y-2 border p-4">
      <span className={cn("absolute inset-y-0 left-0 w-0.5", isError ? "bg-danger" : "bg-warning")} aria-hidden />
      <div className="flex items-start gap-2">
        <Icon className={cn("mt-0.5 size-4 shrink-0", isError ? "text-danger" : "text-warning")} />
        <div className="min-w-0 flex-1">
          <div className="field-label">{issue.link}</div>
          <div className="mt-1 text-sm font-semibold">{issue.title}</div>
        </div>
      </div>
      {(issue.expected || issue.found) && (
        <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1 text-xs">
          {issue.expected && (
            <>
              <dt className="field-label">Expected</dt>
              <dd className="font-mono break-all select-text">{issue.expected}</dd>
            </>
          )}
          {issue.found && (
            <>
              <dt className="field-label">Found</dt>
              <dd className={cn("font-mono break-all select-text", isError && "text-danger")}>{issue.found}</dd>
            </>
          )}
        </dl>
      )}
      {issue.file && (
        <div className="flex items-center gap-1 text-xs">
          <span className="field-label w-20 shrink-0">Location</span>
          <Hint label={issue.file}>
            <span className="min-w-0 truncate font-mono select-text">
              {issue.kind === "stale-install" ? issue.file : shortFile(issue.file)}
              {issue.line > 0 && `:${issue.line}`}
            </span>
          </Hint>
          <CopyButton text={issue.file} label="Copy file path" />
        </div>
      )}
      <div className="bg-secondary px-3 py-2 text-xs select-text">
        <span className="field-label mr-2">Suggested fix</span>
        {issue.fix}
      </div>
      <div className="flex flex-wrap gap-2">
        <CopyFix text={issue.copyText} />
        {canRun && issue.runFrom && (
          <Button size="xs" variant="secondary" onClick={() => onRunFrom(issue.runFrom!)}>
            <Play className="fill-current" /> Run from {tierRole(issue.runFrom)}
          </Button>
        )}
      </div>
    </li>
  );
}

/** Per-tier git facts: branch, changes, ahead/behind, HEAD hash and date. */
function GitSection({ report }: { report: CheckReport }) {
  return (
    <section className="space-y-2">
      <h3 className="panel-title">Git</h3>
      <ul className="bg-card divide-y border">
        {TIER_KEYS.map((k) => {
          const g = report.git[k];
          return (
            <li key={k} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-xs">
              <span className="field-label w-20 shrink-0">{tierRole(k)}</span>
              {!g ? (
                <span className="text-muted-foreground">Not read</span>
              ) : !g.ok ? (
                <Hint label={g.error}>
                  <span className="text-muted-foreground">
                    Git unavailable{g.error ? `: ${g.error}` : ""}
                  </span>
                </Hint>
              ) : (
                <>
                  <span className="flex min-w-0 items-center gap-1.5 font-mono select-text">
                    <GitBranch className="text-muted-foreground size-3.5 shrink-0" />
                    <span className="truncate">{g.branch || "detached"}</span>
                  </span>
                  <span className={g.tracked > 0 ? "text-warning" : "text-muted-foreground"}>{g.tracked} changed</span>
                  <span className="text-muted-foreground">{g.untracked} untracked</span>
                  {g.ahead !== undefined && g.behind !== undefined ? (
                    <Hint label={g.baseRef}>
                      <span className="flex gap-2 tabular-nums">
                        <span className={g.ahead > 0 ? "" : "text-muted-foreground"}>
                          <ArrowUp className="inline size-3" />
                          {g.ahead}
                        </span>
                        <span className={g.behind > 0 ? "text-warning" : "text-muted-foreground"}>
                          <ArrowDown className="inline size-3" />
                          {g.behind}
                        </span>
                      </span>
                    </Hint>
                  ) : (
                    <Hint label={g.baseNote}>
                      <span className="text-muted-foreground">
                        no base
                      </span>
                    </Hint>
                  )}
                  <span className="text-muted-foreground ml-auto font-mono select-text">
                    {g.hash ?? "?"}
                    {g.commitTime !== undefined && ` · ${new Date(g.commitTime).toLocaleDateString()}`}
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The resolved version of each tier and whether its parent link matches the lower tier. */
function ChainSection({ report }: { report: CheckReport }) {
  if (!report.versionCheckEnabled) {
    return <p className="text-muted-foreground text-xs">Version check is off for this profile.</p>;
  }
  return (
    <section className="space-y-2">
      <h3 className="panel-title">Version chain</h3>
      <ul className="bg-card divide-y border">
        {TIER_KEYS.map((k, n) => {
          const pom = report.poms[k];
          const lower = n > 0 ? report.poms[TIER_KEYS[n - 1]] : undefined;
          const parent = pom?.parent;
          const ok = !!parent && !!lower && parent.version === lower.version;
          return (
            <li key={k} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-xs">
              <span className="field-label w-20 shrink-0">{tierRole(k)}</span>
              <span className="font-mono select-text">{pom ? pom.version || "?" : "unreadable"}</span>
              {n > 0 && parent && (
                <span className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">parent {tierRole(TIER_KEYS[n - 1])}</span>
                  <span className="font-mono select-text">{parent.version || "?"}</span>
                  {lower &&
                    (ok ? (
                      <span className="text-success flex items-center gap-1 font-semibold">
                        <Check className="size-3.5" /> OK
                      </span>
                    ) : (
                      <span className="text-danger flex items-center gap-1 font-semibold">
                        <XCircle className="size-3.5" /> Mismatch
                      </span>
                    ))}
                </span>
              )}
              {n > 0 && pom && !parent && <span className="text-muted-foreground">no parent</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface Props {
  open: boolean;
  /** "prerun" offers Run anyway / Run from for errors; "details" shows git, the version chain and all issues. */
  mode: "prerun" | "details";
  report: CheckReport | null;
  onRunAnyway: () => void;
  onCancel: () => void;
  onRunFrom: (tier: TierKey) => void;
}

export function VersionDialog({ open, mode, report, onRunAnyway, onCancel, onRunFrom }: Props) {
  const prerun = mode === "prerun";
  // Errors first; in the pre-run popup the warnings are listed after them.
  const issues = [...(report?.issues ?? [])].sort((x, y) => Number(y.severity === "error") - Number(x.severity === "error"));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{prerun ? "Check before running" : "Git check"}</DialogTitle>
          <DialogDescription>
            {prerun
              ? "These problems were found. OMS Forge never edits POM files; copy a fix, apply it yourself, then run again."
              : "Git state of every tier and the version checks for the current tier selection. OMS Forge never edits POM files."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {!prerun && report && <GitSection report={report} />}
          {!prerun && report && <ChainSection report={report} />}
          {!prerun && <h3 className="panel-title">Issues</h3>}
          <ul className="space-y-3">
            {issues.map((i) => (
              <IssueRow key={i.id} issue={i} onRunFrom={onRunFrom} canRun={prerun} />
            ))}
          </ul>
          {issues.length === 0 && <p className="text-muted-foreground text-sm">No problems found.</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {prerun ? "Cancel" : "OK"}
          </Button>
          {prerun && (
            <Button variant="secondary" onClick={onRunAnyway}>
              <Play className="fill-current" /> Run anyway
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
