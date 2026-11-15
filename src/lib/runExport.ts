import { save } from "@tauri-apps/plugin-dialog";
import { readDir, readFile, writeFile } from "@tauri-apps/plugin-fs";
import { zipSync } from "fflate";
import { findReportDirs } from "./reports";
import type { RunRecord } from "./history";
import { TIER_KEYS } from "./settings";

const sepOf = (p: string) => (p.includes("/") && !p.includes("\\") ? "/" : "\\");
const safe = (s: string) => s.replace(/[\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "x";

/** Default zip file name: <runId>-<profile>.zip. */
export function runZipName(run: RunRecord): string {
  return `${safe(run.name)}-${safe(run.profile || "run")}.zip`;
}

/** Every file below `dir` (read only), as paths relative to it with "/" separators. */
async function walkFiles(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readDir(dir).catch(() => [])) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory) out.push(...(await walkFiles(`${dir}${sepOf(dir)}${e.name}`, r)));
    else if (e.isFile) out.push(r);
  }
  return out;
}

/**
 * Build the zip of one run in memory: the run folder files (logs, run.json, summary.json, crash copies) plus,
 * for the failed test classes only, their surefire/failsafe TEST-<class>.xml and <class>.txt read from the
 * tier folders, under reports/<tier>/<module>/. Nothing is written to the tier folders; settings.json is never included.
 */
export async function buildRunZip(run: RunRecord): Promise<{ bytes: Uint8Array; files: number; reports: number }> {
  const files: Record<string, Uint8Array> = {};
  let reports = 0;
  for (const rel of await walkFiles(run.dir)) {
    if (rel === "settings.json") continue;
    files[rel] = await readFile(`${run.dir}${sepOf(run.dir)}${rel.replace(/\//g, sepOf(run.dir))}`);
  }
  for (const tier of TIER_KEYS) {
    const t = run.tiers[tier];
    const failed = t?.digest?.failed ?? [];
    if (!t?.path || failed.length === 0) continue;
    const classes = new Map<string, Set<string>>();
    for (const f of failed) {
      const key = `${f.source}|${f.module}`;
      (classes.get(key) ?? classes.set(key, new Set()).get(key)!).add(f.className);
    }
    for (const { dir, module, source } of await findReportDirs(t.path)) {
      const want = classes.get(`${source}|${module}`);
      if (!want) continue;
      const s = sepOf(dir);
      for (const cls of want) {
        for (const name of [`TEST-${cls}.xml`, `${cls}.txt`]) {
          try {
            const bytes = await readFile(`${dir}${s}${name}`);
            files[["reports", safe(tier), ...module.split("/").filter(Boolean).map(safe), source, name].join("/")] = bytes;
            reports++;
          } catch {
            // Report file missing (cleaned since the build): skip.
          }
        }
      }
    }
  }
  const bytes = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: 6 }]])) as Parameters<typeof zipSync>[0]);
  return { bytes, files: Object.keys(files).length, reports };
}

/** Ask where to save, build and write the zip. Returns null when the save dialog is cancelled. */
export async function exportRunZip(run: RunRecord): Promise<{ path: string; files: number; reports: number } | null> {
  const path = await save({ defaultPath: runZipName(run), filters: [{ name: "Zip archive", extensions: ["zip"] }] });
  if (!path) return null;
  const { bytes, files, reports } = await buildRunZip(run);
  await writeFile(path, bytes);
  return { path, files, reports };
}
