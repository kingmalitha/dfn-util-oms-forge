import { useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { UploadDialog, type UploadFile } from "@/components/UploadDialog";
import type { Profile, Settings } from "@/lib/settings";
import { isIntegrationEnabled } from "@/lib/settings";
import { dispatchOpenApp } from "@/lib/uiBus";
import type { UploadResult } from "@/lib/winscp";

export interface ResolvedEar {
  file?: UploadFile;
  /** Shown above the targets (for example "This EAR is newer than the run"). */
  warning?: string;
  /** The EAR cannot be uploaded; shown instead of the dialog. */
  error?: string;
}

interface Props {
  settings: Settings;
  profile: Profile;
  /** Finds the EAR when the button is clicked. */
  resolve: () => Promise<ResolvedEar>;
  onResults?: (results: UploadResult[]) => void;
  onOpenApps?: () => void;
  /** Small icon button instead of the labelled one. */
  iconOnly?: boolean;
}

/** "Upload EAR" button: finds the EAR, then opens the upload dialog. Renders nothing while the WinSCP app is switched off. */
export function UploadEarButton({ settings, profile, resolve, onResults, onOpenApps, iconOnly }: Props) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<ResolvedEar>({});
  const [error, setError] = useState("");
  if (!isIntegrationEnabled(settings, "winscp")) return null;

  const go = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await resolve();
      if (r.error || !r.file) {
        setError(r.error ?? "No EAR was found.");
        return;
      }
      setFound(r);
      setOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      {iconOnly ? (
        <Hint label="Upload the EAR with WinSCP">
          <Button type="button" size="icon" variant="ghost" className="size-6 shrink-0" aria-label="Upload the EAR with WinSCP" disabled={busy} onClick={() => void go()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
          </Button>
        </Hint>
      ) : (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void go()}>
          {busy ? <Loader2 className="animate-spin" /> : <Upload />} Upload EAR
        </Button>
      )}
      {error && <span role="alert" className="text-danger min-w-0 text-xs break-words">{error}</span>}
      {found.file && (
        <UploadDialog open={open} onOpenChange={setOpen} settings={settings} profile={profile} file={found.file} warning={found.warning} onResults={onResults} onOpenApps={onOpenApps ?? (() => dispatchOpenApp("winscp"))} />
      )}
    </span>
  );
}
