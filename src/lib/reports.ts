import { exists, readDir, readTextFile } from "@tauri-apps/plugin-fs";
import { splitArgs } from "./maven";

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

/** Test counts of one Maven module (surefire and failsafe reports merged). Passed = tests - failures - errors - skipped. */
export interface ModuleStat {
  /** Module folder relative to the tier folder (empty for the tier root). */
  module: string;
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  timeMs?: number;
}

/** One slow testcase (the slowest ones per tier are stored in run.json). */
export interface SlowTest {
  module: string;
  className: string;
  method: string;
  timeMs: number;
  status: "passed" | "failed" | "skipped";
}

/** Testcases kept per tier in the digest. */
export const MAX_SLOWEST = 50;

export interface ReportDigest {
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  failed: FailedTest[];
  /** Per-module breakdown; absent in digests of runs saved before it existed. */
  modules?: ModuleStat[];
  /** Slowest testcases (top MAX_SLOWEST, slowest first); absent in digests of runs saved before it existed. */
  slowest?: SlowTest[];
  /** Sum of the testcase times (only while parsing; not stored). */
  timeMs?: number;
}

const REPORT_DIRS = ["surefire-reports", "failsafe-reports"] as const;
const SKIP_DIRS = new Set(["target", "src", ".git", "node_modules", ".idea"]);
const MAX_DEPTH = 4;
const TRACE_LINES = 12;
const TEST_SCAN_DEPTH = 14;
const MAX_TEST_CLASSES = 3000;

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
    const t = parseFloat(tc.getAttribute("time") ?? "");
    if (Number.isFinite(t)) digest.timeMs = (digest.timeMs ?? 0) + Math.round(t * 1000);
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
  const byModule = new Map<string, ModuleStat>();
  const slow: SlowTest[] = [];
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
        for (const x of d.slowest ?? []) slow.push(x);
        const m = byModule.get(module) ?? { module, tests: 0, failures: 0, errors: 0, skipped: 0 };
        m.tests += d.tests;
        m.failures += d.failures;
        m.errors += d.errors;
        m.skipped += d.skipped;
        if (d.timeMs !== undefined) m.timeMs = (m.timeMs ?? 0) + d.timeMs;
        byModule.set(module, m);
      } catch {
        // Unreadable report: ignore, the log still has the details.
      }
    }
  }
  total.slowest = slow.sort((a, b) => b.timeMs - a.timeMs).slice(0, MAX_SLOWEST);
  total.modules = [...byModule.values()].filter((m) => m.tests > 0);
  return total;
}

/** One test to run: a class, or one method of it when `method` is set. */
export interface TestTarget {
  module: string;
  className: string;
  method: string;
  source: FailedTest["source"];
}

/**
 * Maven args for one test: `-B -pl <module> test -Dtest=Class#method -DfailIfNoTests=false`
 * (failsafe uses `verify` and `-Dit.test`). `modeArgs` are the args of the build mode that was used
 * (e.g. the IT profile), `offline` adds -o, `extraArgs` are the tier's saved extra args.
 */
export function testArgs(t: TestTarget, modeArgs = "", offline = true, extraArgs = ""): string[] {
  const simple = t.className.split(".").pop() ?? t.className;
  const sel = t.method ? `${simple}#${t.method}` : simple;
  const failsafe = t.source === "failsafe";
  return [
    "-B",
    ...(t.module ? ["-pl", t.module] : []),
    failsafe ? "verify" : "test",
    ...splitArgs(modeArgs),
    ...(offline ? ["-o"] : []),
    ...splitArgs(extraArgs),
    `${failsafe ? "-Dit.test" : "-Dtest"}=${sel}`,
    "-DfailIfNoTests=false",
  ];
}

/** `mvn ...` line for one failed test, optionally prefixed with `cd` into the tier folder. Same args as a "Run test" run. */
export function rerunCommand(t: FailedTest, tierDir?: string, modeArgs = "", offline = true, extraArgs = ""): string {
  const cd = tierDir ? `cd /d "${tierDir}" && ` : "";
  return `${cd}mvn ${testArgs(t, modeArgs, offline, extraArgs).join(" ")}`;
}

/** Simple names of test classes under `<module>/src/test/java` (read-only, depth capped), sorted. */
export async function findTestClasses(tierDir: string, module: string): Promise<string[]> {
  const sep = tierDir.includes("/") && !tierDir.includes("\\") ? "/" : "\\";
  const root = [tierDir.replace(/[\\/]+$/, ""), ...module.split("/").filter(Boolean), "src", "test", "java"].join(sep);
  const out = new Set<string>();
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (out.size >= MAX_TEST_CLASSES) return;
    for (const e of await readDir(dir).catch(() => [])) {
      if (e.isDirectory && depth < TEST_SCAN_DEPTH) await walk(`${dir}${sep}${e.name}`, depth + 1);
      else if (e.isFile && /(Test|Tests|TestCase|IT)\.java$/.test(e.name)) out.add(e.name.replace(/\.java$/, ""));
    }
  };
  await walk(root, 0);
  return [...out].sort();
}
