import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, HardDrive, RefreshCw, Square, Trash2 } from "lucide-react";
import { PanelHeader } from "@/components/PanelHeader";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { TablePager, usePaged } from "@/components/ui/table-pager";
import {
  clearScanCache,
  cleanupRoot,
  formatSize,
  groupByVersion,
  loadScanCache,
  removeVersionDir,
  rootProblem,
  saveScanCache,
  scanCleanup,
  timeAgo,
  type CancelToken,
  type CleanupScan,
  type VersionGroup,
} from "@/lib/artifacts";
import { resolveM2Repo } from "@/lib/versionCheck";
import type { Settings } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/Hint";
import { audit } from "@/lib/audit";

interface Props {
  settings: Settings;
  /** A build or release is running: cleaning is disabled. */
  busy: boolean;
  onSave: (patch: Partial<Settings>) => Promise<void>;
}

type Sort = "version" | "size";

const COLS = "grid grid-cols-[1.5rem_1.5rem_minmax(10rem,2fr)_6rem_8rem_6rem] items-center gap-3 px-4";

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function Check({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <input type="checkbox" className="accent-foreground size-3.5" checked={on} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />;
}

/** Disk cleanup of one local repository folder (the cleanup root), grouped by version. */
export function ArtifactsPage({ settings, busy, onSave }: Props) {
  const [scan, setScan] = useState<CleanupScan | null>(null);
  const [scannedAt, setScannedAt] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<Sort>("version");
  const [pathDraft, setPathDraft] = useState(settings.m2CleanupPath);
  // What the confirmation dialog is about; `null` when closed.
  const [confirm, setConfirm] = useState<VersionGroup[] | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const cancelRef = useRef<CancelToken>({ cancelled: false });
  const scanId = useRef(0);

  const doScan = useCallback(async () => {
    const token: CancelToken = { cancelled: false };
    cancelRef.current = token;
    const id = ++scanId.current;
    setScanning(true);
    setError("");
    setProblem("");
    setSelected(new Set());
    setExpanded(new Set());
    try {
      const repo = await resolveM2Repo(settings);
      const root = cleanupRoot(repo, settings.m2CleanupPath);
      if (!root) {
        setScan(null);
        setError("The cleanup folder is empty or invalid. Enter a group path such as com/dfn/oms.");
        return;
      }
      setProblem((await rootProblem(root)) ?? "");
      const r = await scanCleanup(root, token, setProgress);
      if (!token.cancelled && scanId.current === id) {
        const at = Date.now();
        setScan(r);
        setScannedAt(at);
        void saveScanCache(r, at).catch(() => undefined);
      }
    } catch (e) {
      setError(`Scan failed: ${msg(e)}`);
    } finally {
      if (scanId.current === id) {
        setScanning(false);
        setProgress("");
      }
    }
  }, [settings]);

  // Open with the last scan when it is for the current cleanup folder.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const root = cleanupRoot(await resolveM2Repo(settings), settings.m2CleanupPath);
      const c = root ? await loadScanCache(root) : null;
      if (alive && c && !scanId.current) {
        setScan(c.scan);
        setScannedAt(c.scannedAt);
        setProblem((await rootProblem(c.scan.root)) ?? "");
      }
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
    // Only on open and when the cleanup folder or repository changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.m2CleanupPath, settings.m2Repo]);

  const stopScan = () => {
    cancelRef.current.cancelled = true;
  };

  const savePath = async () => {
    const v = pathDraft.trim();
    if (v === settings.m2CleanupPath) return;
    try {
      await onSave({ m2CleanupPath: v });
      setScan(null);
      setScannedAt(null);
      void clearScanCache().catch(() => undefined);
    } catch (e) {
      setError(`Could not save: ${msg(e)}`);
    }
  };

  const versions = useMemo(() => {
    const list = scan?.versions ?? [];
    return sort === "size" ? [...list].sort((a, b) => b.bytes - a.bytes) : list;
  }, [scan, sort]);
  const paged = usePaged(versions, `${scan?.root ?? ""}|${sort}|${versions.length}`);
  const byVersion = useMemo(() => new Map(versions.map((g) => [g.version, g])), [versions]);
  const selGroups = [...selected].map((v) => byVersion.get(v)).filter((g): g is VersionGroup => !!g);

  const toggle = (v: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(v);
      else n.delete(v);
      return n;
    });
  const toggleOpen = (v: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (!n.delete(v)) n.add(v);
      return n;
    });

  const doClean = async () => {
    if (!confirm || busy || !scan || problem) return;
    setCleaning(true);
    setError("");
    const failed: string[] = [];
    const gone = new Set<string>();
    let freed = 0;
    for (const g of confirm) {
      for (const d of g.dirs) {
        setProgress(`Deleting ${d.path}`);
        try {
          await removeVersionDir(d.path, scan.root);
          gone.add(d.path);
          freed += d.bytes;
        } catch (e) {
          failed.push(msg(e));
        }
      }
    }
    audit({
      category: "cleanup",
      action: "delete",
      summary: `Deleted ${gone.size} artifact folder${gone.size === 1 ? "" : "s"} from the Maven repository, freeing ${formatSize(freed)}${failed.length ? `; ${failed.length} not deleted` : ""}`,
      target: scan.root,
      result: failed.length === 0 ? "ok" : "failed",
      detail: failed.length ? failed.slice(0, 3).join("; ") : undefined,
    });
    const left = scan.versions.flatMap((g) => g.dirs).filter((d) => !gone.has(d.path));
    const next = groupByVersion(left);
    const updated = { ...scan, total: left.reduce((n, d) => n + d.bytes, 0), versions: next };
    setScan(updated);
    void saveScanCache(updated, scannedAt ?? Date.now()).catch(() => undefined);
    setSelected((s) => new Set([...s].filter((v) => next.some((g) => g.version === v))));
    if (failed.length) setError(`${failed.length} folder${failed.length === 1 ? "" : "s"} not deleted: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? "; ..." : ""}`);
    setProgress("");
    setCleaning(false);
    setConfirm(null);
  };

  const sum = (l: readonly VersionGroup[]) => l.reduce((n, g) => n + g.bytes, 0);
  const count = (l: readonly VersionGroup[]) => l.reduce((n, g) => n + g.dirs.length, 0);
  const locked = busy || scanning || cleaning || !!problem;

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Artifacts" className="bg-card flex flex-col border">
        <PanelHeader
          title="Artifacts"
          actions={
            <>
              {scan && scannedAt && !scanning && (
                <Hint label={new Date(scannedAt).toLocaleString()}>
                  <span className="text-muted-foreground text-xs">
                    Scanned {timeAgo(scannedAt)}
                  </span>
                </Hint>
              )}
              {scanning && (
                <Button size="sm" variant="outline" onClick={stopScan}>
                  <Square /> Stop
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={scanning || cleaning} onClick={() => void doScan()}>
                <RefreshCw className={cn(scanning && "animate-spin")} /> {scan ? "Rescan" : "Scan"}
              </Button>
            </>
          }
        />
        <div className="flex flex-wrap items-center gap-3 border-b px-5 py-2">
          <span className="field-label">Cleanup folder</span>
          <Input variant="box"
            value={pathDraft}
            onChange={(e) => setPathDraft(e.target.value)}
            onBlur={() => void savePath()}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void savePath()}
            disabled={scanning || cleaning}
            className="max-w-xs font-mono text-xs"
            placeholder="com/dfn/oms"
            aria-label="Cleanup folder under the local repository"
          />
          <Hint label={scan?.root}>
            <span className="text-muted-foreground truncate font-mono text-xs">
              {scan?.root ?? "Relative to the local repository. Only this folder is scanned and cleaned."}
            </span>
          </Hint>
        </div>
        {(scanning || cleaning) && <div className="text-muted-foreground truncate border-b px-5 py-2 font-mono text-xs">{progress || "Working..."}</div>}
        {busy && (
          <div role="status" className="text-warning border-b px-5 py-2 text-sm">
            A build or release is running. Cleaning is disabled until it finishes.
          </div>
        )}
        {problem && (
          <div role="status" className="text-warning border-b px-5 py-2 text-sm">
            {problem}
          </div>
        )}
        {error && (
          <div role="alert" className="text-danger border-b px-5 py-2 text-sm">
            {error}
          </div>
        )}
        {!scan && !scanning && (
          <Empty className="m-5">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HardDrive />
              </EmptyMedia>
              <EmptyTitle>Nothing scanned yet</EmptyTitle>
              <EmptyDescription>Nothing is deleted without a confirmation.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </section>

      {scan && (
        <section aria-label="Versions" className="bg-card flex flex-col border">
          <PanelHeader
            title="Versions"
            actions={
              <>
                <Button size="sm" variant={sort === "version" ? "secondary" : "outline"} onClick={() => setSort("version")}>
                  By version
                </Button>
                <Button size="sm" variant={sort === "size" ? "secondary" : "outline"} onClick={() => setSort("size")}>
                  By size
                </Button>
                <Button size="sm" variant="outline" disabled={locked || selGroups.length === 0} onClick={() => setConfirm(selGroups)}>
                  <Trash2 /> Delete selected versions
                </Button>
              </>
            }
          >
            <span className="text-muted-foreground text-xs tabular-nums">
              {versions.length} versions, {count(versions)} artifact folders, {formatSize(scan.total)}
            </span>
          </PanelHeader>
          {versions.length === 0 ? (
            <Empty compact className="p-6">
              <EmptyDescription>No versions found in this folder.</EmptyDescription>
            </Empty>
          ) : (
            <>
              <div className={cn(COLS, "field-label border-b py-2")}>
                <span />
                <span />
                <span>Version</span>
                <span className="text-right">Artifacts</span>
                <span>Modified</span>
                <span className="text-right">Size</span>
              </div>
              {paged.slice.map((g) => (
                <Fragment key={g.version}>
                  <div className={cn(COLS, "border-b py-2 text-xs last:border-b-0")}>
                    <Check on={selected.has(g.version)} onChange={(v) => toggle(g.version, v)} label={`Select version ${g.version}`} disabled={locked} />
                    <button type="button" className="text-muted-foreground hover:text-foreground" aria-expanded={expanded.has(g.version)} aria-label={`Show artifacts of ${g.version}`} onClick={() => toggleOpen(g.version)}>
                      {expanded.has(g.version) ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                    </button>
                    <span className="truncate font-mono">
                      {g.version}
                      {g.snapshot && <span className="text-warning ml-2 text-[10px] tracking-wider uppercase">snapshot</span>}
                    </span>
                    <span className="text-right tabular-nums">{g.dirs.length}</span>
                    <span className="text-muted-foreground tabular-nums">{g.mtime ? new Date(g.mtime).toLocaleDateString() : "-"}</span>
                    <span className="text-right tabular-nums">{formatSize(g.bytes)}</span>
                  </div>
                  {expanded.has(g.version) &&
                    g.dirs.map((d) => (
                      <div key={d.path} className={cn(COLS, "text-muted-foreground border-b py-1 text-xs")}>
                        <span />
                        <span />
                        <Hint label={d.path}>
                          <span className="truncate pl-4 font-mono">
                            {d.artifact}
                          </span>
                        </Hint>
                        <span />
                        <span className="tabular-nums">{d.mtime ? new Date(d.mtime).toLocaleDateString() : "-"}</span>
                        <span className="text-right tabular-nums">{formatSize(d.bytes)}</span>
                      </div>
                    ))}
                </Fragment>
              ))}
              <TablePager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />
            </>
          )}
        </section>
      )}

      <Dialog open={!!confirm} onOpenChange={(o) => !cleaning && !o && setConfirm(null)}>
        <DialogContent className="max-w-md" showClose={false}>
          <DialogHeader>
            <DialogTitle>Delete selected versions</DialogTitle>
            <DialogDescription>
              {confirm ? `${confirm.length} version${confirm.length === 1 ? "" : "s"}, ${count(confirm)} artifact folders, ${formatSize(sum(confirm))}, are removed from disk. ` : ""}
              Maven downloads or rebuilds them when they are needed again, so an offline build may fail until then. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-48 overflow-auto border p-2 font-mono text-xs">
            {confirm?.map((g) => (
              <li key={g.version} className="flex justify-between gap-3">
                <span className="truncate">{g.version}</span>
                <span className="text-muted-foreground tabular-nums">{formatSize(g.bytes)}</span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" disabled={cleaning} onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={cleaning || busy} onClick={() => void doClean()}>
              <Trash2 /> {cleaning ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
