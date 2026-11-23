import { useEffect, useState } from "react";
import { Maximize2, RotateCcw, X } from "lucide-react";
import { Hint } from "@/components/Hint";
import { StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import type { TierStatus } from "@/lib/runner";
import { formatDuration } from "@/lib/duration";
import { UPLOAD_LABEL } from "@/components/UploadDialog";
import { dismissUpload, openUploadWindow, requestCancel, retryTargets, useUploadSession } from "@/lib/uploadStore";
import { progressText } from "@/lib/uploadProgress";
import type { UploadStatus } from "@/lib/winscp";

const GLYPH: Record<UploadStatus, TierStatus> = {
  pending: "idle",
  checking: "running",
  asking: "running",
  uploading: "running",
  uploaded: "passed",
  skipped: "skipped",
  failed: "failed",
  cancelled: "cancelled",
};
const TONE: Record<UploadStatus, string> = {
  pending: "bg-muted-foreground/40",
  checking: "bg-brand",
  asking: "bg-warning",
  uploading: "bg-brand",
  uploaded: "bg-success",
  skipped: "bg-muted-foreground/40",
  failed: "bg-danger",
  cancelled: "bg-warning",
};

/** Download-bar style panel at the bottom right: the upload while its window is minimized, then its result. */
export function UploadPanel() {
  const s = useUploadSession();
  const [now, setNow] = useState(Date.now());
  const running = !!s?.running;
  const finishedAt = s?.finishedAt;
  const visible = !!s && !s.open;
  useEffect(() => {
    if (!running || !visible) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running, visible]);
  const clean = !!s && !running && finishedAt !== undefined && s.targets.every((t) => {
    const st = s.states[t.id]?.status;
    return st === undefined || st === "uploaded" || st === "skipped";
  });
  // Auto-hide 8 s after everything succeeded.
  useEffect(() => {
    if (!visible || !clean) return;
    const id = setTimeout(dismissUpload, 8000);
    return () => clearTimeout(id);
  }, [visible, clean, finishedAt]);
  if (!s || s.open) return null;

  const rows = s.targets.filter((t) => s.states[t.id]);
  const failed = rows.filter((t) => s.states[t.id]?.status === "failed");
  const summary = running ? "" : failed.length > 0 ? `${failed.length} failed` : "Done";

  return (
    <section
      aria-label="Upload progress"
      className="bg-card pointer-events-auto absolute right-4 bottom-4 z-40 flex w-80 flex-col gap-2 border p-3 shadow-lg"
    >
      <div className="flex items-center gap-2">
        <h2 className="panel-title shrink-0">{running ? "Uploading" : "Upload"}</h2>
        <span role="status" aria-live="polite" className={`text-[10px] font-semibold tracking-widest uppercase ${failed.length > 0 ? "text-danger" : "text-success"}`}>
          {summary}
        </span>
        <span className="flex-1" />
        <Hint label="Open the upload window">
          <Button type="button" size="icon" variant="ghost" className="size-6" aria-label="Open the upload window" onClick={openUploadWindow}>
            <Maximize2 className="size-3.5" />
          </Button>
        </Hint>
        {running ? (
          <Hint label="Cancel the upload">
            <Button type="button" size="icon" variant="ghost" className="size-6" aria-label="Cancel the upload" onClick={requestCancel}>
              <X className="size-3.5" />
            </Button>
          </Hint>
        ) : (
          <Hint label="Dismiss">
            <Button type="button" size="icon" variant="ghost" className="size-6" aria-label="Dismiss" onClick={dismissUpload}>
              <X className="size-3.5" />
            </Button>
          </Hint>
        )}
      </div>
      <Hint label={s.file.path}>
        <span tabIndex={0} className="text-muted-foreground focus-visible:ring-ring/50 min-w-0 truncate font-mono text-xs outline-none focus-visible:ring-2">{s.file.name}</span>
      </Hint>
      {s.next && <span className="text-muted-foreground truncate text-xs">Next: {s.next}</span>}
      <ul className="-mr-1 flex max-h-60 flex-col gap-2 overflow-y-auto pr-1">
        {rows.map((t) => {
          const st = s.states[t.id]!;
          const known = st.percent !== undefined;
          const active = st.status === "uploading";
          const full = st.status === "uploaded";
          const elapsed = active && st.startedAt ? formatDuration(now - st.startedAt) : "";
          return (
            <li key={t.id} className="flex flex-col gap-1 text-xs">
              <div className="flex items-center gap-2">
                <Hint label={t.name ? `${t.name} (${t.savedSite})` : t.savedSite}>
                  <span tabIndex={0} className="focus-visible:ring-ring/50 min-w-0 flex-1 truncate font-semibold tracking-wider uppercase outline-none focus-visible:ring-2">{t.name || t.savedSite}</span>
                </Hint>
                {active && <span className="text-muted-foreground shrink-0 whitespace-nowrap tabular-nums">{known ? progressText(st, true) : st.etaMs !== undefined ? progressText({ etaMs: st.etaMs, estimated: st.estimated }) : elapsed}</span>}
                <Hint label={st.message ?? UPLOAD_LABEL[st.status].text}>
                  <span>
                    <StatusBadge status={GLYPH[st.status]} />
                  </span>
                </Hint>
              </div>
              {(active || full || st.status === "checking" || st.status === "failed") && (
                <div className="bg-border h-1 w-full overflow-hidden" role="progressbar" aria-label={`Upload to ${t.name || t.savedSite}`} aria-valuenow={full ? 100 : st.percent} aria-valuemin={0} aria-valuemax={100}>
                  <div
                    className={`${TONE[st.status]} h-full ${active && !known ? "upload-indeterminate w-1/3" : ""}`}
                    style={active && !known ? undefined : { width: full || st.status === "failed" ? "100%" : active ? `${st.percent}%` : "0%" }}
                  />
                </div>
              )}
              {st.status === "asking" && <span className="text-warning">The file is already on this server.</span>}
            </li>
          );
        })}
      </ul>
      {!running && failed.length > 0 && (
        <Button size="xs" variant="outline" className="self-start" onClick={() => { retryTargets(failed.map((t) => t.id)); openUploadWindow(); }}>
          <RotateCcw /> Retry failed
        </Button>
      )}
    </section>
  );
}
