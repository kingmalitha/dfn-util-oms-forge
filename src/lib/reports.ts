import { exists, readDir, readTextFile } from "@tauri-apps/plugin-fs";

export interface FailedTest {
  /** Maven module folder relative to the tier folder (empty for the tier root). */
  module: string;
  className: string;
  method: string;
  kind: "failure" | "error";
  message: string;
  /** First lines of the stack trace. */
  trace: string;
  /** "surefire" (unit) or "failsafe" (integration). */
  source: "surefire" | "failsafe";
}

export interface ReportDigest {
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  failed: FailedTest[];
}

const REPORT_DIRS = ["surefire-reports", "failsafe-reports"] as const;
const SKIP_DIRS = new Set(["target", "src", ".git", "node_modules", ".idea"]);
const MAX_DEPTH = 4;
const TRACE_LINES = 12;

/** Find `target/<surefire|failsafe>-reports` folders under a tier folder (module depth limited). */
export async function findReportDirs(tierDir: string): Promise<{ dir: string; module: string; source: FailedTest["source"] }[]> {
  const out: { dir: string; module: string; source: FailedTest["source"] }[] = [];
  const sep = tierDir.includes("/") && !tierDir.includes("\\") ? "/" : "\\";
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    for (const r of REPORT_DIRS) {
      const p = `${dir}${sep}target${sep}${r}`;
      if (await exists(p).catch(() => false)) {
        out.push({ dir: p, module: rel, source: r === "surefire-reports" ? "surefire" : "failsafe" });
      }
    }
    if (depth >= MAX_DEPTH) return;
    const entries = await readDir(dir).catch(() => []);
    for (const e of entries) {
      if (e.isDirectory && !SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) {
        await walk(`${dir}${sep}${e.name}`, rel ? `${rel}/${e.name}` : e.name, depth + 1);
      }
    }
  };
  await walk(tierDir, "", 0);
  return out;
}

/** Parse one TEST-*.xml report; returns counts and its failed test cases. */
export function parseReportXml(xml: string, module: string, source: FailedTest["source"]): ReportDigest {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const digest: ReportDigest = { tests: 0, failures: 0, errors: 0, skipped: 0, failed: [] };
  if (doc.querySelector("parsererror")) return digest;
  for (const tc of Array.from(doc.getElementsByTagName("testcase"))) {
    digest.tests++;
    if (tc.getElementsByTagName("skipped").length) digest.skipped++;
    for (const kind of ["failure", "error"] as const) {
      const el = tc.getElementsByTagName(kind)[0];
      if (!el) continue;
      if (kind === "failure") digest.failures++;
      else digest.errors++;
      digest.failed.push({
        module,
        className: tc.getAttribute("classname") ?? "",
        method: (tc.getAttribute("name") ?? "").replace(/\[.*$/, ""),
        kind,
        message: (el.getAttribute("message") ?? el.getAttribute("type") ?? "").trim(),
        trace: (el.textContent ?? "").trim().split(/\r?\n/).slice(0, TRACE_LINES).join("\n"),
        source,
      });
    }
  }
  return digest;
}

/** Read every TEST-*.xml under a tier folder and merge into one digest. */
export async function collectTierDigest(tierDir: string): Promise<ReportDigest> {
  const total: ReportDigest = { tests: 0, failures: 0, errors: 0, skipped: 0, failed: [] };
  const sep = tierDir.includes("/") && !tierDir.includes("\\") ? "/" : "\\";
  for (const { dir, module, source } of await findReportDirs(tierDir)) {
    const files = (await readDir(dir).catch(() => [])).filter((f) => /^TEST-.*\.xml$/.test(f.name));
    for (const f of files) {
      try {
        const d = parseReportXml(await readTextFile(`${dir}${sep}${f.name}`), module, source);
        total.tests += d.tests;
        total.failures += d.failures;
        total.errors += d.errors;
        total.skipped += d.skipped;
        total.failed.push(...d.failed);
      } catch {
        // Unreadable report: ignore, the log still has the details.
      }
    }
  }
  return total;
}

/**
 * `mvn -pl <module> test -Dtest=Class#method` for one failed test (failsafe uses verify/-Dit.test).
 * `modeArgs` are the args of the build mode that was used (e.g. the IT profile); `offline` adds -o.
 */
export function rerunCommand(t: FailedTest, tierDir?: string, modeArgs = "", offline = true): string {
  const cd = tierDir ? `cd /d "${tierDir}" && ` : "";
  const pl = t.module ? `-pl ${t.module} ` : "";
  const simple = t.className.split(".").pop() ?? t.className;
  const extra = `${modeArgs.trim() ? ` ${modeArgs.trim()}` : ""}${offline ? " -o" : ""}`;
  if (t.source === "failsafe") return `${cd}mvn ${pl}verify${extra} -Dit.test=${simple}#${t.method}`;
  return `${cd}mvn ${pl}test${extra} -Dtest=${simple}#${t.method}`;
}
