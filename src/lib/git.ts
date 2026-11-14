/** Read-only git status per tier. Never fetches: ahead/behind uses the locally cached remote refs. */
import { isGitBlocked, runGitAction, type GitOut } from "./gitCommands";
import { parseCommitLines, type Commit } from "./releaseNote";

export interface GitInfo {
  /** False when git could not read the folder (not a repo, folder missing, git not installed). */
  ok: boolean;
  error?: string;
  /** Current branch; empty when HEAD is detached. */
  branch: string;
  /** Modified/added/deleted/renamed files (porcelain lines except untracked). */
  tracked: number;
  untracked: number;
  /** Commits ahead/behind origin/<base>; undefined when there is no base or its ref is not cached. */
  ahead?: number;
  behind?: number;
  /** Base ref used, e.g. origin/development_sfc. */
  baseRef?: string;
  /** Why ahead/behind is unavailable. */
  baseNote?: string;
  hash?: string;
  /** Full hash of HEAD (the boundary the next release note starts from). */
  fullHash?: string;
  /** Commit date of HEAD, epoch ms. */
  commitTime?: number;
}

type Out = GitOut;

/** Every git call goes through the gate in gitCommands.ts (it throws when the action is blocked in Settings). */
async function git(id: string, args: string[], cwd: string): Promise<Out> {
  return runGitAction(id, cwd, args);
}

/** Like git(), but a blocked action comes back as a failed result (code null, the reason in stderr) instead of throwing. */
async function gitSoft(id: string, args: string[], cwd: string): Promise<Out> {
  try {
    return await git(id, args, cwd);
  } catch (e) {
    if (isGitBlocked(e)) return { code: null, stdout: "", stderr: e.message };
    throw e;
  }
}

/** Safe branch names only (the capability validator is equally strict). */
const SAFE_BRANCH = /^[A-Za-z0-9._/-]+$/;

/** Read branch, dirty counts, ahead/behind and HEAD info for one tier folder. */
export async function readGitInfo(path: string, baseBranch: string): Promise<GitInfo> {
  const empty: GitInfo = { ok: false, branch: "", tracked: 0, untracked: 0 };
  if (!path) return { ...empty, error: "No folder set" };
  try {
    const base = baseBranch.trim();
    const baseRef = base ? `origin/${base}` : "";
    const canCompare = baseRef !== "" && SAFE_BRANCH.test(baseRef) && !base.startsWith("-");
    const [branch, status, log, range] = await Promise.all([
      gitSoft("branch-current", ["branch", "--show-current"], path),
      gitSoft("status", ["status", "--porcelain"], path),
      gitSoft("log-head", ["log", "-1", "--format=%h|%cI|%H"], path),
      canCompare ? gitSoft("rev-list-base", ["rev-list", "--left-right", "--count", `HEAD...${baseRef}`], path) : Promise.resolve(undefined),
    ]);
    if (branch.code !== 0) return { ...empty, error: (branch.stderr || branch.stdout).trim() || `git exited with ${branch.code}` };
    const info: GitInfo = { ok: true, branch: branch.stdout.trim(), tracked: 0, untracked: 0 };
    if (status.code === 0) {
      for (const l of status.stdout.split(/\r?\n/)) {
        if (!l) continue;
        if (l.startsWith("??")) info.untracked++;
        else info.tracked++;
      }
    } else if (status.code === null) {
      // Blocked in Settings: the dirty state is unknown, say so instead of showing a clean tree.
      return { ...empty, error: status.stderr };
    }
    if (log.code === 0) {
      const [hash, iso, full] = log.stdout.trim().split("|");
      info.hash = hash;
      info.fullHash = full;
      const t = Date.parse(iso ?? "");
      if (!Number.isNaN(t)) info.commitTime = t;
    }
    if (!baseRef) {
      info.baseNote = "No base branch set";
    } else if (range && range.code === 0) {
      const [a, b] = range.stdout.trim().split(/\s+/).map(Number);
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        info.ahead = a;
        info.behind = b;
        info.baseRef = baseRef;
      }
    } else if (range && range.code === null) {
      info.baseNote = range.stderr;
    } else {
      info.baseNote = `${baseRef} not found locally (no fetch is done)`;
    }
    return info;
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The branch's upstream and how far it is ahead/behind it, from the cached remote refs (never fetches). */
export interface UpstreamState {
  /** E.g. origin/development_sfc; undefined when the branch has no upstream. */
  upstream?: string;
  ahead?: number;
  behind?: number;
  /** Why the state is unknown (no upstream configured, ref gone, git failed). */
  note?: string;
}

export async function readUpstream(path: string): Promise<UpstreamState> {
  try {
    const up = await gitSoft("rev-parse-upstream", ["rev-parse", "--abbrev-ref", "@{u}"], path);
    if (up.code === null) return { note: up.stderr };
    if (up.code !== 0) return { note: "No upstream branch is configured" };
    const upstream = up.stdout.trim();
    const counts = await gitSoft("rev-list-upstream", ["rev-list", "--left-right", "--count", "HEAD...@{u}"], path);
    if (counts.code === null) return { upstream, note: counts.stderr };
    if (counts.code !== 0) return { upstream, note: `${upstream} is not available locally (no fetch is done)` };
    const [a, b] = counts.stdout.trim().split(/\s+/).map(Number);
    if (Number.isNaN(a) || Number.isNaN(b)) return { upstream, note: "Could not read ahead/behind" };
    return { upstream, ahead: a, behind: b };
  } catch (e) {
    return { note: e instanceof Error ? e.message : String(e) };
  }
}

/** Local branch names (`git branch --list`), current branch first-class like any other. */
export async function listLocalBranches(path: string): Promise<string[]> {
  const out = await git("branch-list", ["branch", "--list"], path);
  if (out.code !== 0) throw new Error((out.stderr || out.stdout).trim() || `git exited with ${out.code}`);
  return out.stdout
    .split(/\r?\n/)
    .map((l) => l.replace(/^[*+]?\s+/, "").trim())
    .filter((l) => l && !l.startsWith("("));
}

/** Tracked changes (porcelain lines except untracked `??`), as the raw porcelain lines. Throws when status is blocked or fails. */
export async function trackedChanges(path: string): Promise<string[]> {
  const out = await git("status", ["status", "--porcelain"], path);
  if (out.code !== 0) throw new Error((out.stderr || out.stdout).trim() || `git exited with ${out.code}`);
  return out.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith("??"));
}

/** Full hash of HEAD, or undefined when it cannot be read (not a repo, blocked, git failed). Never throws. */
export async function readHead(path: string): Promise<string | undefined> {
  try {
    const out = await gitSoft("log-head", ["log", "-1", "--format=%h|%cI|%H"], path);
    if (out.code !== 0) return undefined;
    return out.stdout.trim().split("|")[2] || undefined;
  } catch {
    return undefined;
  }
}

/** Files changed between `sha` and HEAD (`git diff --name-only`), repo-relative with forward slashes. Throws when blocked or the commit is unknown. */
export async function diffNames(path: string, sha: string): Promise<string[]> {
  if (!HEX.test(sha)) throw new Error("Invalid commit");
  const out = await git("diff-names", ["diff", "--name-only", sha, "HEAD"], path);
  if (out.code !== 0) throw new Error((out.stderr || out.stdout).trim() || `git exited with ${out.code}`);
  return out.stdout.split(/\r?\n/).filter(Boolean);
}

/** `git checkout <branch>` of an existing local branch. Never creates a branch. Throws on an unsafe name. */
export async function checkoutBranch(path: string, branch: string): Promise<Out> {
  if (!SAFE_BRANCH.test(branch) || branch.startsWith("-")) throw new Error(`Unsafe branch name '${branch}'`);
  return git("checkout", ["checkout", branch], path);
}

const HEX = /^[0-9a-f]{7,40}$/;

/** Commits in `from..to` (no merges), newest first. `to` is a hash or HEAD. */
export async function logRange(path: string, from: string, to: string): Promise<Commit[]> {
  if (!HEX.test(from) || !(HEX.test(to) || to === "HEAD")) throw new Error("Invalid commit range");
  const out = await git("log-range",["log", "--no-merges", "--format=%H%x1f%cI%x1f%s", `${from}..${to}`], path);
  if (out.code !== 0) throw new Error((out.stderr || out.stdout).trim() || `git exited with ${out.code}`);
  return parseCommitLines(out.stdout);
}

/** The last 50 commits of HEAD (for the start-commit picker). */
export async function logRecent(path: string): Promise<Commit[]> {
  const out = await git("log-recent",["log", "-50", "--format=%H%x1f%cI%x1f%s"], path);
  if (out.code !== 0) throw new Error((out.stderr || out.stdout).trim() || `git exited with ${out.code}`);
  return parseCommitLines(out.stdout);
}

/** The newest commit whose subject starts with REL (the first-release boundary), or null. */
export async function lastRelCommit(path: string): Promise<Commit | null> {
  const out = await git("log-rel",["log", "--grep=^REL", "--format=%H%x1f%cI%x1f%s", "-n", "20"], path);
  if (out.code !== 0) return null;
  return parseCommitLines(out.stdout).find((c) => /^REL\b/.test(c.subject.trim())) ?? null;
}
