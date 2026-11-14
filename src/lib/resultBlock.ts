/** Pure extraction of the result parts of a Maven tier log (no I/O): test results, Reactor Summary, BUILD result, total time. */

export interface TestsTotals {
  run: number;
  failures: number;
  errors: number;
  skipped: number;
}

export interface TestResultBlock {
  /** Maven module the block belongs to ("" when unknown). */
  module: string;
  /** "surefire" or "failsafe". */
  plugin: string;
  /** The "Results :" section as printed, blank lines dropped. */
  lines: string[];
}

export interface ResultBlock {
  tests: TestResultBlock[];
  /** Sum of the "Tests run:" summary lines of all results sections; undefined when no tests ran. */
  totals?: TestsTotals;
  /** Reactor Summary through "Finished at", as printed. */
  reactor: string[];
  build?: "SUCCESS" | "FAILURE";
  totalTime?: string;
  finishedAt?: string;
}

const HEADER = /^(?:\[\w+\]\s+)?Results\s*:?\s*$/;
const SUMMARY = /^(?:\[\w+\]\s+)?Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+),\s*Skipped:\s*(\d+)(?:,\s*Flakes:\s*\d+)?\s*$/;
const MOJO = /^\[INFO\]\s+---\s+(\S+)\s+\(.*?\)\s+@\s+(\S+)\s+---/;
const MAX_BLOCK_LINES = 80;
const MAX_REACTOR_LINES = 300;

const clean = (l: string): string => l.replace(/\r$/, "");
const blank = (l: string): boolean => /^(\[\w+\])?\s*$/.test(l);

/** Extract the result block of one tier log. */
export function extractResultBlock(rawLines: readonly string[]): ResultBlock {
  const lines = rawLines.map(clean);
  const out: ResultBlock = { tests: [], reactor: [] };
  let module = "";
  let plugin = "surefire";
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const mojo = MOJO.exec(l);
    if (mojo) {
      module = mojo[2];
      if (/failsafe/.test(mojo[1])) plugin = "failsafe";
      else if (/surefire/.test(mojo[1])) plugin = "surefire";
      continue;
    }
    if (!HEADER.test(l)) continue;
    const block: string[] = [l];
    let j = i + 1;
    let consumed = true;
    for (; j < lines.length && block.length < MAX_BLOCK_LINES; j++) {
      const n = lines[j];
      if (MOJO.test(n) || /Reactor Summary/.test(n)) {
        consumed = false;
        break;
      }
      if (blank(n)) continue;
      block.push(n);
      const s = SUMMARY.exec(n);
      if (s) {
        const t = out.totals ?? (out.totals = { run: 0, failures: 0, errors: 0, skipped: 0 });
        t.run += Number(s[1]);
        t.failures += Number(s[2]);
        t.errors += Number(s[3]);
        t.skipped += Number(s[4]);
        break;
      }
    }
    out.tests.push({ module, plugin, lines: block });
    // Resume after the summary line, or at the line that ended the block so it is still examined.
    i = consumed ? j : j - 1;
  }

  let reactorAt = -1;
  let buildAt = -1;
  for (let i = lines.length - 1; i >= 0 && (reactorAt < 0 || buildAt < 0); i--) {
    if (reactorAt < 0 && /Reactor Summary/.test(lines[i])) reactorAt = i;
    if (buildAt < 0 && /^\[\w+\]\s+BUILD (SUCCESS|FAILURE)/.test(lines[i])) buildAt = i;
  }
  if (buildAt >= 0) out.build = /SUCCESS/.test(lines[buildAt]) ? "SUCCESS" : "FAILURE";
  // Single-module builds have no Reactor Summary: start at the dashed line above BUILD instead.
  const from = reactorAt >= 0 ? reactorAt : buildAt >= 1 && /-{10,}/.test(lines[buildAt - 1]) ? buildAt - 1 : buildAt;
  if (from >= 0) {
    for (let i = from; i < lines.length && out.reactor.length < MAX_REACTOR_LINES; i++) {
      const l = lines[i];
      if (blank(l)) continue;
      out.reactor.push(l);
      const t = /Total time:\s*(.+?)\s*$/.exec(l);
      if (t) out.totalTime = t[1];
      const f = /Finished at:\s*(.+?)\s*$/.exec(l);
      if (f) {
        out.finishedAt = f[1];
        break;
      }
    }
  }
  return out;
}
