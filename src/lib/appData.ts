/** Clearing the app's own data. Everything here stays inside the app data directory (fs remove is scoped to $APPDATA). */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, readDir, remove, stat } from "@tauri-apps/plugin-fs";
import { JIRA_TOKEN, deleteSecret, hasSecret } from "./secrets";
import { resetSettings } from "./settings";

export type DataKind = "runs" | "crash" | "releases" | "notes" | "settings" | "secrets";

export interface DataInfo {
  /** Size in bytes (folders), when it applies. */
  bytes?: number;
  /** Number of top-level entries (runs, records, drafts, crash folders) or 0/1 for a secret. */
  count: number;
}

export const DATA_KINDS: { kind: DataKind; label: string; desc: string }[] = [
  { kind: "runs", label: "Run history and logs", desc: "<app data>/runs: every saved run with its logs and crash copies." },
  { kind: "crash", label: "Crash logs", desc: "The crash folders inside each run (<app data>/runs/<run>/crash); the runs themselves stay. Included in the option above." },
  { kind: "releases", label: "Release records", desc: "<app data>/releases: the saved release records. Release destination folders and artifacts are not touched." },
  { kind: "notes", label: "Release note drafts", desc: "<app data>/notes: saved note drafts. Written .docx files in a destination folder are not touched." },
  { kind: "settings", label: "Settings (reset to defaults)", desc: "Workspaces, JDKs and every option go back to the first-run defaults. The OMS repositories are not touched." },
  { kind: "secrets", label: "Stored secrets", desc: "The JIRA API token in the Windows credential store." },
];

async function root(name: string): Promise<string> {
  return join(await appDataDir(), name);
}

async function sizeOf(path: string): Promise<number> {
  const info = await stat(path).catch(() => null);
  if (!info) return 0;
  if (!info.isDirectory) return info.size;
  let total = 0;
  for (const e of await readDir(path).catch(() => [])) total += await sizeOf(await join(path, e.name));
  return total;
}

/** The folders that hold crash copies: <runs>/<run>/crash. */
async function crashDirs(): Promise<string[]> {
  const runs = await root("runs");
  if (!(await exists(runs))) return [];
  const out: string[] = [];
  for (const e of await readDir(runs)) {
    if (!e.isDirectory) continue;
    const dir = await join(runs, e.name, "crash");
    if (await exists(dir)) out.push(dir);
  }
  return out;
}

async function folderInfo(name: string): Promise<DataInfo> {
  const dir = await root(name);
  if (!(await exists(dir))) return { bytes: 0, count: 0 };
  return { bytes: await sizeOf(dir), count: (await readDir(dir)).length };
}

export async function dataInfo(kind: DataKind): Promise<DataInfo> {
  switch (kind) {
    case "runs":
      return folderInfo("runs");
    case "releases":
      return folderInfo("releases");
    case "notes":
      return folderInfo("notes");
    case "crash": {
      const dirs = await crashDirs();
      let bytes = 0;
      for (const d of dirs) bytes += await sizeOf(d);
      return { bytes, count: dirs.length };
    }
    case "settings":
      return { count: 1 };
    case "secrets":
      return { count: (await hasSecret(JIRA_TOKEN).catch(() => false)) ? 1 : 0 };
  }
}

/** Remove what is inside a folder of the app data directory, keeping the folder. Returns the number of entries removed. */
async function emptyFolder(name: string): Promise<number> {
  const dir = await root(name);
  if (!(await exists(dir))) return 0;
  const entries = await readDir(dir);
  for (const e of entries) await remove(await join(dir, e.name), { recursive: true });
  return entries.length;
}

/** Clear one kind of data; returns how many entries were removed. "settings" resets the stored settings to the defaults. */
export async function clearData(kind: DataKind): Promise<number> {
  switch (kind) {
    case "runs":
      return emptyFolder("runs");
    case "releases":
      return emptyFolder("releases");
    case "notes":
      return emptyFolder("notes");
    case "crash": {
      const dirs = await crashDirs();
      for (const d of dirs) await remove(d, { recursive: true });
      return dirs.length;
    }
    case "settings":
      await resetSettings();
      return 1;
    case "secrets": {
      const had = await hasSecret(JIRA_TOKEN).catch(() => false);
      if (had) await deleteSecret(JIRA_TOKEN);
      return had ? 1 : 0;
    }
  }
}
