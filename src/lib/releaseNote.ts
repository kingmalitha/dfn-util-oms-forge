/**
 * Release note logic without I/O: parsing commit subjects, mapping and grouping them into ticket rows, and the
 * label token expansion. Kept free of runtime imports so a plain node script can run it (the dry run).
 */
import type { TierKey } from "./settings";

export interface Commit {
  hash: string;
  /** Commit date, epoch ms (0 when unknown). */
  date: number;
  subject: string;
}

/** Parse `git log --format=%H%x1f%cI%x1f%s` output. */
export function parseCommitLines(stdout: string): Commit[] {
  const out: Commit[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [hash, iso, ...rest] = line.split("\x1f");
    if (!hash || !/^[0-9a-f]{7,40}$/.test(hash)) continue;
    const t = Date.parse(iso ?? "");
    out.push({ hash, date: Number.isNaN(t) ? 0 : t, subject: rest.join("\x1f") });
  }
  return out;
}

/** Note sections: New Features, Features Changed, Defects Fixed, Features Removed. */
export type NoteType = "NEW" | "CHG" | "BUG" | "REMOVED";
export const NOTE_TYPES: readonly NoteType[] = ["NEW", "CHG", "BUG", "REMOVED"];

export interface ParsedSubject {
  /** Upper-cased commit type (BUG, NEW, CHG, FIX, TEST, REL, ...). */
  type: string;
  /** Upper-cased JIRA key. */
  key: string;
  title: string;
  area: string;
}

const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;

/** `TYPE | JIRA-ID | Title | AREA | ...` with irregular spacing; null when the subject does not follow it. */
export function parseSubject(subject: string): ParsedSubject | null {
  const parts = subject.split("|").map((p) => p.trim());
  if (parts.length < 3) return null;
  const type = parts[0].toUpperCase();
  const key = parts[1].toUpperCase();
  if (!/^[A-Z]{2,8}$/.test(type) || !KEY_RE.test(key)) return null;
  return { type, key, title: parts[2], area: parts[3] ?? "" };
}

/** The first JIRA-like key anywhere in a text, or "". */
export function findKey(text: string): string {
  return /\b([A-Z][A-Z0-9]+-\d+)\b/.exec(text.toUpperCase())?.[1] ?? "";
}

/** "A=B, C=D" to { A: "B", C: "D" } (keys and values upper-cased). */
export function parseTypeMap(text: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of text.split(/[,;\n]/)) {
    const [k, v] = item.split("=").map((x) => x.trim().toUpperCase());
    if (k && v) map[k] = v;
  }
  return map;
}

/** "A, B" to ["A", "B"] (upper-cased). */
export function parseList(text: string): string[] {
  return text
    .split(/[,;\s>]+/)
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
}

export interface NoteRules {
  typeMap: string;
  excludedTypes: string;
  typePriority: string;
}

export interface TierCommits {
  tier: TierKey;
  commits: Commit[];
}

export interface TicketRow {
  /** Stable id of the row (not the JIRA key: a key may be added twice by hand). */
  id: string;
  include: boolean;
  /** JIRA key ("" for a row typed by hand without one). */
  key: string;
  type: NoteType;
  title: string;
  /** Where the title came from; a JIRA summary replaces "commit" titles only, never a "manual" one. */
  titleSource: "jira" | "commit" | "manual";
  /** Tiers that have commits for this key (informational; not in the document). */
  impact: TierKey[];
  /** Title of the most recent commit (the fallback when JIRA has no answer). */
  commitTitle: string;
  /** Added by hand (or from an unparsed commit): kept when the commits are collected again. */
  manual?: boolean;
}

export interface UnparsedCommit {
  tier: TierKey;
  hash: string;
  subject: string;
  /** Why it is not a row: not in the TYPE | KEY | Title format, or a commit type without a mapping. */
  reason: string;
}

export interface Collected {
  rows: TicketRow[];
  unparsed: UnparsedCommit[];
  /** Commits left out by the excluded types (TEST, REL, ...). */
  excluded: number;
  /** Commit count per tier (as given). */
  counts: Partial<Record<TierKey, number>>;
}

let seq = 0;
export const newRowId = (): string => `r${Date.now().toString(36)}${(seq++).toString(36)}`;

const TIER_ORDER: readonly TierKey[] = ["core", "country", "custom"];

/**
 * Turn the commits of every tier into ticket rows: excluded types dropped, types mapped, grouped by JIRA key across tiers.
 * The type comes from the priority list when the commits of one key disagree; the title from the most recent commit;
 * the impact is the set of tiers. Commits that do not parse (or have an unmapped type) are returned in `unparsed`.
 */
export function collectTickets(perTier: TierCommits[], rules: NoteRules): Collected {
  const typeMap = parseTypeMap(rules.typeMap);
  const excluded = new Set(parseList(rules.excludedTypes));
  const priority = parseList(rules.typePriority);
  const rank = (t: string): number => {
    const i = priority.indexOf(t);
    return i < 0 ? priority.length : i;
  };
  const groups = new Map<string, { type: string; date: number; title: string; tiers: Set<TierKey> }>();
  const unparsed: UnparsedCommit[] = [];
  const counts: Collected["counts"] = {};
  let excludedCount = 0;
  for (const { tier, commits } of perTier) {
    counts[tier] = commits.length;
    for (const c of commits) {
      const p = parseSubject(c.subject);
      if (!p) {
        if (/^merge\b/i.test(c.subject.trim())) {
          excludedCount++;
          continue;
        }
        unparsed.push({ tier, hash: c.hash, subject: c.subject, reason: "Not in the TYPE | JIRA-ID | Title format" });
        continue;
      }
      if (excluded.has(p.type)) {
        excludedCount++;
        continue;
      }
      const noteType = typeMap[p.type];
      if (!noteType || !(NOTE_TYPES as readonly string[]).includes(noteType)) {
        unparsed.push({ tier, hash: c.hash, subject: c.subject, reason: `Commit type ${p.type} has no mapping` });
        continue;
      }
      const g = groups.get(p.key);
      if (!g) {
        groups.set(p.key, { type: noteType, date: c.date, title: p.title, tiers: new Set([tier]) });
        continue;
      }
      g.tiers.add(tier);
      if (rank(noteType) < rank(g.type)) g.type = noteType;
      if (c.date > g.date) {
        g.date = c.date;
        g.title = p.title;
      }
    }
  }
  const rows = [...groups.entries()]
    .sort((a, b) => b[1].date - a[1].date)
    .map(([key, g]): TicketRow => ({
      id: newRowId(),
      include: true,
      key,
      type: g.type as NoteType,
      title: g.title,
      titleSource: "commit",
      impact: TIER_ORDER.filter((t) => g.tiers.has(t)),
      commitTitle: g.title,
    }));
  return { rows, unparsed, excluded: excludedCount, counts };
}

/**
 * Expand `{name}` tokens from `vars` and `{prop:Name}` tokens through `prop` (a POM property resolver).
 * Unknown `{name}` tokens are left as they are.
 */
export function expandTemplate(template: string, vars: Record<string, string>, prop: (name: string) => string): string {
  return template
    .replace(/\{prop:([^}]+)\}/g, (_w, name: string) => prop(name.trim()))
    .replace(/\{([A-Za-z]+)\}/g, (w, name: string) => (Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : w));
}

/** dd/MM/yyyy, the date format of the revision history. */
export function formatNoteDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** Rows after collecting again: edits of rows that are still there are kept, manual rows stay, vanished rows go. */
export function mergeRows(prev: TicketRow[], next: TicketRow[]): TicketRow[] {
  const byKey = new Map(prev.filter((r) => r.key && !r.manual).map((r) => [r.key, r]));
  const merged = next.map((n) => {
    const p = byKey.get(n.key);
    return p ? { ...p, impact: n.impact, commitTitle: n.commitTitle } : n;
  });
  return [...merged, ...prev.filter((r) => r.manual)];
}

const SECTION_TITLE: Record<NoteType, string> = { NEW: "New Features", CHG: "Features Changed", BUG: "Defects Fixed", REMOVED: "Features Removed" };

/** The included rows as text for the clipboard: one `[TYPE] KEY - title` line each, or markdown sections of `- KEY: title` bullets. */
export function ticketsToText(rows: TicketRow[], markdown: boolean): string {
  const list = rows.filter((r) => r.include);
  const line = (r: TicketRow): string => (markdown ? `- ${r.key ? `${r.key}: ` : ""}${r.title.trim() || "-"}` : `[${r.type}] ${r.key ? `${r.key} - ` : ""}${r.title.trim() || "-"}`);
  if (!markdown) return list.map(line).join("\n");
  return NOTE_TYPES.filter((t) => list.some((r) => r.type === t))
    .map((t) => `## ${SECTION_TITLE[t]}\n${list.filter((r) => r.type === t).map(line).join("\n")}`)
    .join("\n\n");
}
