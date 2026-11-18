/**
 * Trace: is change X (Jira id, commit hash or text) contained in branch Y, in each tier repo?
 * Pure TypeScript, no React. All git goes through the gate (`runGitAction`); only the optional `fetch` writes (remote-tracking refs).
 *
 * Per seed (a commit found for the query) and per target branch ref:
 *  1. CONTAINED   `merge-base --is-ancestor <sha> <ref tip>` (exit 0; exit 1 is the normal "no", not an error).
 *  2. EQUIVALENT  a cherry-picked copy (same patch, different hash) via `log --cherry-mark`, batched (see `traceTier`).
 *  3. MENTIONED   a commit on the branch (merges included) whose message mentions the query (Jira/text only).
 *  4. NONE
 */
import { stat } from "@tauri-apps/plugin-fs";
import { isGitBlocked, runGitAction, type GitOut } from "./gitCommands";
import { TIER_KEYS, tierLabel, tierRole, type Profile, type TierKey } from "./settings";

export type QueryKind = "jira" | "hash" | "text";

/** Auto-detect what the query box holds. */
export function detectQuery(raw: string): { kind: QueryKind; value: string } {
  const value = raw.trim().replace(/[\r\n\x00-\x1f]+/g, " ").slice(0, 200);
  if (/^[A-Z][A-Z0-9]+-\d+$/i.test(value)) return { kind: "jira", value: value.toUpperCase() };
  if (/^[0-9a-f]{7,40}$/i.test(value)) return { kind: "hash", value: value.toLowerCase() };
  return { kind: "text", value };
}

const esc = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

export type CellState = "contained" | "equivalent" | "mentioned" | "none" | "error";

export interface TraceCommit {
  hash: string;
  short: string;
  subject: string;
}

export interface TraceCell {
  state: CellState;
  /** Short description of how the state was decided. */
  method: string;
  /** The matching commit on the branch (the equivalent copy, or the mentioning commit). */
  via?: TraceCommit;
  /** Other candidates when the match is not unique. */
  note?: string;
  /** git commands that were run for this cell. */
  commands: string[];
  error?: string;
}

export interface TraceSeed {
  id: string;
  tier: TierKey;
  hash: string;
  short: string;
  author: string;
  date: string;
  subject: string;
}

export interface TraceRef {
  /** Full ref name (the stable key), e.g. refs/heads/development. */
  ref: string;
  /** Short branch name without the remote, e.g. development. */
  name: string;
  /** Column label (the short name). */
  label: string;
  /** Commit the name resolves to: origin if the branch exists there, else the local one. */
  tip: string;
  /** Committer date of the tip, epoch seconds. */
  tipDate: number;
  /** The local branch points elsewhere than origin (the verdict uses origin). */
  localDiffers: boolean;
}

/** A raw git ref of a branch name (local or remote). */
export interface RawRef {
  ref: string;
  name: string;
  /** `name` for local, `origin/name` for remote. */
  label: string;
  tip: string;
  /** Committer date of the tip, epoch seconds. */
  tipDate: number;
  remote: boolean;
  /** A tag (Compare only): `label` is `tags/<name>`, `tip` the tagged commit. */
  tag?: boolean;
}
export interface RawPair {
  local?: RawRef;
  remote?: RawRef;
}

/** One row of the Branches view: a single ref (local and origin are separate rows) with its verdict per commit. */
export interface TraceRow {
  ref: string;
  name: string;
  label: string;
  where: "local" | "origin";
  tip: string;
  tipDate: number;
  /** Verdict per seed id. */
  cells: Record<string, TraceCell>;
}

/** The costly checks, switched on or off in the Trace options (stored globally in trace.json). */
export interface TraceOpts {
  /** Equivalent-patch (cherry-pick) check on the selected branches. */
  cherrySelected: boolean;
  /** Same check in all-branches mode, run automatically after the contains step. */
  cherryAll: boolean;
  /** How many other recent branches the all-branches cherry check covers (5..100). */
  cherryAllLimit: number;
  /** Message mention check (per-branch grep) on the selected branches. */
  mention: boolean;
  /** Skip branches whose tip is dated before the commit. */
  skipOlder: boolean;
  /** Commits whose subject starts with one of these (case-insensitive, then a space, | : - or the end) start out excluded from the status. */
  excludePrefixes: string[];
  /** Compare mode: commits per page (10..500). */
  compareLimit: number;
  /** Compare mode: days before the oldest listed commit that the cherry-pick and Jira checks look back (30..3650). */
  compareLookbackDays: number;
}

export const DEFAULT_TRACE_OPTS: TraceOpts = { cherrySelected: true, cherryAll: false, cherryAllLimit: 20, mention: true, skipOlder: true, excludePrefixes: ["REL"], compareLimit: 50, compareLookbackDays: 180 };

export interface TierTrace {
  tier: TierKey;
  role: string;
  label: string;
  path: string;
  /** Set when the repo could not be read at all (no folder, not a repo, blocked command). */
  error?: string;
  /** Hash query: the commit does not exist in this repo. */
  notInRepo?: boolean;
  seeds: TraceSeed[];
  /** git commands that found the seeds. */
  seedCommands: string[];
  /** Columns of the Commits view: one per branch name. */
  refs: TraceRef[];
  /** Rows of the Branches view: one per ref (local and origin apart). */
  rows: TraceRow[];
  /** Raw refs per branch name, and the verdicts of the refs that point elsewhere than the resolved one. */
  raw: Record<string, RawPair>;
  side: Record<string, Record<string, TraceCell>>;
  /** cells[seed.id][ref.ref] */
  cells: Record<string, Record<string, TraceCell>>;
  /** Time of the last fetch (FETCH_HEAD mtime): a Date, or "unknown" when it cannot be read. */
  fetchedAt: Date | "unknown";
  /** Seeds were cut at the 5000 commit limit. */
  truncated?: boolean;
  /** Wall time of this tier, ms, and how many git calls ran (cached repeats not counted). */
  ms: number;
  gitCalls: number;
  /** Batched cherry-mark runs, with the time each took. */
  cherryRuns: { range: string; ms: number }[];
  /** All-branches mode (no branch was picked): the columns are the branches with a hit, out of `searched`. */
  allMode?: boolean;
  searched?: number;
  /** All-branches mode: every searched ref (the columns are the ones with a hit). */
  allRefs?: TraceRef[];
  /** All-branches mode: set after the opt-in cherry-pick check, with how many branches it covered. */
  cherryChecked?: number;
}

export interface TraceResult {
  query: string;
  kind: QueryKind;
  since: string;
  ranAt: Date;
  tiers: TierTrace[];
}

export interface TraceOptions {
  profile: Profile;
  options: TraceOpts;
  /** The enabled tiers, each with its own short branch names (local and origin refs of a name are both traced). */
  tiers: { tier: TierKey; branches: string[] }[];
  query: string;
  /** yyyy-mm-dd or empty. */
  since: string;
  onProgress?: (text: string) => void;
  isCancelled?: () => boolean;
}

const US = "\x1f";
const RS = "\x1e";
const SINCE_ALL = "1980-01-01";
const MAX_CONCURRENCY = 4;
const DAY = 86400000;
const OLDER: TraceCell = { state: "none", method: "Branch older than the commit (its tip is dated before the commit)", commands: [] };
const NOT_CHECKED_SIDE: TraceCell = { state: "none", method: "Not checked for this ref (the cherry-pick and mention checks use the origin branch)", commands: [] };
const NONE: TraceCell = { state: "none", method: "Not contained, no equivalent patch", commands: [] };

/** Run tasks with at most `n` in flight. */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const x = items[i++];
      await fn(x);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

const shortOf = (h: string) => h.slice(0, 8);
const firstLine = (s: string) => s.split(/\r?\n/, 1)[0].trim();
const ymd = (ms: number) => new Date(Math.max(ms, Date.parse(SINCE_ALL))).toISOString().slice(0, 10);

/** Records of `%H US %h US ... US %B RS`. */
function parseRecords(out: string): string[][] {
  return out
    .split(RS)
    .map((r) => r.replace(/^[\r\n]+/, ""))
    .filter((r) => r.trim() !== "")
    .map((r) => r.split(US));
}

/** Jira ids match as a whole token: NTPSFC-119 must not match NTPSFC-1199. */
function messageMatcher(kind: QueryKind, value: string): (msg: string) => boolean {
  if (kind === "jira") {
    const re = new RegExp(`(^|[^A-Za-z0-9])${esc(value)}(?!\\d)`, "i");
    return (m) => re.test(m);
  }
  const lower = value.toLowerCase();
  return (m) => m.toLowerCase().includes(lower);
}

/** One tier's git calls: identical calls in the same run share the result. */
class Run {
  private cache = new Map<string, Promise<GitOut>>();
  calls = 0;
  constructor(readonly cwd: string) {}

  git(id: string, args: string[]): Promise<GitOut> {
    const key = `${id}\u0000${args.join("\u0000")}`;
    let p = this.cache.get(key);
    if (!p) {
      this.calls++;
      p = runGitAction(id, this.cwd, args);
      this.cache.set(key, p);
    }
    return p;
  }
}

const cmdText = (args: string[]) => `git ${args.join(" ")}`;

/** Time of the last fetch (FETCH_HEAD mtime), or "unknown" (never fetched, a worktree, or no read access). */
export async function readFetchedAt(path: string): Promise<Date | "unknown"> {
  if (!path) return "unknown";
  try {
    const s = await stat(`${path.replace(/[\\/]+$/, "")}/.git/FETCH_HEAD`);
    return s.mtime ?? "unknown";
  } catch {
    return "unknown";
  }
}

/** `git fetch --prune origin` (user-confirmed by the caller; blocked by default in Settings > Git). Returns the error text, or "" on success. */
export async function fetchOrigin(path: string): Promise<string> {
  try {
    const out = await runGitAction("fetch", path, ["fetch", "--prune", "origin"]);
    return out.code === 0 ? "" : out.stderr.trim() || `git exited with ${out.code}`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

async function listRefs(run: Run): Promise<{ refs: RawRef[]; error?: string }> {
  const out = await run.git("trace-refs", ["for-each-ref", "--format=%(refname)|%(objectname)|%(committerdate:unix)", "refs/heads", "refs/remotes"]);
  if (out.code !== 0) return { refs: [], error: out.stderr.trim() || `git exited with ${out.code}` };
  const refs: RawRef[] = [];
  for (const line of out.stdout.split(/\r?\n/)) {
    const [ref, tip, date] = line.split("|").map((x) => x.trim());
    const tipDate = Number(date) || 0;
    if (!ref || !/^[0-9a-f]{40}$/.test(tip ?? "") || !/^refs\/(heads|remotes)\/[A-Za-z0-9._/@+-]+$/.test(ref)) continue;
    if (ref.startsWith("refs/heads/")) {
      const name = ref.slice("refs/heads/".length);
      refs.push({ ref, name, label: name, tip, tipDate, remote: false });
    } else {
      const rest = ref.slice("refs/remotes/".length);
      const slash = rest.indexOf("/");
      if (slash < 0) continue;
      const name = rest.slice(slash + 1);
      if (name === "HEAD") continue;
      refs.push({ ref, name, label: rest, tip, tipDate, remote: true });
    }
  }
  return { refs };
}

/** One branch name of a repo, local and origin merged. */
export interface BranchOption {
  name: string;
  local: boolean;
  remote: boolean;
}

/** Branches of one repo merged by short name, and the checked-out branch ("" when detached or unreadable). */
export async function listTierBranches(path: string): Promise<{ options: BranchOption[]; current: string }> {
  const run = new Run(path);
  const map = new Map<string, BranchOption>();
  const { refs } = await listRefs(run);
  for (const r of refs) {
    const o = map.get(r.name) ?? { name: r.name, local: false, remote: false };
    if (r.remote) o.remote = true;
    else o.local = true;
    map.set(r.name, o);
  }
  let current = "";
  try {
    const out = await run.git("branch-current", ["branch", "--show-current"]);
    if (out.code === 0) current = out.stdout.trim();
  } catch {
    // Blocked or unreadable: no "Current" group.
  }
  return { options: [...map.values()], current };
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const isHotfix = (n: string) => /hotfix/i.test(n);
const isRelease = (n: string) => /release/i.test(n);
const isDevelopment = (n: string) => /^development/i.test(n);

export interface BranchGroup {
  id: "current" | "development" | "hotfix" | "release" | "other";
  label: string;
  items: BranchOption[];
}

/** Picker groups: Current, Development (development*), Hotfix (newest version first), Release, Other. A branch lands in the first group that fits. Empty groups are left out. */
export function groupBranches(options: BranchOption[], current: string): BranchGroup[] {
  const groups: BranchGroup[] = [
    { id: "current", label: "Current", items: [] },
    { id: "development", label: "Development", items: [] },
    { id: "hotfix", label: "Hotfix", items: [] },
    { id: "release", label: "Release", items: [] },
    { id: "other", label: "Other", items: [] },
  ];
  const at = (id: BranchGroup["id"]) => groups.find((g) => g.id === id)!.items;
  for (const o of options) {
    if (o.name === current) at("current").push(o);
    else if (isDevelopment(o.name)) at("development").push(o);
    else if (isHotfix(o.name)) at("hotfix").push(o);
    else if (isRelease(o.name)) at("release").push(o);
    else at("other").push(o);
  }
  for (const g of groups) g.items.sort((a, b) => (g.id === "hotfix" ? natural(b.name, a.name) : natural(a.name, b.name)));
  return groups.filter((g) => g.items.length > 0);
}

/** Default selection when nothing is stored: the current branch, any development* branch and the newest hotfix. */
export function defaultSelection(options: BranchOption[], current: string): string[] {
  const names = new Set(options.map((o) => o.name));
  const out: string[] = [];
  if (current && names.has(current)) out.push(current);
  for (const o of options) if (isDevelopment(o.name) && !out.includes(o.name)) out.push(o.name);
  const hotfix = options.filter((o) => isHotfix(o.name)).sort((a, b) => natural(b.name, a.name))[0];
  if (hotfix && !out.includes(hotfix.name)) out.push(hotfix.name);
  return out;
}

/** Longest prefix shared by the repo hotfix/release names, cut at a separator (for example "DFNNTPOMS_SA_SFC_X_"); "" when fewer than two names or nothing shared. */
export function commonPrefix(options: BranchOption[]): string {
  const names = options.map((o) => o.name).filter((n) => isHotfix(n) || isRelease(n));
  if (names.length < 2) return "";
  let p = names[0];
  for (const n of names) while (!n.startsWith(p)) p = p.slice(0, -1);
  const cut = Math.max(p.lastIndexOf("_"), p.lastIndexOf("-"), p.lastIndexOf("/"), p.lastIndexOf("."));
  return cut > 0 ? p.slice(0, cut + 1) : "";
}

/** Chip text: the name without the shared prefix, or the full name when the rest would be too short. */
export function shortBranchName(name: string, prefix: string): string {
  if (!prefix || !name.startsWith(prefix)) return name;
  const rest = name.slice(prefix.length);
  return rest.length >= 4 ? rest : name;
}

const groupRank = (n: string) => (isDevelopment(n) ? 0 : isHotfix(n) ? 1 : isRelease(n) ? 2 : 3);
/** All-branches column order: development, hotfix (newest version first), release, the rest A-Z. */
function compareForDisplay(a: { name: string }, b: { name: string }): number {
  const ra = groupRank(a.name);
  const rb = groupRank(b.name);
  if (ra !== rb) return ra - rb;
  return ra === 1 ? natural(b.name, a.name) : natural(a.name, b.name);
}

/** Row order inside a status: development, hotfix newest first, release, other; origin before local. */
export function compareRows(a: TraceRow, b: TraceRow): number {
  return compareForDisplay(a, b) || Number(b.where === "origin") - Number(a.where === "origin");
}

export interface RowStatus {
  kind: "all" | "partial" | "none";
  n: number;
  contained: number;
  equivalent: number;
}

/** Contained + equivalent count as present. "all" = every commit present, "partial" = some, "none" = no commit. */
export function rowStatus(seeds: TraceSeed[], row: TraceRow): RowStatus {
  let contained = 0;
  let equivalent = 0;
  for (const s of seeds) {
    const st = row.cells[s.id]?.state;
    if (st === "contained") contained++;
    else if (st === "equivalent") equivalent++;
  }
  const present = contained + equivalent;
  return { kind: present === seeds.length && present > 0 ? "all" : present > 0 ? "partial" : "none", n: seeds.length, contained, equivalent };
}

/** The prefix that auto-excludes a commit (for example "REL" for "REL | 3.090"), if any. */
export function excludedBy(subject: string, prefixes: string[]): string | undefined {
  const text = subject.trimStart().toLowerCase();
  for (const p of prefixes) {
    const t = p.trim().toLowerCase();
    if (!t || !text.startsWith(t)) continue;
    const next = text.charAt(t.length);
    if (next === "" || /[\s|:\-]/.test(next)) return p.trim();
  }
  return undefined;
}

export type BranchGroupId = "development" | "hotfix" | "release" | "other";

/** One branch name with its local and origin rows merged (the verdicts shown come from origin when it exists, else local). */
export interface BranchEntry {
  name: string;
  group: BranchGroupId;
  primary: TraceRow;
  origin?: TraceRow;
  local?: TraceRow;
}

const groupOf = (n: string): BranchGroupId => (isDevelopment(n) ? "development" : isHotfix(n) ? "hotfix" : isRelease(n) ? "release" : "other");
const GROUP_ORDER: BranchGroupId[] = ["development", "hotfix", "release", "other"];

/** Branch entries in group order (development, hotfix newest version first, release, other); inside the other groups the engine order is kept. */
export function branchEntries(t: TierTrace): BranchEntry[] {
  const map = new Map<string, BranchEntry>();
  for (const row of t.rows) {
    const e = map.get(row.name) ?? ({ name: row.name, group: groupOf(row.name), primary: row } as BranchEntry);
    if (row.where === "origin") e.origin = row;
    else e.local = row;
    e.primary = e.origin ?? e.local ?? row;
    map.set(row.name, e);
  }
  const all = [...map.values()];
  const out: BranchEntry[] = [];
  for (const g of GROUP_ORDER) {
    const items = all.filter((e) => e.group === g);
    if (g === "hotfix") items.sort((a, b) => natural(b.name, a.name));
    out.push(...items);
  }
  return out;
}

export type DotKind = "contained" | "equivalent" | "missing" | "unchecked" | "error";

/** Verdict as a dot: contained, equivalent, missing, not checked, error. */
export function dotKind(c: TraceCell | undefined): DotKind {
  if (!c) return "unchecked";
  if (c.state === "contained") return "contained";
  if (c.state === "equivalent") return "equivalent";
  if (c.state === "error") return "error";
  return c.method.startsWith("Not checked") ? "unchecked" : "missing";
}

export const DOT_CHAR: Record<DotKind, string> = { contained: "●", equivalent: "=", missing: "○", unchecked: "·", error: "!" };

function toSeed(tier: TierKey, f: string[]): TraceSeed {
  return { id: `${tier}:${f[0]}`, tier, hash: f[0], short: f[1] || shortOf(f[0]), author: f[2] ?? "", date: f[3] ?? "", subject: firstLine(f[4] ?? "") };
}

/** Batched equivalent-patch check (see the comment in traceTier) over the given refs, for the seeds that have no verdict there yet. Returns nothing; fills `cells`. */
async function cherryStep(
  run: Run,
  seeds: TraceSeed[],
  refs: TraceRef[],
  cells: Record<string, Record<string, TraceCell>>,
  ctx: { cancelled: () => boolean; cherryRuns: TierTrace["cherryRuns"]; tick: () => void; addTotal: (n: number) => void },
): Promise<void> {
  const open = (r: TraceRef) => seeds.filter((s) => !cells[s.id][r.ref]);
  const cherryRefs = refs.filter((r) => open(r).length > 0);
  const missing = new Set(cherryRefs.flatMap((r) => open(r).map((s) => s.id)));
  const ordered = seeds.filter((s) => missing.has(s.id)).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const groups: { tip: TraceSeed; seeds: TraceSeed[] }[] = [];
  for (const s of ordered) {
    let g: (typeof groups)[number] | undefined;
    for (const cand of groups) {
      if (ctx.cancelled()) break;
      if ((await run.git("trace-ancestor", ["merge-base", "--is-ancestor", s.hash, cand.tip.hash])).code === 0) {
        g = cand;
        break;
      }
    }
    if (g) g.seeds.push(s);
    else groups.push({ tip: s, seeds: [s] });
  }
  const jobs = cherryRefs.flatMap((r) => groups.filter((g) => g.seeds.some((s) => !cells[s.id][r.ref])).map((g) => ({ r, g })));
  ctx.addTotal(jobs.length);
  await pool(jobs, MAX_CONCURRENCY, async ({ r, g }) => {
    if (ctx.cancelled()) return;
    const since = ymd(Math.min(...g.seeds.map((s) => Date.parse(s.date) || Date.now())) - 30 * DAY);
    const ch = ["log", "--cherry-mark", "--left-right", "--no-merges", "--format=%m%x1f%H%x1f%h%x1f%at%x1f%s", `--since=${since}`, `${g.tip.hash}...${r.tip}`];
    const cmd = cmdText(ch);
    const t1 = Date.now();
    const c = await run.git("trace-cherry", ch);
    ctx.cherryRuns.push({ range: `${r.label} / ${g.tip.short}`, ms: Date.now() - t1 });
    if (c.code !== 0) {
      for (const s of g.seeds) if (!cells[s.id][r.ref]) cells[s.id][r.ref] = { state: "error", method: "Cherry-pick check failed", commands: [cmd], error: c.stderr.trim() || `git exited with ${c.code}` };
      ctx.tick();
      return;
    }
    const lines = c.stdout.split(/\r?\n/).filter(Boolean).map((l) => l.split(US));
    for (const s of g.seeds) {
      if (cells[s.id][r.ref]) continue;
      const self = lines.find((f) => f[1] === s.hash);
      if (self?.[0] !== "=") continue;
      // Name the copy: same author time (cherry-picks keep it) and subject, then author time, then subject, then the first candidate.
      const cands = lines.filter((f) => f[0] === "=" && f[1] !== s.hash);
      const at = self[3];
      const pick = cands.find((f) => f[3] === at && f[4] === self[4]) ?? cands.find((f) => f[3] === at) ?? cands.find((f) => f[4] === self[4]) ?? cands[0];
      cells[s.id][r.ref] = {
        state: "equivalent",
        method: "Same patch under a different hash (git log --cherry-mark)",
        via: pick ? { hash: pick[1], short: pick[2], subject: pick[4] } : undefined,
        note: cands.length > 1 ? `${cands.length} commits on either side carry a matching patch; the closest match is shown.` : undefined,
        commands: [cmd],
      };
    }
    ctx.tick();
  });
}

/** One verdict row per ref (local and origin apart). Same-tip siblings share the resolved verdict; a differing sibling uses `side`. */
function buildRows(
  seeds: TraceSeed[],
  refs: TraceRef[],
  cells: Record<string, Record<string, TraceCell>>,
  raw: Record<string, RawPair>,
  side: Record<string, Record<string, TraceCell>>,
  onlyHits: boolean,
): TraceRow[] {
  const rows: TraceRow[] = [];
  for (const r of refs) {
    const e = raw[r.name];
    if (!e) continue;
    const resolved = (e.remote ?? e.local)!;
    for (const [rr, where] of [[e.remote, "origin"], [e.local, "local"]] as const) {
      if (!rr) continue;
      const rc: Record<string, TraceCell> = {};
      for (const s of seeds) {
        rc[s.id] = rr.ref === resolved.ref || rr.tip === resolved.tip ? (cells[s.id]?.[r.ref] ?? NONE) : (side[rr.ref]?.[s.id] ?? NOT_CHECKED_SIDE);
      }
      if (onlyHits && !seeds.some((s) => rc[s.id].state !== "none")) continue;
      rows.push({ ref: rr.ref, name: r.name, label: rr.label, where, tip: rr.tip, tipDate: rr.tipDate, cells: rc });
    }
  }
  return rows;
}

/** All-branches mode: run the equivalent-patch check on the shown branches plus the `limit` most recently updated others (automatic when enabled in the options, else on request). */
export async function checkCherryPicks(o: { tier: TierTrace; limit: number; skipOlder: boolean; onProgress?: (t: string) => void; isCancelled?: () => boolean }): Promise<TierTrace> {
  const t = o.tier;
  if (!t.allRefs || t.seeds.length === 0) return t;
  const cancelled = o.isCancelled ?? (() => false);
  const t0 = Date.now();
  const run = new Run(t.path);
  const shown = new Set(t.refs.map((r) => r.ref));
  const seedMin = Math.min(...t.seeds.map((s) => Math.floor(Date.parse(s.date) / 1000) || 0));
  const extra = t.allRefs
    .filter((r) => !shown.has(r.ref) && (!o.skipOlder || r.tipDate >= seedMin))
    .sort((a, b) => b.tipDate - a.tipDate)
    .slice(0, o.limit);
  const targets = [...t.refs, ...extra];
  const cells: Record<string, Record<string, TraceCell>> = {};
  for (const s of t.seeds) {
    cells[s.id] = { ...t.cells[s.id] };
    const sTime = Math.floor(Date.parse(s.date) / 1000) || 0;
    for (const r of targets) {
      const c = cells[s.id][r.ref];
      if (c === NONE) delete cells[s.id][r.ref];
      else if (!c && o.skipOlder && r.tipDate < sTime) cells[s.id][r.ref] = OLDER;
    }
  }
  let done = 0;
  let total = 0;
  const cherryRuns: TierTrace["cherryRuns"] = [];
  await cherryStep(run, t.seeds, targets, cells, {
    cancelled,
    cherryRuns,
    tick: () => o.onProgress?.(`${t.role}: ${++done}/${total} checks`),
    addTotal: (n) => (total += n),
  });
  for (const r of targets) for (const s of t.seeds) if (!cells[s.id][r.ref]) cells[s.id][r.ref] = NONE;
  const rows = buildRows(t.seeds, targets, cells, t.raw, t.side, true).sort(compareRows);
  const names = new Set(rows.map((r) => r.name));
  const refs = targets.filter((r) => names.has(r.name)).sort(compareForDisplay);
  const keep: Record<string, Record<string, TraceCell>> = {};
  for (const s of t.seeds) {
    keep[s.id] = {};
    for (const r of refs) keep[s.id][r.ref] = cells[s.id][r.ref];
  }
  return { ...t, refs, rows, cells: keep, cherryChecked: targets.length, ms: t.ms + (Date.now() - t0), gitCalls: t.gitCalls + run.calls, cherryRuns: [...t.cherryRuns, ...cherryRuns] };
}

/** Detail text of a "none" verdict: what was run and what was switched off in the options. */
function noneMethod(kind: QueryKind, opts: TraceOpts): string {
  const off = "not checked (disabled in options)";
  return `Not an ancestor; cherry-pick check ${opts.cherrySelected ? "found nothing" : off}${kind === "hash" ? "" : `; mention check ${opts.mention ? "found nothing" : off}`}`;
}

async function traceTier(o: TraceOptions, tier: TierKey, branches: string[], kind: QueryKind, value: string): Promise<TierTrace> {
  const t0 = Date.now();
  const path = o.profile.tiers[tier].path;
  const base: TierTrace = { tier, role: tierRole(tier), label: tierLabel(o.profile, tier), path, seeds: [], seedCommands: [], refs: [], rows: [], raw: {}, side: {}, cells: {}, fetchedAt: "unknown", ms: 0, gitCalls: 0, cherryRuns: [] };
  if (!path) return { ...base, error: "No folder set for this tier" };
  const cancelled = o.isCancelled ?? (() => false);
  const run = new Run(path);
  const finish = (t: TierTrace): TierTrace => ({ ...t, ms: Date.now() - t0, gitCalls: run.calls });
  const say = (t: string) => o.onProgress?.(`${tierRole(tier)}: ${t}`);
  try {
    base.fetchedAt = await readFetchedAt(path);

    // 1. Seeds.
    say("finding commits");
    let seeds: TraceSeed[] = [];
    const seedCmds = base.seedCommands;
    if (kind === "hash") {
      const a = ["rev-parse", "--verify", "--quiet", `${value}^{commit}`];
      seedCmds.push(cmdText(a));
      const v = await run.git("trace-verify", a);
      const full = v.stdout.trim();
      if (v.code !== 0 || !/^[0-9a-f]{40}$/.test(full)) return finish({ ...base, notInRepo: true });
      const s = ["log", "-1", "--format=%H%x1f%h%x1f%an%x1f%cI%x1f%B%x1e", full];
      seedCmds.push(cmdText(s));
      const rec = parseRecords((await run.git("trace-show", s)).stdout)[0] ?? [full, shortOf(full), "", "", ""];
      seeds = [toSeed(tier, rec)];
    } else {
      const a = ["log", "--all", "--no-merges", "-i", "--fixed-strings", `--grep=${value}`, "--format=%H%x1f%h%x1f%an%x1f%cI%x1f%B%x1e", `--since=${o.since || SINCE_ALL}`, "-n", "5000"];
      seedCmds.push(cmdText(a));
      const g = await run.git("trace-grep", a);
      if (g.code !== 0) return finish({ ...base, error: g.stderr.trim() || `git exited with ${g.code}` });
      const match = messageMatcher(kind, value);
      const recs = parseRecords(g.stdout);
      base.truncated = recs.length >= 5000;
      seeds = recs.filter((f) => match(f[4] ?? "")).map((f) => toSeed(tier, f));
    }
    if (seeds.length === 0) return finish(base);

    // 2. Target refs: one column per short branch name, resolved to one tip (origin if it exists, else local). No names picked = every branch of the repo.
    // Each name also yields one row per ref (local and origin) for the Branches view.
    say("listing branches");
    const listed = await listRefs(run);
    if (listed.error) return finish({ ...base, error: listed.error });
    const byName: Record<string, RawPair> = {};
    for (const r of listed.refs) {
      const e = (byName[r.name] ??= {});
      if (r.remote) {
        if (!e.remote || r.label.startsWith("origin/")) e.remote = r;
      } else e.local = r;
    }
    const opts = o.options;
    const allMode = branches.length === 0;
    const names = allMode ? Object.keys(byName) : branches.filter((n) => byName[n]);
    const raw: Record<string, RawPair> = {};
    for (const n of names) raw[n] = byName[n];
    const refs: TraceRef[] = names.map((name) => {
      const e = byName[name];
      const pick = (e.remote ?? e.local)!;
      return { ref: pick.ref, name, label: name, tip: pick.tip, tipDate: pick.tipDate, localDiffers: !!e.local && !!e.remote && e.local.tip !== e.remote.tip };
    });
    if (!allMode) refs.sort((a, b) => natural(a.name, b.name));
    // The ref of a name that is not the resolved one and points elsewhere (so it needs its own contained check).
    const siblings: RawRef[] = names.flatMap((n) => {
      const e = raw[n];
      const resolved = (e.remote ?? e.local)!;
      const other = e.remote ? e.local : undefined;
      return other && other.tip !== resolved.tip ? [other] : [];
    });
    const side: Record<string, Record<string, TraceCell>> = {};

    // 3. Seed x ref. Total work is known only in stages, so the counter grows: contained checks, then cherry runs, then mention greps.
    const cells: Record<string, Record<string, TraceCell>> = {};
    for (const s of seeds) cells[s.id] = {};
    const seedTime = (s: TraceSeed) => Math.floor(Date.parse(s.date) / 1000) || 0;
    // A branch whose tip is dated before the commit cannot contain it or a copy of it (switch off in the options).
    const older = (s: TraceSeed, tipDate: number) => opts.skipOlder && tipDate < seedTime(s);
    let done = 0;
    let total = allMode ? seeds.length : seeds.length * (refs.length + siblings.length);
    const tick = () => say(`${++done}/${total} checks`);
    const partial = () => finish({ ...base, seeds, refs, cells, raw, side });

    // 3a. Contained?
    if (allMode) {
      // One `for-each-ref --contains <sha>` per seed lists every branch (local and origin) that contains it.
      await pool(seeds, MAX_CONCURRENCY, async (s) => {
        if (cancelled()) return;
        const cm = ["for-each-ref", "--contains", s.hash, "--format=%(refname)|%(objectname)", "refs/heads", "refs/remotes"];
        const out = await run.git("trace-contains", cm);
        const cmd = cmdText(cm);
        if (out.code !== 0) {
          const err: TraceCell = { state: "error", method: "Contains check failed", commands: [cmd], error: out.stderr.trim() || `git exited with ${out.code}` };
          for (const r of refs) cells[s.id][r.ref] = err;
          for (const x of siblings) (side[x.ref] ??= {})[s.id] = err;
        } else {
          const has = new Set(out.stdout.split(/\r?\n/).map((l) => l.split("|")[0]));
          const verdict = (ref: string, tipDate: number): TraceCell =>
            has.has(ref) ? { state: "contained", method: "The branch contains the commit (git for-each-ref --contains)", commands: [cmd] } : older(s, tipDate) ? OLDER : NONE;
          for (const r of refs) cells[s.id][r.ref] = verdict(r.ref, r.tipDate);
          for (const x of siblings) (side[x.ref] ??= {})[s.id] = verdict(x.ref, x.tipDate);
        }
        tick();
      });
    } else {
      const checkOne = async (s: TraceSeed, tip: string, tipDate: number, set: (c: TraceCell) => void, suffix: string) => {
        if (cancelled()) return;
        if (older(s, tipDate)) {
          set(OLDER);
          tick();
          return;
        }
        const anc = ["merge-base", "--is-ancestor", s.hash, tip];
        const cmd = cmdText(anc);
        // Exit 0 = contained, 1 = not (normal); the gate returns the code, it never throws on a non-zero exit. Other codes are errors.
        const a = await run.git("trace-ancestor", anc);
        if (a.code === 0) set({ state: "contained", method: `Ancestor of the branch tip (merge-base --is-ancestor)${suffix}`, commands: [cmd] });
        else if (a.code !== 1) set({ state: "error", method: "Ancestor check failed", commands: [cmd], error: a.stderr.trim() || `git exited with ${a.code}` });
        else if (suffix) set({ state: "none", method: `Not an ancestor of this ref${suffix}`, commands: [cmd] });
        tick();
      };
      await pool(
        [
          ...seeds.flatMap((s) => refs.map((r) => ({ s, r }))).map(({ s, r }) => () => checkOne(s, r.tip, r.tipDate, (c) => void (cells[s.id][r.ref] = c), "")),
          ...seeds.flatMap((s) => siblings.map((x) => () => checkOne(s, x.tip, x.tipDate, (c) => void ((side[x.ref] ??= {})[s.id] = c), " (local branch; the cherry-pick and mention checks use the origin branch)"))),
        ],
        MAX_CONCURRENCY,
        (job) => job(),
      );
    }
    if (cancelled()) return partial();

    if (allMode) {
      // All-branches mode answers "which branches contain each commit": one refs call and one contains call per seed.
      // The cherry-pick check (shown branches plus the most recent others) runs here only when enabled in the options, else on request.
      for (const r of refs) for (const s of seeds) if (!cells[s.id][r.ref]) cells[s.id][r.ref] = NONE;
      const rows = buildRows(seeds, refs, cells, raw, side, true).sort(compareRows);
      const hit = new Set(rows.map((r) => r.name));
      const found = refs.filter((r) => hit.has(r.name)).sort(compareForDisplay);
      const keep: Record<string, Record<string, TraceCell>> = {};
      for (const s of seeds) {
        keep[s.id] = {};
        for (const r of found) keep[s.id][r.ref] = cells[s.id][r.ref];
      }
      const t: TierTrace = { ...base, seeds, refs: found, rows, cells: keep, allMode: true, searched: refs.length, allRefs: refs, raw, side };
      if (opts.cherryAll) return finish(await checkCherryPicks({ tier: finish(t), limit: opts.cherryAllLimit, skipOlder: opts.skipOlder, onProgress: o.onProgress, isCancelled: cancelled }));
      return finish(t);
    }

    // 3b. Equivalent? (selected-branches mode.)
    // Cherry-mark is batched: one `log --cherry-mark --left-right <seed tip>...<ref tip>` per (seed group, ref) instead of per seed.
    // `<tip>...<ref>` is the symmetric difference: left = commits of the seed line that the ref lacks, right = the ref's own commits. --cherry-mark
    // flags a commit `=` when its patch-id occurs on the other side, so a seed whose own line is marked `=` has a copy on the branch under another
    // hash. (Looking at the right side alone would be wrong: its `=` lines may match some other left commit.) Seeds that are ancestors of one
    // newer seed share that seed as the tip (left then holds all of them); otherwise a seed starts its own group. The range is bounded with
    // --since = oldest seed commit date minus 30 days: a copy is made after its original exists, so it is never older than that.
    const open = (r: TraceRef) => seeds.filter((s) => !cells[s.id][r.ref]);
    if (opts.cherrySelected) await cherryStep(run, seeds, refs, cells, { cancelled, cherryRuns: base.cherryRuns, tick, addTotal: (n) => (total += n) });
    if (cancelled()) return partial();

    // 3c. Mentioned? One grep per ref (a Jira/text query only); a merge commit that names the query counts.
    const match = kind === "hash" || !opts.mention ? null : messageMatcher(kind, value);
    const rest = refs.filter((r) => open(r).length > 0);
    total += match ? rest.length : 0;
    await pool(rest, MAX_CONCURRENCY, async (r) => {
      if (cancelled()) return;
      let hit: TraceCommit | undefined;
      const cmds: string[] = [];
      let err = "";
      if (match) {
        const gr = ["log", r.ref, "-i", "--fixed-strings", `--grep=${value}`, "--format=%H%x1f%h%x1f%B%x1e", "-n", "5000"];
        cmds.push(cmdText(gr));
        const g = await run.git("trace-grep-ref", gr);
        if (g.code === 0) {
          const f = parseRecords(g.stdout).find((x) => match(x[2] ?? ""));
          if (f) hit = { hash: f[0], short: f[1], subject: firstLine(f[2] ?? "") };
        } else err = g.stderr.trim() || `git exited with ${g.code}`;
        tick();
      }
      for (const s of open(r)) {
        const prev = cmds.slice();
        cells[s.id][r.ref] = hit
          ? { state: "mentioned", method: "A commit on the branch mentions the query (no patch match)", via: hit, commands: prev }
          : err
            ? { state: "error", method: "Mention check failed", commands: prev, error: err }
            : { state: "none", method: noneMethod(kind, opts), commands: prev };
      }
    });
    const rows = buildRows(seeds, refs, cells, raw, side, false);
    return finish({ ...base, seeds, refs, rows, cells, raw, side });
  } catch (e) {
    return finish({ ...base, error: isGitBlocked(e) ? e.message : e instanceof Error ? e.message : String(e) });
  }
}

/** Run a trace over the selected tiers (tiers in parallel, up to 4 git calls at once inside each). */
export async function runTrace(o: TraceOptions): Promise<TraceResult> {
  const { kind, value } = detectQuery(o.query);
  const tiers = TIER_KEYS.flatMap((k) => o.tiers.filter((t) => t.tier === k));
  const results = await Promise.all(tiers.map((t) => traceTier(o, t.tier, t.branches, kind, value)));
  return { query: value, kind, since: o.since, ranAt: new Date(), tiers: results };
}

const STALE_MS = 24 * 3600 * 1000;

/** Age of a fetch as text, and whether it is stale (>24h) or unknown. */
export function fetchAge(f: Date | "unknown", now = Date.now()): { text: string; stale: boolean } {
  if (f === "unknown") return { text: "unknown", stale: true };
  const ms = Math.max(0, now - f.getTime());
  const m = Math.floor(ms / 60000);
  const text = m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago`;
  return { text, stale: ms > STALE_MS };
}

/** Overall state of a tier for the tab dot: every cell contained/equivalent = ok, any miss = missing, any error = error. */
export function tierHealth(t: TierTrace): "ok" | "missing" | "error" | "empty" {
  if (t.error) return "error";
  if (t.seeds.length === 0 || t.refs.length === 0) return "empty";
  let bad = false;
  for (const s of t.seeds)
    for (const r of t.refs) {
      const st = t.cells[s.id]?.[r.ref]?.state;
      if (st === "error" || st === undefined) return "error";
      if (st === "none" || st === "mentioned") bad = true;
    }
  return bad ? "missing" : "ok";
}

/** Per-branch summary lines of one tier, e.g. "development: all 3 CORE commits contained". */
export function summarizeTier(t: TierTrace): string[] {
  if (t.error) return [`${t.role}: ${t.error}`];
  if (t.notInRepo) return [`${t.role}: commit not in this repo`];
  if (t.seeds.length === 0) return [`${t.role}: no commits found`];
  const out: string[] = [];
  if (t.allMode) {
    out.push(`Searched ${t.searched ?? 0} branches; found in ${t.refs.length}`);
    if (t.cherryChecked) out.push(`Cherry-pick check covered ${t.cherryChecked} branches`);
    // The matrix shows the matching branches; no per-branch lines in this mode.
    return out;
  }
  for (const ref of t.refs) {
    const states = t.seeds.map((s) => t.cells[s.id]?.[ref.ref]?.state ?? "error");
    const n = states.length;
    const count = (x: CellState) => states.filter((s) => s === x).length;
    const ok = count("contained") + count("equivalent");
    const missing = count("none") + count("mentioned");
    const where = ref.label;
    const what = `${n} ${t.role} commit${n === 1 ? "" : "s"}`;
    if (count("error") > 0) out.push(`${where}: ${count("error")} of ${what} could not be checked`);
    else if (count("contained") === n) out.push(`${where}: ${n === 1 ? "the" : "all"} ${what} contained`);
    else if (ok === n) out.push(`${where}: all ${what} present (${count("equivalent")} as cherry-pick)`);
    else out.push(`${where}: ${missing} of ${what} missing${count("mentioned") ? ` (${count("mentioned")} only mentioned)` : ""}`);
  }
  return out;
}

export const summarize = (r: TraceResult): string[] => r.tiers.flatMap(summarizeTier);

/** The result as Markdown (summary, then one matrix per tier). */
export function toMarkdown(r: TraceResult, excluded: ReadonlySet<string> = new Set()): string {
  const lines: string[] = [];
  const kind = r.kind === "jira" ? "Jira id" : r.kind === "hash" ? "commit" : "text";
  lines.push(`## Trace: ${r.query} (${kind})`, "");
  lines.push(`${r.since ? `Since ${r.since}. ` : ""}Run ${r.ranAt.toLocaleString()}.`, "");
  const sum = summarize(r);
  if (sum.length) lines.push(...sum.map((s) => `- ${s}`), "");
  for (const t of r.tiers) {
    lines.push(`### ${t.role}${t.label && t.label !== t.role ? ` (${t.label})` : ""}`, "");
    const age = fetchAge(t.fetchedAt);
    lines.push(`Last fetch: ${age.text}${age.stale ? " (remote branches may be out of date)" : ""}.`, "");
    if (t.error) {
      lines.push(`Error: ${t.error}`, "");
      continue;
    }
    if (t.notInRepo) {
      lines.push("The commit is not in this repo.", "");
      continue;
    }
    if (t.seeds.length === 0) {
      lines.push("No commits found.", "");
      continue;
    }
    const cell = (x: string) => x.replace(/\|/g, "\\|");
    const included = t.seeds.filter((x) => !excluded.has(x.id));
    lines.push("Commits:", ...t.seeds.map((x, i) => `${i + 1}. ${x.short} ${cell(x.subject)}${excluded.has(x.id) ? " (excluded)" : ""}`), "");
    const head = ["Branch", "Where", "Status", "Commits"];
    lines.push(`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`);
    for (const e of branchEntries(t)) {
      const st = rowStatus(included, e.primary);
      if (t.allMode && !included.some((x) => e.primary.cells[x.id].state !== "none")) continue;
      const status = included.length === 0 ? "-" : st.kind === "none" ? "None" : st.kind === "all" ? `All ${st.n}` : `${st.contained + st.equivalent} of ${st.n}`;
      const dots = included.map((x) => DOT_CHAR[dotKind(e.primary.cells[x.id])]).join(" ");
      const where = [e.local ? "L" : "", e.origin ? "O" : ""].filter(Boolean).join("+");
      lines.push(`| ${[cell(e.name), where, status, dots].join(" | ")} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** Tags of a repo, newest first; annotated tags resolve to the tagged commit, tags of non-commits are skipped. */
async function listTags(run: Run): Promise<{ refs: RawRef[]; error?: string }> {
  const out = await run.git("compare-tags", ["for-each-ref", "--sort=-creatordate", "--format=%(refname)|%(objectname)|%(objecttype)|%(*objectname)|%(*objecttype)|%(creatordate:unix)", "refs/tags"]);
  if (out.code !== 0) return { refs: [], error: out.stderr.trim() || `git exited with ${out.code}` };
  const refs: RawRef[] = [];
  for (const line of out.stdout.split(/\r?\n/)) {
    const [ref, obj, type, peeled, peeledType, date] = line.split("|").map((x) => x.trim());
    const tip = peeled || obj;
    if ((peeled ? peeledType : type) !== "commit") continue;
    if (!ref || !/^[0-9a-f]{40}$/.test(tip ?? "") || !/^refs\/tags\/[A-Za-z0-9._/@+-]+$/.test(ref)) continue;
    const name = ref.slice("refs/tags/".length);
    refs.push({ ref, name, label: `tags/${name}`, tip, tipDate: Number(date) || 0, remote: false, tag: true });
  }
  return { refs };
}

/** What Compare can pick: branches plus tags. A tag listing failure leaves the branches usable. */
async function listCompareRefs(run: Run): Promise<{ refs: RawRef[]; error?: string }> {
  const [b, t] = await Promise.all([listRefs(run), listTags(run)]);
  return { refs: [...b.refs, ...t.refs], error: b.error };
}

/** Every local and origin branch and every tag of a repo (the Compare pickers choose between them). */
export async function listTierRefs(path: string): Promise<RawRef[]> {
  return (await listCompareRefs(new Run(path))).refs;
}

export type CompareState = "missing" | "equivalent" | "mentioned";

export interface CompareCommit {
  hash: string;
  short: string;
  author: string;
  /** Committer date, epoch seconds. */
  date: number;
  subject: string;
  /** missing = not on the other branch; equivalent = same patch on the other branch under another hash; mentioned = its Jira id appears in a commit message on the other branch. */
  state: CompareState;
  jira?: string;
  /** The exclude prefix that matched the subject. */
  excluded?: string;
  /** Full hash of the counterpart on the other side (equivalent: same subject; mentioned: the commit naming the Jira id), when it is among the loaded commits. */
  match?: string;
}

/** One side of a compare: the commits loaded so far (newest first). */
export interface CompareSide {
  commits: CompareCommit[];
  /** Commits skipped before the first loaded one; the next page starts at offset + commits.length. */
  offset: number;
  hasMore: boolean;
}

export interface CompareResult {
  /** Ref labels as picked (for example "development" or "origin/development"). */
  a: string;
  b: string;
  /** Resolved tips (40-hex) of A and B at the first page; later pages use these, not the moved refs. */
  aTip: string;
  bTip: string;
  /** Commits only in A / only in B (merges not counted). */
  onlyA: number;
  onlyB: number;
  /** Commits in A not in B, and in B not in A. */
  sideA: CompareSide;
  sideB: CompareSide;
  error?: string;
  commands: string[];
  ms: number;
}

export interface CompareOptions {
  path: string;
  /** Ref labels (see RawRef.label). */
  a: string;
  b: string;
  limit: number;
  /** First commit of each side (0 = newest). */
  offset: number;
  excludePrefixes: string[];
  /** Days before the oldest listed commit that the cherry-pick and Jira checks look back. */
  lookbackDays: number;
  onProgress?: (text: string) => void;
  isCancelled?: () => boolean;
}

export interface CompareMoreOptions {
  path: string;
  result: CompareResult;
  side: "a" | "b";
  limit: number;
  excludePrefixes: string[];
  lookbackDays: number;
  onProgress?: (text: string) => void;
  isCancelled?: () => boolean;
}

const JIRA_IN_TEXT = /[A-Z][A-Z0-9]+-\d+/;
const COMPARE_FORMAT = "--format=%H%x1f%h%x1f%an%x1f%ct%x1f%B%x1e";
const GREP_CHUNK = 40;

function parseCompareCommits(stdout: string, excludePrefixes: string[]): CompareCommit[] {
  return parseRecords(stdout).map((f) => {
    const msg = f[4] ?? "";
    const subject = firstLine(msg);
    const jira = (JIRA_IN_TEXT.exec(subject) ?? JIRA_IN_TEXT.exec(msg))?.[0];
    return { hash: f[0], short: f[1] || shortOf(f[0]), author: f[2] ?? "", date: Number(f[3]) || 0, subject, state: "missing" as CompareState, jira, excluded: excludedBy(subject, excludePrefixes) };
  });
}

interface MarkCtx {
  run: Run;
  ra: Pick<RawRef, "tip">;
  rb: Pick<RawRef, "tip">;
  lookbackDays: number;
  out: CompareResult;
  commands: string[];
  isCancelled?: () => boolean;
  onProgress?: (text: string) => void;
}

/**
 * Marks both loaded sides: `=` commits of one cherry call over B...A become "equivalent" and are paired across the sides by identical subject;
 * then a Jira grep per side against the other branch's tip (only `fresh` commits and mentions still lacking a match). Returns an error text or undefined.
 */
async function markCompare(c: MarkCtx, fresh: Set<CompareCommit>): Promise<string | undefined> {
  const { run, out } = c;
  const stderrOf = (g: GitOut) => g.stderr.trim() || `git exited with ${g.code}`;
  const loaded = [...out.sideA.commits, ...out.sideB.commits];
  if (loaded.length === 0) return undefined;
  // --since = oldest loaded commit of either side minus the look-back (a copy never predates its original).
  const since = ymd(Math.min(...loaded.map((x) => x.date * 1000 || Date.now())) - Math.min(3650, Math.max(30, c.lookbackDays)) * DAY);
  const ch = ["log", "--cherry-mark", "--left-right", "--no-merges", "--format=%m%x1f%H%x1f%h%x1f%at%x1f%s", `--since=${since}`, `${c.rb.tip}...${c.ra.tip}`];
  c.commands.push(cmdText(ch));
  c.onProgress?.("Checking cherry-picks...");
  const ce = await run.git("trace-cherry", ch);
  if (ce.code !== 0) return stderrOf(ce);
  const bySubject = new Map<string, string[]>();
  for (const f of ce.stdout.split(/\r?\n/).filter(Boolean).map((x) => x.split(US))) {
    if (f[0] !== "=") continue;
    const subject = f[4] ?? "";
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), f[1]]);
  }
  const pair = (mine: CompareCommit[], other: CompareCommit[]) => {
    const otherHashes = new Set(other.map((x) => x.hash));
    for (const x of mine) {
      const hashes = bySubject.get(x.subject);
      if (!hashes || !hashes.includes(x.hash)) continue;
      x.state = "equivalent";
      x.match = hashes.find((h) => h !== x.hash && otherHashes.has(h));
    }
  };
  pair(out.sideA.commits, out.sideB.commits);
  pair(out.sideB.commits, out.sideA.commits);
  if (c.isCancelled?.()) return undefined;

  // Mentioned: a still-missing commit whose Jira id appears in a commit message on the other branch (merges included; whole-token match).
  const mention = async (mine: CompareCommit[], other: CompareCommit[], tip: string, label: string): Promise<string | undefined> => {
    const targets = mine.filter((x) => x.jira && ((x.state === "missing" && fresh.has(x)) || (x.state === "mentioned" && !x.match)));
    const ids = [...new Set(targets.map((x) => x.jira!))];
    const found = new Map<string, string>();
    for (let i = 0; i < ids.length; i += GREP_CHUNK) {
      if (c.isCancelled?.()) break;
      const chunk = ids.slice(i, i + GREP_CHUNK);
      const gr = ["log", tip, "-i", "-E", `--grep=${chunk.join("|")}`, `--since=${since}`, "--format=%H%x1f%h%x1f%B%x1e", "-n", "5000"];
      c.commands.push(cmdText(gr));
      c.onProgress?.(`Checking Jira mentions on ${label}...`);
      const g = await run.git("compare-grep", gr);
      if (g.code !== 0) return stderrOf(g);
      const recs = parseRecords(g.stdout);
      for (const id of chunk) {
        const m = messageMatcher("jira", id);
        const hit = recs.filter((f) => m(f[2] ?? ""));
        if (hit.length === 0) continue;
        found.set(id, hit.find((f) => other.some((x) => x.hash === f[0]))?.[0] ?? "");
      }
    }
    for (const x of targets) {
      if (!x.jira || !found.has(x.jira)) continue;
      if (x.state === "missing") x.state = "mentioned";
      const h = found.get(x.jira);
      if (h) x.match = h;
    }
    return undefined;
  };
  return (await mention(out.sideA.commits, out.sideB.commits, c.rb.tip, "B")) ?? (await mention(out.sideB.commits, out.sideA.commits, c.ra.tip, "A"));
}

const sideLog = (from: string, to: string, limit: number, skip: number) => ["log", "--no-merges", COMPARE_FORMAT, "-n", String(limit), "--skip", String(skip), `${from}..${to}`];

/** Both directions of a branch pair (A not in B, B not in A; flat lists, newest first), one page per side (`offset`). Never throws: failures land in `error`. */
export async function compareBranches(o: CompareOptions): Promise<CompareResult> {
  const t0 = Date.now();
  const commands: string[] = [];
  const emptySide = (): CompareSide => ({ commits: [], offset: o.offset, hasMore: false });
  const out: CompareResult = { a: o.a, b: o.b, aTip: "", bTip: "", onlyA: 0, onlyB: 0, sideA: emptySide(), sideB: emptySide(), commands, ms: 0 };
  const cancelled = () => o.isCancelled?.() ?? false;
  const fail = (e: string): CompareResult => ({ ...out, error: e, ms: Date.now() - t0 });
  const stderrOf = (g: GitOut) => g.stderr.trim() || `git exited with ${g.code}`;
  try {
    const run = new Run(o.path);
    o.onProgress?.("Reading branches...");
    const { refs, error } = await listCompareRefs(run);
    if (error) return fail(error);
    const ra = refs.find((r) => r.label === o.a);
    const rb = refs.find((r) => r.label === o.b);
    if (!ra || !rb) return fail(`Ref '${!ra ? o.a : o.b}' not found in this repo`);
    out.aTip = ra.tip;
    out.bTip = rb.tip;

    const cnt = ["rev-list", "--left-right", "--count", "--no-merges", `${rb.tip}...${ra.tip}`];
    commands.push(cmdText(cnt));
    o.onProgress?.("Counting commits...");
    const c = await run.git("compare-count", cnt);
    if (c.code !== 0) return fail(stderrOf(c));
    const [left, right] = c.stdout.trim().split(/\s+/).map(Number);
    out.onlyB = left || 0;
    out.onlyA = right || 0;
    if (cancelled()) return { ...out, ms: Date.now() - t0 };

    for (const [side, from, to, total] of [["sideA", rb, ra, out.onlyA], ["sideB", ra, rb, out.onlyB]] as const) {
      const lg = sideLog(from.tip, to.tip, o.limit, o.offset);
      commands.push(cmdText(lg));
      o.onProgress?.("Listing commits...");
      const l = await run.git("compare-log", lg);
      if (l.code !== 0) return fail(stderrOf(l));
      const commits = parseCompareCommits(l.stdout, o.excludePrefixes);
      out[side] = { commits, offset: o.offset, hasMore: o.offset + commits.length < total };
      if (cancelled()) return { ...out, ms: Date.now() - t0 };
    }
    const err = await markCompare({ run, ra, rb, lookbackDays: o.lookbackDays, out, commands, isCancelled: o.isCancelled, onProgress: o.onProgress }, new Set([...out.sideA.commits, ...out.sideB.commits]));
    if (err) return fail(err);
    return { ...out, ms: Date.now() - t0 };
  } catch (e) {
    return fail(isGitBlocked(e) ? e.message : e instanceof Error ? e.message : String(e));
  }
}

/** The next page of one side appended to a copy of `result`; marks of that side are computed and the other side's matches updated. Never throws: failures land in `error` (the page is then not appended). */
export async function loadMoreCompare(o: CompareMoreOptions): Promise<CompareResult> {
  const t0 = Date.now();
  const commands: string[] = [];
  const prev = o.result;
  const done = (r: CompareResult): CompareResult => ({ ...r, commands: [...prev.commands, ...commands], ms: prev.ms + Date.now() - t0 });
  const fail = (e: string): CompareResult => ({ ...prev, error: e, commands: [...prev.commands, ...commands], ms: prev.ms + Date.now() - t0 });
  try {
    const run = new Run(o.path);
    const ra = { tip: prev.aTip };
    const rb = { tip: prev.bTip };
    const key = o.side === "a" ? "sideA" : "sideB";
    const cur = prev[key];
    const total = o.side === "a" ? prev.onlyA : prev.onlyB;
    const [from, to] = o.side === "a" ? [rb, ra] : [ra, rb];
    const skip = cur.offset + cur.commits.length;
    const lg = sideLog(from.tip, to.tip, o.limit, skip);
    commands.push(cmdText(lg));
    o.onProgress?.("Listing commits...");
    const l = await run.git("compare-log", lg);
    if (l.code !== 0) return fail(l.stderr.trim() || `git exited with ${l.code}`);
    const added = parseCompareCommits(l.stdout, o.excludePrefixes);
    const out: CompareResult = {
      ...prev,
      error: undefined,
      sideA: { ...prev.sideA, commits: prev.sideA.commits.map((x) => ({ ...x })) },
      sideB: { ...prev.sideB, commits: prev.sideB.commits.map((x) => ({ ...x })) },
    };
    out[key] = { offset: cur.offset, commits: [...out[key].commits, ...added], hasMore: skip + added.length < total };
    if (o.isCancelled?.()) return done(out);
    const err = await markCompare({ run, ra, rb, lookbackDays: o.lookbackDays, out, commands, isCancelled: o.isCancelled, onProgress: o.onProgress }, new Set(added));
    if (err) return fail(err);
    return done(out);
  } catch (e) {
    return fail(isGitBlocked(e) ? e.message : e instanceof Error ? e.message : String(e));
  }
}

/** The compare result as Markdown: "Only in A" and "Only in B" (excluded commits left out unless `showExcluded`). */
export function compareToMarkdown(r: CompareResult, showExcluded = false): string {
  const cell = (x: string) => x.replace(/\|/g, "\\|");
  const lines = [`## Compare: ${r.a} vs ${r.b}`, ""];
  if (r.error) return [...lines, `Error: ${r.error}`, ""].join("\n");
  for (const [title, name, other, total, side] of [["Only in A", r.a, r.b, r.onlyA, r.sideA], ["Only in B", r.b, r.a, r.onlyB, r.sideB]] as const) {
    const list = side.commits.filter((x) => showExcluded || !x.excluded);
    lines.push(`### ${title}`, "", `${name} has ${total} commit${total === 1 ? "" : "s"} not in ${other}. Showing ${list.length} of ${side.commits.length} loaded.`, "");
    if (list.length === 0) continue;
    lines.push("| Hash | Date | Author | Status | Jira | Subject |", "| --- | --- | --- | --- | --- | --- |");
    for (const x of list) {
      const date = x.date ? new Date(x.date * 1000).toISOString().slice(0, 10) : "";
      lines.push(`| ${[x.short, date, cell(x.author), x.state + (x.excluded ? " (excluded)" : ""), x.jira ?? "", cell(x.subject)].join(" | ")} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
