/**
 * Disk cleanup of the local Maven repository, limited to one folder: the cleanup root (`<repo>/<m2CleanupPath>`,
 * default `com/dfn/oms`). Versions are aggregated across artifacts: `<root>/**\/<artifactId>/<version>/`.
 * Scanning is read-only. The only delete is `removeVersionDir` (one version folder of one artifact), validated
 * right before the remove. The Tauri capability allows removal only under `$HOME/.m2/repository/com/dfn/oms/**`.
 */
import { exists, readDir, readTextFile, remove, stat, writeTextFile } from "@tauri-apps/plugin-fs";
import { appDataDir, homeDir, join as pathJoin } from "@tauri-apps/api/path";

/** One `<artifactId>/<version>` folder. */
export interface VersionDir {
  /** The absolute path; also the unique key. */
  path: string;
  /** The artifact path relative to the cleanup root, e.g. "oms-core" or "sub/oms-x". */
  artifact: string;
  version: string;
  bytes: number;
  mtime?: number;
}

/** All artifacts of one version string. */
export interface VersionGroup {
  version: string;
  snapshot: boolean;
  bytes: number;
  mtime?: number;
  dirs: VersionDir[];
}

export interface CleanupScan {
  root: string;
  total: number;
  versions: VersionGroup[];
}

/** Cancel flag shared with a running scan or clean. */
export interface CancelToken {
  cancelled: boolean;
}

export type Progress = (text: string) => void;

const join = (a: string, b: string): string => `${a.replace(/[\\/]+$/, "")}\\${b}`;

/** Lower-case, backslash form without a trailing slash, for prefix checks. */
const norm = (p: string): string => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

export function formatSize(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** Total size of a folder; files are stat'ed a batch at a time so the UI stays responsive. */
export async function sizeOfDir(path: string, cancel: CancelToken, onFiles?: (n: number) => void): Promise<number> {
  let total = 0;
  const entries = await readDir(path).catch(() => []);
  const files = entries.filter((e) => !e.isDirectory && !e.isSymlink);
  for (let i = 0; i < files.length && !cancel.cancelled; i += 32) {
    const sizes = await Promise.all(files.slice(i, i + 32).map((f) => stat(join(path, f.name)).then((s) => s.size, () => 0)));
    for (const s of sizes) total += s;
    onFiles?.(Math.min(32, files.length - i));
    await tick();
  }
  for (const e of entries) {
    if (cancel.cancelled) break;
    if (e.isDirectory && !e.isSymlink) total += await sizeOfDir(join(path, e.name), cancel, onFiles);
  }
  return total;
}

/** The absolute cleanup root: the local repository plus the group path, or null when the group path is unusable. */
export function cleanupRoot(repo: string, groupPath: string): string | null {
  const parts = groupPath.replace(/\\/g, "/").split("/").map((s) => s.trim()).filter(Boolean);
  if (!repo.trim() || parts.length === 0 || parts.some((s) => s === "." || s === ".." || /[:*?"<>|]/.test(s))) return null;
  return join(repo, parts.join("\\"));
}

/** The reason deletes under this root would be refused (outside the capability scope), or null when allowed. */
export async function rootProblem(root: string): Promise<string | null> {
  const allowed = `${norm(join(await homeDir(), ".m2\\repository\\com\\dfn\\oms"))}`;
  const r = norm(root);
  if (r !== allowed && !r.startsWith(`${allowed}\\`)) return "Deleting is only permitted under ~/.m2/repository/com/dfn/oms; this folder can be scanned but not cleaned.";
  return null;
}

/** Numeric-aware version compare (12.10.0 after 12.9.0); used descending. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.\-_]/);
  const pb = b.split(/[.\-_]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    const c = nx && ny ? Number(x) - Number(y) : x.localeCompare(y);
    if (c !== 0) return c;
  }
  return 0;
}

/**
 * One pass over the cleanup root. A version folder is a folder that directly holds a `.pom` file; its parent is the
 * artifact folder. Folders above that (group folders, artifact folders) are only walked, never summed on their own.
 */
export async function scanCleanup(root: string, cancel: CancelToken, progress: Progress): Promise<CleanupScan> {
  const dirs: VersionDir[] = [];
  let files = 0;
  const count = (n: number) => {
    files += n;
    progress(`${files.toLocaleString("en-US")} files`);
  };
  const walk = async (dir: string, rel: string[]): Promise<void> => {
    if (cancel.cancelled) return;
    const entries = await readDir(dir).catch(() => []);
    if (rel.length >= 2 && entries.some((e) => !e.isDirectory && e.name.toLowerCase().endsWith(".pom"))) {
      const bytes = await sizeOfDir(dir, cancel, count);
      if (cancel.cancelled) return;
      const mtime = (await stat(dir).catch(() => null))?.mtime?.getTime();
      dirs.push({ path: dir, artifact: rel.slice(0, -1).join("/"), version: rel[rel.length - 1], bytes, mtime });
      return;
    }
    for (const e of entries) {
      if (cancel.cancelled) return;
      if (e.isDirectory && !e.isSymlink) await walk(join(dir, e.name), [...rel, e.name]);
    }
  };
  if (await exists(root)) await walk(root, []);
  return { root, total: dirs.reduce((n, d) => n + d.bytes, 0), versions: groupByVersion(dirs) };
}

/** Aggregate version folders per version string, newest version first. */
export function groupByVersion(dirs: readonly VersionDir[]): VersionGroup[] {
  const map = new Map<string, VersionGroup>();
  for (const d of dirs) {
    const g = map.get(d.version) ?? { version: d.version, snapshot: d.version.toUpperCase().endsWith("-SNAPSHOT"), bytes: 0, dirs: [] };
    g.dirs.push(d);
    g.bytes += d.bytes;
    if (d.mtime !== undefined && (g.mtime === undefined || d.mtime > g.mtime)) g.mtime = d.mtime;
    map.set(d.version, g);
  }
  for (const g of map.values()) g.dirs.sort((a, b) => a.artifact.localeCompare(b.artifact));
  return [...map.values()].sort((a, b) => compareVersions(b.version, a.version));
}

/** The reason a version folder may not be deleted, or null when it is a version folder strictly inside the cleanup root. */
export async function removalProblem(path: string, root: string): Promise<string | null> {
  const p = path.replace(/\//g, "\\").replace(/\\+$/, "");
  if (p.split("\\").includes("..")) return "path contains '..'";
  const r = norm(root);
  if (!r) return "no cleanup root";
  if (norm(p) === r) return "that is the cleanup root itself";
  if (!norm(p).startsWith(`${r}\\`)) return "outside the cleanup root";
  const rel = p.slice(r.length + 1).split("\\").filter(Boolean);
  if (rel.length < 2) return "not a version folder (needs <artifact>/<version>)";
  const entries = await readDir(p).catch(() => null);
  if (!entries) return "folder not readable";
  if (!entries.some((e) => !e.isDirectory && e.name.toLowerCase().endsWith(".pom"))) return "no .pom file inside, not a version folder";
  return null;
}

/** Delete one validated version folder. Throws with the reason when validation or the remove fails. */
export async function removeVersionDir(path: string, root: string): Promise<void> {
  const problem = await removalProblem(path, root);
  if (problem) throw new Error(`${path}: refused (${problem})`);
  await remove(path, { recursive: true });
}

/** The last scan, kept in <appData>/artifacts-scan.json so the page opens with it. */
export interface ScanCache {
  /** Epoch ms of the scan. */
  scannedAt: number;
  scan: CleanupScan;
}

const CACHE_FILE = "artifacts-scan.json";

export async function saveScanCache(scan: CleanupScan, scannedAt = Date.now()): Promise<void> {
  const file = await pathJoin(await appDataDir(), CACHE_FILE);
  await writeTextFile(file, JSON.stringify({ scannedAt, scan } satisfies ScanCache));
}

/** The saved scan, or null when there is none or it belongs to another cleanup root. */
export async function loadScanCache(root: string): Promise<ScanCache | null> {
  try {
    const file = await pathJoin(await appDataDir(), CACHE_FILE);
    if (!(await exists(file))) return null;
    const c = JSON.parse(await readTextFile(file)) as ScanCache;
    if (typeof c.scannedAt !== "number" || !c.scan || norm(c.scan.root) !== norm(root) || !Array.isArray(c.scan.versions)) return null;
    return c;
  } catch {
    return null;
  }
}

/** Forget the saved scan (cleanup folder changed). */
export async function clearScanCache(): Promise<void> {
  const file = await pathJoin(await appDataDir(), CACHE_FILE);
  if (await exists(file)) await remove(file);
}

/** "5 min ago", "2 h ago", "3 d ago". */
export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
