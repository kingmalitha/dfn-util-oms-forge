import { exists, mkdir, readDir, readFile, stat, writeFile } from "@tauri-apps/plugin-fs";
import { findReportDirs } from "./reports";

/** Log lines that indicate Surefire's forked JVM died. */
const CRASH_PATTERNS = [/The forked VM terminated/i, /There was an error in the forked process/i, /Crashed tests:/i];

export function isCrashLine(line: string): boolean {
  return CRASH_PATTERNS.some((p) => p.test(line));
}

const CRASH_FILE = /^(hs_err_pid.*\.log|.*\.dumpstream|.*\.dump)$/;
const SKIP_DIRS = new Set(["target", "src", ".git", "node_modules", ".idea"]);
const MAX_DEPTH = 4;

export interface CrashFile {
  /** Original location. */
  source: string;
  /** Copy inside the run's crash folder. */
  copy: string;
  name: string;
}

async function findCrashFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const sep = root.includes("/") && !root.includes("\\") ? "/" : "\\";
  const scan = async (dir: string): Promise<void> => {
    for (const e of await readDir(dir).catch(() => [])) {
      if (e.isFile && CRASH_FILE.test(e.name)) out.push(`${dir}${sep}${e.name}`);
    }
  };
  const walk = async (dir: string, depth: number): Promise<void> => {
    await scan(dir);
    if (depth >= MAX_DEPTH) return;
    for (const e of await readDir(dir).catch(() => [])) {
      if (e.isDirectory && !SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) {
        await walk(`${dir}${sep}${e.name}`, depth + 1);
      }
    }
  };
  await walk(root, 0);
  // Surefire also writes dump files into target/surefire-reports.
  for (const r of await findReportDirs(root)) await scan(r.dir);
  return out;
}

/**
 * Copy hs_err_pid*.log, *.dumpstream and *.dump from a tier folder into
 * `<runDir>/crash/<tier>/`. Only files modified since `sinceMs` are taken, so old crashes are ignored.
 */
export async function collectCrashFiles(
  tierDir: string,
  runDir: string,
  tierName: string,
  sinceMs: number,
): Promise<CrashFile[]> {
  const sep = runDir.includes("/") && !runDir.includes("\\") ? "/" : "\\";
  const dest = `${runDir}${sep}crash${sep}${tierName}`;
  const found: CrashFile[] = [];
  const used = new Set<string>();
  for (const source of await findCrashFiles(tierDir)) {
    try {
      const info = await stat(source);
      if (info.mtime && info.mtime.getTime() < sinceMs) continue;
      if (!(await exists(dest))) await mkdir(dest, { recursive: true });
      let name = source.split(/[\\/]/).pop() ?? "file";
      // Different modules can have the same file name; keep both.
      for (let i = 2; used.has(name); i++) name = `${i}-${source.split(/[\\/]/).pop()}`;
      used.add(name);
      const copy = `${dest}${sep}${name}`;
      await writeFile(copy, await readFile(source));
      found.push({ source, copy, name });
    } catch {
      // Skip files that cannot be read or copied.
    }
  }
  return found;
}
