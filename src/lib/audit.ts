/**
 * Append-only audit log: <appData>/audit/<yyyy-MM>.jsonl, one JSON object per line. Never auto-deleted, never cleared by
 * Settings > Data. Entries must not hold secrets, tokens or passwords (secret names are fine, values never).
 */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readDir, readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";

export type AuditCategory = "build" | "release" | "git" | "cleanup" | "mcp" | "upload" | "settings" | "secrets" | "update";
export type AuditResult = "ok" | "failed" | "cancelled" | "denied";

export const AUDIT_CATEGORIES: { id: AuditCategory; label: string }[] = [
  { id: "build", label: "Build" },
  { id: "release", label: "Release" },
  { id: "git", label: "Git" },
  { id: "cleanup", label: "Cleanup" },
  { id: "mcp", label: "MCP" },
  { id: "upload", label: "Upload" },
  { id: "settings", label: "Settings" },
  { id: "secrets", label: "Secrets" },
  { id: "update", label: "Update" },
];

export interface AuditEntry {
  /** Epoch ms. */
  at: number;
  category: AuditCategory;
  /** Short id such as "checkout", "fetch", "delete", "approve", "deny", "start", "finish", "set", "remove". */
  action: string;
  /** One plain sentence. */
  summary: string;
  workspace?: string;
  /** Path, branch or site. */
  target?: string;
  result: AuditResult;
  /** Short error message. */
  detail?: string;
}

const DIR = "audit";
const monthKey = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export async function auditDir(): Promise<string> {
  return join(await appDataDir(), DIR);
}

let chain: Promise<void> = Promise.resolve();

/** Append one entry. Writes are serialized and a failure is only logged to the console; never throws. */
export function audit(entry: Omit<AuditEntry, "at"> & { at?: number }): void {
  const full: AuditEntry = { ...entry, at: entry.at ?? Date.now() };
  if (full.detail) full.detail = full.detail.slice(0, 300);
  chain = chain
    .then(async () => {
      const dir = await auditDir();
      if (!(await exists(dir))) await mkdir(dir, { recursive: true });
      await writeTextFile(await join(dir, `${monthKey(full.at)}.jsonl`), JSON.stringify(full) + "\n", { append: true });
    })
    .catch((e) => console.error("audit write failed", e));
}

/** The months that have a log file (yyyy-MM), newest first. */
export async function auditMonths(): Promise<string[]> {
  const dir = await auditDir();
  if (!(await exists(dir))) return [];
  const names = await readDir(dir).catch(() => []);
  return names
    .map((e) => /^(\d{4}-\d{2})\.jsonl$/.exec(e.name)?.[1])
    .filter((m): m is string => !!m)
    .sort()
    .reverse();
}

/** Read the log (all months, or only `months`), newest first. Bad lines are skipped. */
export async function loadAudit(opts: { months?: string[] } = {}): Promise<AuditEntry[]> {
  const dir = await auditDir();
  const months = opts.months ?? (await auditMonths());
  const out: AuditEntry[] = [];
  for (const m of months) {
    const text = await readTextFile(await join(dir, `${m}.jsonl`)).catch(() => "");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as AuditEntry;
        if (typeof e.at === "number" && typeof e.category === "string" && typeof e.summary === "string") out.push(e);
      } catch {
        // Skip a damaged line.
      }
    }
  }
  return out.sort((a, b) => b.at - a.at);
}
