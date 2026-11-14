import type { ReactNode } from "react";
import { CopyButton } from "@/components/PathText";
import { formatDur } from "@/lib/evidence";
import type { ReleaseRecord, ReleaseStatus } from "@/lib/release";
import type { ReleaseType } from "@/lib/settings";

export const OUTCOME: Record<ReleaseStatus, { label: string; tone: string }> = {
  running: { label: "In progress", tone: "text-brand" },
  awaiting: { label: "Waiting for a decision", tone: "text-warning" },
  failed: { label: "Failed", tone: "text-danger" },
  cancelled: { label: "Cancelled", tone: "text-warning" },
  interrupted: { label: "Interrupted", tone: "text-warning" },
  released: { label: "Released", tone: "text-success" },
  "released-with-failures": { label: "Released with failures", tone: "text-warning" },
};

export const TYPE_LABEL: Record<ReleaseType, string> = { main: "MAIN", hotfix: "HOTFIX" };

/** Total time of a release (until now while it runs). */
export function releaseDuration(rec: ReleaseRecord, now = Date.now()): string {
  return formatDur((rec.endedAt ?? now) - rec.startedAt);
}

export function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-card border">
      <div className="flex items-center gap-3 border-b px-5 py-3">
        <h2 className="panel-title">{title}</h2>
        <div className="ml-auto flex items-center gap-2">{action}</div>
      </div>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

export function FilePath({ label, path }: { label: string; path: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <span className="text-muted-foreground w-24 shrink-0">{label}</span>
      <span className="min-w-0 truncate font-mono" title={path}>
        {path}
      </span>
      <CopyButton text={path} label={`Copy ${label.toLowerCase()}`} />
    </div>
  );
}

/** A label and a value on one line. */
export function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2 text-xs">
      <span className="text-muted-foreground w-24 shrink-0">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}
