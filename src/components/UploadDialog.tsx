import { useEffect, useRef, useState } from "react";
import { RotateCcw, Upload } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDuration } from "@/lib/duration";
import type { Profile, Settings, UploadTarget } from "@/lib/settings";
import { UploadJob, remotePath, resolveWinscp, uploadToTargets, type TargetState, type UploadResult, type UploadStatus } from "@/lib/winscp";

export interface UploadFile {
  /** Local EAR path. */
  path: string;
  /** Name on the server. */
  name: string;
  size?: number;
  /** Epoch ms the file was last written. */
  mtime?: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: Settings;
  profile: Profile;
  file: UploadFile;
  /** A caution shown above the targets. */
  warning?: string;
  /** Called after each round of uploads with the latest result per target. */
  onResults?: (results: UploadResult[]) => void;
  /** Open the WinSCP page of Apps (to add targets). */
  onOpenApps?: () => void;
}

const LABEL: Record<UploadStatus, { text: string; variant: "default" | "danger" | "neutral" | "warning" }> = {
  pending: { text: "Waiting", variant: "neutral" },
  checking: { text: "Checking", variant: "neutral" },
  asking: { text: "Exists", variant: "warning" },
  uploading: { text: "Uploading", variant: "default" },
  uploaded: { text: "Uploaded", variant: "default" },
  skipped: { text: "Skipped", variant: "neutral" },
  failed: { text: "Failed", variant: "danger" },
  cancelled: { text: "Cancelled", variant: "warning" },
};

const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Upload an EAR to the workspace's WinSCP targets, one after another, with a status per target. */
export function UploadDialog({ open, onOpenChange, settings, profile, file, warning, onResults, onOpenApps }: Props) {
  const targets = profile.uploads.targets;
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [states, setStates] = useState<Record<string, TargetState>>({});
  const [running, setRunning] = useState(false);
  const [setup, setSetup] = useState("");
  const [ask, setAsk] = useState<{ target: UploadTarget; resolve: (a: "overwrite" | "skip") => void } | null>(null);
  const [now, setNow] = useState(Date.now());
  const job = useRef<UploadJob | null>(null);
  const all = useRef<Record<string, UploadResult>>({});

  // Fresh state each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setTicked(Object.fromEntries(targets.map((t) => [t.id, t.defaultOn])));
    setStates({});
    setAsk(null);
    setSetup("");
    all.current = {};
    void resolveWinscp(settings).then((r) => setSetup(r.ok ? "" : r.error));
    // Only when it opens; later setting edits must not reset a running upload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  const run = async (list: UploadTarget[]) => {
    if (list.length === 0) return;
    setRunning(true);
    const j = new UploadJob();
    job.current = j;
    setStates((cur) => ({ ...cur, ...Object.fromEntries(list.map((t) => [t.id, { status: "pending" as const }])) }));
    const results = await uploadToTargets({
      settings,
      workspace: profile.name,
      file,
      targets: list,
      job: j,
      onState: (id, s) => setStates((cur) => ({ ...cur, [id]: s })),
      askOverwrite: (target) => new Promise((resolve) => setAsk({ target, resolve })),
    });
    for (const r of results) all.current[r.targetId] = r;
    onResults?.(Object.values(all.current));
    job.current = null;
    setAsk(null);
    setRunning(false);
  };

  const start = () => void run(targets.filter((t) => ticked[t.id]));
  const failed = targets.filter((t) => states[t.id]?.status === "failed");
  const started = Object.keys(states).length > 0;
  const answer = (a: "overwrite" | "skip") => {
    ask?.resolve(a);
    setAsk(null);
  };
  const close = () => {
    if (running) return;
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-xl" showClose={!running}>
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
                <Button size="sm" variant="outline" onClick={() => { onOpenChange(false); onOpenApps(); }}>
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
                          onChange={(e) => setTicked((cur) => ({ ...cur, [t.id]: e.target.checked }))}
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
                        <Button size="xs" variant="outline" onClick={() => void run([t])}>
                          <RotateCcw /> Retry
                        </Button>
                      )}
                    </div>
                    {s?.status === "uploading" && (
                      <div className="bg-border h-1 w-full overflow-hidden" role="progressbar" aria-valuenow={s.percent} aria-valuemin={0} aria-valuemax={100}>
                        <div className={`bg-foreground h-full ${s.percent === undefined ? "w-1/3 animate-pulse" : ""}`} style={s.percent === undefined ? undefined : { width: `${s.percent}%` }} />
                      </div>
                    )}
                    {s?.status === "asking" && ask?.target.id === t.id && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-warning">The file is already on this server.</span>
                        <Button size="xs" variant="outline" onClick={() => answer("overwrite")}>Overwrite</Button>
                        <Button size="xs" variant="ghost" onClick={() => answer("skip")}>Skip</Button>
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
            <Button variant="destructive" onClick={() => void job.current?.cancel()}>
              Cancel upload
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={close}>
                Close
              </Button>
              {started && failed.length > 0 && (
                <Button variant="outline" onClick={() => void run(failed)}>
                  <RotateCcw /> Retry failed
                </Button>
              )}
              {!started && (
                <Button disabled={!!setup || !targets.some((t) => ticked[t.id])} onClick={start}>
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
