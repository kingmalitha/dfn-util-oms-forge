/**
 * Trace: is change X (Jira id, commit hash or text) contained in branch Y, in each tier repo?
 * Pure TypeScript, no React. All git goes through the gate (`runGitAction`); read-only, never fetches.
 *
 * Per seed (a commit found for the query) and per target branch ref:
 *  1. CONTAINED   `merge-base --is-ancestor <sha> <ref>` (exit 0; exit 1 is the normal "no", not an error).
 *  2. EQUIVALENT  a cherry-picked copy (same patch, different hash) via `log --cherry-mark`.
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

/** Glob (`*` only) against a short branch name, whole-name match, case-sensitive. */
export function branchMatches(patterns: string[], short: string): boolean {
  return patterns.some((p) => {
    const t = p.trim();
    return t !== "" && new RegExp(`^${t.split("*").map(esc).join(".*")}$`).test(short);
  });
}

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
  /** Author time, epoch seconds (cherry-picks keep it). */
  authorTime?: number;
}

export interface TraceRef {
  /** Full ref name (the stable key), e.g. refs/heads/development. */
  ref: string;
  /** Short branch name without the remote, e.g. development. */
  name: string;
  /** Column label: `name` for local, `origin/name` for remote. */
  label: string;
  remote: boolean;
  /** A local branch with no remote counterpart (not published, or the remote refs are stale). */
  localOnly: boolean;
}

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
  refs: TraceRef[];
  /** cells[seed.id][ref.ref] */
  cells: Record<string, Record<string, TraceCell>>;
  /** Time of the last fetch (FETCH_HEAD mtime): a Date, or "unknown" when it cannot be read. */
  fetchedAt: Date | "unknown";
  /** Seeds were cut at the 5000 commit limit. */
  truncated?: boolean;
}

export interface TraceResult {
  query: string;
  kind: QueryKind;
  patterns: string[];
  since: string;
  ranAt: Date;
  tiers: TierTrace[];
}

export interface TraceOptions {
  profile: Profile;
  tiers: TierKey[];
  query: string;
  patterns: string[];
  /** yyyy-mm-dd or empty. */
  since: string;
  onProgress?: (text: string) => void;
  isCancelled?: () => boolean;
}

const US = "\x1f";
const RS = "\x1e";
const SINCE_ALL = "1980-01-01";
const MAX_CONCURRENCY = 4;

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

class Run {
  private cache = new Map<string, Promise<GitOut>>();
  constructor(
    readonly cwd: string,
    readonly cancelled: () => boolean,
  ) {}

  /** One git call; identical calls in the same run share the result. Records the command text when asked. */
  git(id: string, args: string[]): Promise<GitOut> {
    const key = `${id}\u0000${args.join("\u0000")}`;
    let p = this.cache.get(key);
    if (!p) {
      p = runGitAction(id, this.cwd, args);
      this.cache.set(key, p);
    }
    return p;
  }
}

const cmdText = (args: string[]) => `git ${args.join(" ")}`;

async function fetchedAt(path: string): Promise<Date | "unknown"> {
  try {
    const s = await stat(`${path.replace(/[\\/]+$/, "")}/.git/FETCH_HEAD`);
    return s.mtime ?? "unknown";
  } catch {
    // No FETCH_HEAD (never fetched), a worktree .git file, or no read access.
    return "unknown";
  }
}

function toSeed(tier: TierKey, f: string[]): TraceSeed {
  return { id: `${tier}:${f[0]}`, tier, hash: f[0], short: f[1] || shortOf(f[0]), author: f[2] ?? "", date: f[3] ?? "", subject: firstLine(f[4] ?? "") };
}

async function traceTier(o: TraceOptions, tier: TierKey, kind: QueryKind, value: string): Promise<TierTrace> {
  const path = o.profile.tiers[tier].path;
  const base: TierTrace = { tier, role: tierRole(tier), label: tierLabel(o.profile, tier), path, seeds: [], seedCommands: [], refs: [], cells: {}, fetchedAt: "unknown" };
  if (!path) return { ...base, error: "No folder set for this tier" };
  const cancelled = o.isCancelled ?? (() => false);
  const run = new Run(path, cancelled);
  const say = (t: string) => o.onProgress?.(`${tierRole(tier)}: ${t}`);
  try {
    base.fetchedAt = await fetchedAt(path);

    // 1. Seeds.
    say("finding commits");
    let seeds: TraceSeed[] = [];
    const seedCmds = base.seedCommands;
    if (kind === "hash") {
      const a = ["rev-parse", "--verify", "--quiet", `${value}^{commit}`];
      seedCmds.push(cmdText(a));
      const v = await run.git("trace-verify", a);
      const full = v.stdout.trim();
      if (v.code !== 0 || !/^[0-9a-f]{40}$/.test(full)) return { ...base, notInRepo: true };
      const s = ["log", "-1", "--format=%H%x1f%h%x1f%an%x1f%cI%x1f%B%x1e", full];
      seedCmds.push(cmdText(s));
      const r = (await run.git("trace-show", s)).stdout;
      const rec = parseRecords(r)[0] ?? [full, shortOf(full), "", "", ""];
      seeds = [toSeed(tier, rec)];
    } else {
      const a = ["log", "--all", "--no-merges", "-i", "--fixed-strings", `--grep=${value}`, "--format=%H%x1f%h%x1f%an%x1f%cI%x1f%B%x1e", `--since=${o.since || SINCE_ALL}`, "-n", "5000"];
      seedCmds.push(cmdText(a));
      const g = await run.git("trace-grep", a);
      if (g.code !== 0) return { ...base, error: g.stderr.trim() || `git exited with ${g.code}` };
      const match = messageMatcher(kind, value);
      const recs = parseRecords(g.stdout);
      base.truncated = recs.length >= 5000;
      seeds = recs.filter((f) => match(f[4] ?? "")).map((f) => toSeed(tier, f));
    }
    if (seeds.length === 0) return base;

    // 2. Target refs.
    say("listing branches");
    const refsOut = await run.git("trace-refs", ["for-each-ref", "--format=%(refname)|%(objectname)", "refs/heads", "refs/remotes"]);
    if (refsOut.code !== 0) return { ...base, error: refsOut.stderr.trim() || `git exited with ${refsOut.code}` };
    const all: TraceRef[] = [];
    for (const line of refsOut.stdout.split(/\r?\n/)) {
      const ref = line.split("|")[0].trim();
      if (!ref) continue;
      if (ref.startsWith("refs/heads/")) {
        all.push({ ref, name: ref.slice("refs/heads/".length), label: ref.slice("refs/heads/".length), remote: false, localOnly: false });
      } else if (ref.startsWith("refs/remotes/")) {
        const rest = ref.slice("refs/remotes/".length);
        const slash = rest.indexOf("/");
        if (slash < 0) continue;
        const name = rest.slice(slash + 1);
        if (name === "HEAD") continue;
        all.push({ ref, name, label: rest, remote: true, localOnly: false });
      }
    }
    const refs = all.filter((r) => branchMatches(o.patterns, r.name) && /^refs\/(heads|remotes)\/[A-Za-z0-9._/@+-]+$/.test(r.ref));
    const remoteNames = new Set(all.filter((r) => r.remote).map((r) => r.name));
    for (const r of refs) if (!r.remote) r.localOnly = !remoteNames.has(r.name);
    refs.sort((a, b) => a.name.localeCompare(b.name) || Number(a.remote) - Number(b.remote));

    // 3. Seed x ref.
    const match = kind === "hash" ? null : messageMatcher(kind, value);
    const cells: Record<string, Record<string, TraceCell>> = {};
    for (const s of seeds) cells[s.id] = {};
    const pairs = seeds.flatMap((s) => refs.map((r) => ({ s, r })));
    let done = 0;
    await pool(pairs, MAX_CONCURRENCY, async ({ s, r }) => {
      if (cancelled()) return;
      cells[s.id][r.ref] = await classify(run, s, r, kind, value, match);
      say(`checking ${++done}/${pairs.length}`);
    });
    return { ...base, seeds, refs, cells };
  } catch (e) {
    if (isGitBlocked(e)) return { ...base, error: e.message };
    return { ...base, error: e instanceof Error ? e.message : String(e) };
  }
}

async function classify(run: Run, s: TraceSeed, r: TraceRef, kind: QueryKind, value: string, match: ((m: string) => boolean) | null): Promise<TraceCell> {
  const commands: string[] = [];
  try {
    // Contained: exit 0 yes, exit 1 no, anything else is a real error (the gate returns the code, it never throws on a non-zero exit).
    const anc = ["merge-base", "--is-ancestor", s.hash, r.ref];
    commands.push(cmdText(anc));
    const a = await run.git("trace-ancestor", anc);
    if (a.code === 0) return { state: "contained", method: "Ancestor of the branch tip (merge-base --is-ancestor)", commands };
    if (a.code !== 1) return { state: "error", method: "Ancestor check failed", commands, error: a.stderr.trim() || `git exited with ${a.code}` };

    // Equivalent: a cherry-picked copy. `<sha>...<ref>` is the symmetric difference; --left-right keeps both sides (sha is on the left,
    // the branch's own commits on the right) and --cherry-mark flags a commit with `=` when its patch-id also occurs on the other side.
    // So the line of <sha> itself marked `=` means "this patch exists on the branch under another hash". It is not enough to look at the
    // right side alone: right-side `=` lines may match some other commit on the left (an ancestor of sha). The copy is named by author time
    // (cherry-picks keep it), then by subject; otherwise all `=` candidates are listed.
    const ch = ["log", "--cherry-mark", "--left-right", "--no-merges", "--format=%m%x1f%H%x1f%h%x1f%at%x1f%s", `${s.hash}...${r.ref}`];
    commands.push(cmdText(ch));
    const c = await run.git("trace-cherry", ch);
    if (c.code === 0) {
      const lines = c.stdout.split(/\r?\n/).filter(Boolean).map((l) => l.split(US));
      const self = lines.find((f) => f[1] === s.hash);
      if (self) {
        s.authorTime ??= Number(self[3]) || undefined;
        if (self[0] === "=") {
          const cands = lines.filter((f) => f[0] === "=" && f[1] !== s.hash);
          const pick = cands.find((f) => s.authorTime && Number(f[3]) === s.authorTime && f[4] === self[4]) ?? cands.find((f) => s.authorTime && Number(f[3]) === s.authorTime) ?? cands.find((f) => f[4] === self[4]) ?? cands[0];
          return {
            state: "equivalent",
            method: "Same patch under a different hash (git log --cherry-mark)",
            via: pick ? { hash: pick[1], short: pick[2], subject: pick[4] } : undefined,
            note: cands.length > 1 ? `${cands.length} candidate commits carry an equivalent patch; the closest match is shown.` : undefined,
            commands,
          };
        }
      }
    } else {
      return { state: "error", method: "Cherry-pick check failed", commands, error: c.stderr.trim() || `git exited with ${c.code}` };
    }

    // Mentioned: Jira/text only. The branch has a commit (a merge commit counts) whose message names the query.
    if (kind !== "hash" && match) {
      const gr = ["log", r.ref, "-i", "--fixed-strings", `--grep=${value}`, "--format=%H%x1f%h%x1f%B%x1e", "-n", "5000"];
      commands.push(cmdText(gr));
      const g = await run.git("trace-grep-ref", gr);
      if (g.code === 0) {
        const hit = parseRecords(g.stdout).find((f) => match(f[2] ?? ""));
        if (hit) {
          return { state: "mentioned", method: "A commit on the branch mentions the query (no patch match)", via: { hash: hit[0], short: hit[1], subject: firstLine(hit[2] ?? "") }, commands };
        }
      }
    }
    return { state: "none", method: "Not an ancestor, no equivalent patch" + (kind !== "hash" ? ", no mention" : ""), commands };
  } catch (e) {
    return { state: "error", method: "Check failed", commands, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Run a trace over the selected tiers (tiers in parallel, up to 4 git calls at once inside each). */
export async function runTrace(o: TraceOptions): Promise<TraceResult> {
  const { kind, value } = detectQuery(o.query);
  const tiers = TIER_KEYS.filter((k) => o.tiers.includes(k));
  const results = await Promise.all(tiers.map((t) => traceTier(o, t, kind, value)));
  return { query: value, kind, patterns: o.patterns, since: o.since, ranAt: new Date(), tiers: results };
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

/** Per-branch summary lines, e.g. "development: all 3 CORE commits contained". */
export function summarize(r: TraceResult): string[] {
  const out: string[] = [];
  for (const t of r.tiers) {
    if (t.error) {
      out.push(`${t.role}: ${t.error}`);
      continue;
    }
    if (t.notInRepo) {
      out.push(`${t.role}: commit not in this repo`);
      continue;
    }
    if (t.seeds.length === 0) {
      out.push(`${t.role}: no commits found`);
      continue;
    }
    for (const ref of t.refs) {
      const states = t.seeds.map((s) => t.cells[s.id]?.[ref.ref]?.state ?? "error");
      const n = states.length;
      const count = (x: CellState) => states.filter((s) => s === x).length;
      const ok = count("contained") + count("equivalent");
      const missing = count("none") + count("mentioned");
      const where = `${ref.label}${ref.localOnly ? " (local only)" : ""}`;
      const what = `${n} ${t.role} commit${n === 1 ? "" : "s"}`;
      if (count("error") > 0) out.push(`${where}: ${count("error")} of ${what} could not be checked`);
      else if (count("contained") === n) out.push(`${where}: ${n === 1 ? "the" : "all"} ${what} contained`);
      else if (ok === n) out.push(`${where}: all ${what} present (${count("equivalent")} as cherry-pick)`);
      else out.push(`${where}: ${missing} of ${what} missing${count("mentioned") ? ` (${count("mentioned")} only mentioned)` : ""}`);
    }
  }
  return out;
}

const CELL_TEXT: Record<CellState, string> = { contained: "contained", equivalent: "equivalent", mentioned: "mentioned", none: "not found", error: "error" };

/** The result as Markdown (summary, then one matrix per tier). */
export function toMarkdown(r: TraceResult): string {
  const lines: string[] = [];
  const kind = r.kind === "jira" ? "Jira id" : r.kind === "hash" ? "commit" : "text";
  lines.push(`## Trace: ${r.query} (${kind})`, "");
  lines.push(`Branches: ${r.patterns.join(", ") || "(none)"}${r.since ? `; since ${r.since}` : ""}. Run ${r.ranAt.toLocaleString()}.`, "");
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
    const head = ["Commit", "Subject", ...t.refs.map((x) => x.label + (x.localOnly ? " (local only)" : ""))];
    lines.push(`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`);
    const cell = (s: string) => s.replace(/\|/g, "\\|");
    for (const s of t.seeds) {
      const cs = t.refs.map((x) => {
        const c = t.cells[s.id]?.[x.ref];
        if (!c) return "-";
        return c.state === "equivalent" && c.via ? `equivalent (as ${c.via.short})` : c.state === "mentioned" && c.via ? `mentioned (${c.via.short})` : CELL_TEXT[c.state];
      });
      lines.push(`| ${[s.short, cell(s.subject), ...cs].join(" | ")} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
