import { Button } from "@/components/ui/button";
import { Hint } from "@/components/Hint";
import { dismissUpdate, installUpdate, useUpdate } from "@/lib/updater";

/** Slim bar under the top bar when a newer version exists. `busy`: a build or release is running, so installing waits. */
export function UpdateBanner({ busy }: { busy: boolean }) {
  const u = useUpdate();
  const active = u.phase === "downloading" || u.phase === "installing";
  if (!(u.phase === "available" && !u.dismissed) && !active) return null;
  return (
    <div role="status" className="bg-card flex items-center gap-3 border-b px-4 py-2 text-xs">
      <span className="font-semibold">OMS Forge {u.version} is available</span>
      {u.phase === "downloading" && <span className="text-muted-foreground tabular-nums">Downloading {u.progress >= 0 ? `${Math.round(u.progress * 100)}%` : "..."}</span>}
      {u.phase === "installing" && <span className="text-muted-foreground">Installing, the app restarts...</span>}
      {u.error && <span className="text-danger min-w-0 truncate">Update failed: {u.error}</span>}
      <div className="flex-1" />
      {!active && (
        <>
          <Hint label={busy ? "Finish the running build first" : undefined} wrap>
            <Button size="sm" disabled={busy} onClick={() => void installUpdate()}>
              Update and restart
            </Button>
          </Hint>
          <Button size="sm" variant="outline" onClick={dismissUpdate}>
            Later
          </Button>
        </>
      )}
    </div>
  );
}
