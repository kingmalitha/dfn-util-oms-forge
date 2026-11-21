import type { ReactNode } from "react";
import { CopyButton, RevealButton } from "@/components/PathText";
import { PanelHeader } from "@/components/PanelHeader";
import { formatDur } from "@/lib/evidence";
import type { ReleaseRecord, ReleaseStatus } from "@/lib/release";
import type { ReleaseType } from "@/lib/settings";
import { Hint } from "@/components/Hint";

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
      <PanelHeader title={title} actions={action} />
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

export function FilePath({ label, path }: { label: string; path: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <span className="text-muted-foreground w-24 shrink-0">{label}</span>
      <Hint label={path}>
        <span className="min-w-0 truncate font-mono">
          {path}
        </span>
      </Hint>
      <CopyButton text={path} label={`Copy ${label.toLowerCase()}`} />
      <RevealButton path={path} label={`Show ${label.toLowerCase()} in Explorer`} />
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
