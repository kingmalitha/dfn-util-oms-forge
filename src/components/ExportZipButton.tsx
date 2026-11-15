import { useState } from "react";
import { Archive, FolderOpen, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadRun, type RunRecord } from "@/lib/history";
import { showInExplorer } from "@/lib/openFolder";
import { exportRunZip } from "@/lib/runExport";
import { Hint } from "@/components/Hint";

interface Props {
  /** The run, or its folder (loaded when exporting). */
  run?: RunRecord;
  dir?: string;
}

/** "Export zip" for one run: logs, run.json, summary.json and the failed tests' report files. */
export function ExportZipButton({ run, dir }: Props) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ path: string; files: number; reports: number } | null>(null);
  const [error, setError] = useState("");

  const go = async () => {
    setBusy(true);
    setError("");
    setDone(null);
    try {
      const r = run ?? (dir ? await loadRun(dir) : null);
      if (!r) throw new Error("The run record could not be read.");
      setDone(await exportRunZip(r));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void go()}>
        {busy ? <Loader2 className="animate-spin" /> : <Archive />} {busy ? "Exporting..." : "Export zip"}
      </Button>
      {done && (
        <span className="text-success flex min-w-0 items-center gap-2 text-xs">
          <Hint label={done.path}>
            <span className="min-w-0 truncate font-mono">
              Saved {done.path}
            </span>
          </Hint>
          <span className="text-muted-foreground shrink-0">
            ({done.files} files, {done.reports} report files)
          </span>
          <Button size="sm" variant="ghost" onClick={() => void showInExplorer(done.path).catch((e) => setError(e instanceof Error ? e.message : String(e)))}>
            <FolderOpen /> Open folder
          </Button>
        </span>
      )}
      {error && (
        <span role="alert" className="text-danger min-w-0 text-xs break-words">
          {error}
        </span>
      )}
    </span>
  );
}
