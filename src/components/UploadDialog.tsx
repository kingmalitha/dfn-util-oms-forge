import { useEffect, useState } from "react";
import { Minimize2, RotateCcw, Upload } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDuration } from "@/lib/duration";
import {
  abortCancel,
  answerExists,
  cancelUpload,
  closeUploadWindow,
  requestCancel,
  retryTargets,
  startUpload,
  tickTarget,
  uploadOpenApps,
  useUploadSession,
  type UploadFile,
} from "@/lib/uploadStore";
import { remotePath, type UploadStatus } from "@/lib/winscp";

export type { UploadFile };

export const UPLOAD_LABEL: Record<UploadStatus, { text: string; variant: "default" | "danger" | "neutral" | "warning" }> = {
  pending: { text: "Waiting", variant: "neutral" },
  checking: { text: "Checking", variant: "neutral" },
  asking: { text: "Exists", variant: "warning" },
  uploading: { text: "Uploading", variant: "default" },
  uploaded: { text: "Uploaded", variant: "default" },
  skipped: { text: "Skipped", variant: "neutral" },
  failed: { text: "Failed", variant: "danger" },
  cancelled: { text: "Cancelled", variant: "warning" },
};
const LABEL = UPLOAD_LABEL;

const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Upload window: pick targets, then follow each one. The upload itself lives in uploadStore, so it goes on when this is minimized. */
export function UploadDialog() {
  const s = useUploadSession();
  const [now, setNow] = useState(Date.now());
  const running = !!s?.running;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  if (!s) return null;
  const { targets, ticked, states, setup, ask, file, warning } = s;
  const failed = targets.filter((t) => states[t.id]?.status === "failed");
  const started = Object.keys(states).length > 0;
  const onOpenApps = uploadOpenApps();

  return (
    <Dialog open={s.open} onOpenChange={(o) => !o && closeUploadWindow()}>
      <DialogContent className="max-w-xl" showClose={false}>
        <DialogHeader>
          <DialogTitle>Upload EAR</DialogTitle>
          <DialogDescription>Send the EAR to your servers with WinSCP.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-xs">
          <div className="bg-surface-input flex flex-col gap-1 border px-3 py-2">
            <Hint label={file.path}>
              <span className="min-w-0 truncate font-mono text-sm">{file.name}</span>
            </Hint>
            <span className="text-muted-foreground tabular-nums">
              {file.size !== undefined && `${mb(file.size)} · `}
              {file.mtime !== undefined && `built ${new Date(file.mtime).toLocaleString()}`}
            </span>
          </div>

          {warning && <div className="text-warning break-words">{warning}</div>}
          {setup && <div role="alert" className="text-danger break-words">{setup}</div>}

          {targets.length === 0 ? (
            <div className="text-muted-foreground flex flex-col items-start gap-2">
              <span>This workspace has no upload targets yet.</span>
              {onOpenApps && (
                <Button size="sm" variant="outline" onClick={() => { closeUploadWindow(); onOpenApps(); }}>
                  Set up WinSCP
                </Button>
              )}
            </div>
          ) : (
            <ul className="divide-hairline flex flex-col divide-y border">
              {targets.map((t) => {
                const s = states[t.id];
                const label = s ? LABEL[s.status] : undefined;
                const elapsed = s?.status === "uploading" && s.startedAt ? formatDuration(now - s.startedAt) : "";
                return (
                  <li key={t.id} className="flex flex-col gap-1.5 px-3 py-2">
                    <div className="flex items-center gap-3">
                      {!started && (
                        <input
                          type="checkbox"
                          aria-label={`Upload to ${t.name || t.savedSite}`}
                          className="accent-foreground size-3.5 shrink-0"
                          checked={!!ticked[t.id]}
                          onChange={(e) => tickTarget(t.id, e.target.checked)}
                        />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-semibold tracking-wider uppercase">{t.name || t.savedSite}</span>
                        <Hint label={`${t.savedSite}:${remotePath(t.remoteDir, file.name)}`}>
                          <span className="text-muted-foreground truncate font-mono">{remotePath(t.remoteDir, file.name)}</span>
                        </Hint>
                      </span>
                      {label && <Badge variant={label.variant}>{label.text}</Badge>}
                      {elapsed && <span className="text-muted-foreground tabular-nums">{s?.percent !== undefined ? `${s.percent}% · ` : ""}{elapsed}</span>}
                      {s?.status === "failed" && !running && (
                        <Button size="xs" variant="outline" onClick={() => retryTargets([t.id])}>
                          <RotateCcw /> Retry
                        </Button>
                      )}
                    </div>
                    {s?.status === "uploading" && (
                      <div className="bg-border h-1 w-full overflow-hidden" role="progressbar" aria-valuenow={s.percent} aria-valuemin={0} aria-valuemax={100}>
                        <div className={`bg-foreground h-full ${s.percent === undefined ? "w-1/3 animate-pulse" : ""}`} style={s.percent === undefined ? undefined : { width: `${s.percent}%` }} />
                      </div>
                    )}
                    {s?.status === "asking" && ask?.id === t.id && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-warning">The file is already on this server.</span>
                        <Button size="xs" variant="outline" onClick={() => answerExists("overwrite")}>Overwrite</Button>
                        <Button size="xs" variant="ghost" onClick={() => answerExists("skip")}>Skip</Button>
                      </div>
                    )}
                    {s?.message && s.status !== "uploading" && (
                      <span className={`${s.status === "failed" ? "text-danger" : "text-muted-foreground"} break-words`}>{s.message}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <DialogFooter>
          {running ? (
            s.confirmCancel ? (
              <>
                <span className="text-warning mr-auto self-center text-xs">A transfer is under way. Stop it?</span>
                <Button variant="outline" onClick={abortCancel}>
                  Keep going
                </Button>
                <Button variant="destructive" onClick={() => void cancelUpload()}>
                  Stop upload
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={closeUploadWindow}>
                  <Minimize2 /> Minimize
                </Button>
                <Button variant="destructive" onClick={requestCancel}>
                  Cancel upload
                </Button>
              </>
            )
          ) : (
            <>
              <Button variant="outline" onClick={closeUploadWindow}>
                Close
              </Button>
              {started && failed.length > 0 && (
                <Button variant="outline" onClick={() => retryTargets(failed.map((t) => t.id))}>
                  <RotateCcw /> Retry failed
                </Button>
              )}
              {!started && (
                <Button disabled={!!setup || !targets.some((t) => ticked[t.id])} onClick={startUpload}>
                  <Upload /> Upload
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
