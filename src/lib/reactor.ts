/** Pure parser for Maven's "Reactor Summary" block (no I/O). */

export type ModuleStatus = "SUCCESS" | "FAILURE" | "SKIPPED";

export interface ModuleTime {
  /** Project name as printed by Maven (first word; the version that follows is dropped). */
  name: string;
  status: ModuleStatus;
  /** Wall time of the module; absent when Maven prints none (SKIPPED). */
  seconds?: number;
}

const LINE = /^\[INFO\]\s+(\S.*?)\s+\.+\s+(SUCCESS|FAILURE|SKIPPED)\b\s*(?:\[\s*([^\]]*?)\s*\])?\s*$/;

/** "45.512 s" -> 45.512, "01:02 min" -> 62, "1:02:03 h" -> 3723. Undefined when unknown. */
export function parseSummaryTime(text: string): number | undefined {
  const m = /^(\d+(?:[.:]\d+)*)\s*(s|min|h)$/.exec(text.trim());
  if (!m) return undefined;
  if (m[2] === "s") return Number(m[1]);
  const parts = m[1].split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

/** Module rows of the Reactor Summary in a tier log (empty when there is none). Later summaries win. */
export function parseReactorSummary(lines: readonly string[]): ModuleTime[] {
  let out: ModuleTime[] = [];
  let inSummary = false;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (/^\[INFO\]\s+Reactor Summary/.test(line)) {
      inSummary = true;
      out = [];
      continue;
    }
    if (!inSummary) continue;
    // A dashed line right under the header (Maven 3.9) must not end the block before the rows.
    if ((out.length > 0 && /^\[INFO\]\s*-{10,}/.test(line)) || /^\[(INFO|ERROR)\]\s+BUILD\b/.test(line)) {
      inSummary = false;
      continue;
    }
    const m = LINE.exec(line);
    if (!m) continue;
    const name = m[1].split(/\s+/)[0];
    const seconds = m[3] ? parseSummaryTime(m[3]) : undefined;
    out.push({ name, status: m[2] as ModuleStatus, ...(seconds !== undefined ? { seconds } : {}) });
  }
  return out;
}
