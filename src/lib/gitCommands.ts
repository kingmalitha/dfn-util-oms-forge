/**
 * The one registry of every git command the app can run, and the gate they all go through.
 * `runGitAction` is the only place that spawns git; an action blocked in Settings > Git (or not available) throws.
 */
import { Command } from "@tauri-apps/plugin-shell";
import { audit } from "./audit";
import { decodeBytes, toBytes } from "./decode";

export type GitKind = "read" | "write";

export interface GitAction {
  id: string;
  label: string;
  /** Shown as `git <args>`; <placeholders> stand for runtime values. */
  args: string;
  kind: GitKind;
  description: string;
  usedBy: string;
  /** Name of the scoped shell entry in the Tauri capability; absent when there is none yet. */
  command?: string;
  /** Planned but not runnable yet (no capability entry). */
  planned?: boolean;
}

export const GIT_ACTIONS: GitAction[] = [
  { id: "branch-current", label: "Current branch", args: "branch --show-current", kind: "read", description: "Name of the checked-out branch.", usedBy: "Tier cards, Release checks", command: "git-branch" },
  { id: "status", label: "Working tree status", args: "status --porcelain", kind: "read", description: "Counts tracked changes and untracked files.", usedBy: "Tier cards, Release checks", command: "git-status" },
  { id: "log-head", label: "HEAD commit", args: "log -1 --format=%h|%cI|%H", kind: "read", description: "Hash and date of HEAD.", usedBy: "Tier cards, Release checks", command: "git-log-1" },
  { id: "rev-list-base", label: "Ahead/behind base", args: "rev-list --left-right --count HEAD...origin/<base>", kind: "read", description: "Compares HEAD with the cached base branch (no fetch).", usedBy: "Tier cards", command: "git-rev-list" },
  { id: "rev-parse-upstream", label: "Upstream branch", args: "rev-parse --abbrev-ref @{u}", kind: "read", description: "The upstream of the current branch.", usedBy: "Release checks", command: "git-rev-parse-upstream" },
  { id: "rev-list-upstream", label: "Ahead/behind upstream", args: "rev-list --left-right --count HEAD...@{u}", kind: "read", description: "Compares HEAD with the cached upstream (no fetch).", usedBy: "Release checks", command: "git-rev-list-up" },
  { id: "branch-list", label: "List local branches", args: "branch --list", kind: "read", description: "Local branches offered for a hotfix release.", usedBy: "Create release", command: "git-branch" },
  { id: "log-range", label: "Commits in range", args: "log --no-merges --format=... <from>..<to>", kind: "read", description: "Commits that feed the release note.", usedBy: "Release note", command: "git-log-range" },
  { id: "log-recent", label: "Recent commits", args: "log -50 --format=...", kind: "read", description: "The start-commit picker of the release note.", usedBy: "Release note", command: "git-log-recent" },
  { id: "log-rel", label: "Last REL commit", args: "log --grep=^REL --format=... -n 20", kind: "read", description: "Finds the first-release boundary.", usedBy: "Release note", command: "git-log-grep" },
  { id: "diff-names", label: "Changed files since a commit", args: "diff --name-only <sha> HEAD", kind: "read", description: "File names changed between the last successful build's commit and HEAD.", usedBy: "Smart build", command: "git-diff-names" },
  { id: "trace-grep", label: "Find commits by text", args: "log --all --no-merges -i --fixed-strings --grep=<q> --format=... --since=<date> -n 5000", kind: "read", description: "Commits whose message mentions the query, on any branch.", usedBy: "Trace", command: "git-trace-grep" },
  { id: "trace-verify", label: "Verify commit", args: "rev-parse --verify --quiet <sha>^{commit}", kind: "read", description: "Checks that a commit hash exists in the repo.", usedBy: "Trace", command: "git-trace-verify" },
  { id: "trace-show", label: "Show one commit", args: "log -1 --format=... <sha>", kind: "read", description: "Author, date and subject of a commit found by hash.", usedBy: "Trace", command: "git-trace-show" },
  { id: "trace-contains", label: "Branches containing a commit", args: "for-each-ref --contains <sha> --format=%(refname)|%(objectname) refs/heads refs/remotes", kind: "read", description: "Every local and cached remote branch that contains a commit, in one call.", usedBy: "Trace (all-branches mode)", command: "git-trace-contains" },
  { id: "compare-tags", label: "List tags", args: "for-each-ref --sort=-creatordate --format=%(refname)|%(objectname)|%(objecttype)|%(*objectname)|%(*objecttype)|%(creatordate:unix) refs/tags", kind: "read", description: "Tags with the commit they point to, newest first.", usedBy: "Trace (Compare)", command: "git-compare-tags" },
  { id: "trace-refs", label: "List branch refs", args: "for-each-ref --format=%(refname)|%(objectname)|%(committerdate:unix) refs/heads refs/remotes", kind: "read", description: "Local and cached remote branches with tip commit date.", usedBy: "Trace", command: "git-trace-refs" },
  { id: "trace-ancestor", label: "Commit in branch", args: "merge-base --is-ancestor <sha> <tip-sha>", kind: "read", description: "Exit 0 = contained, 1 = not contained.", usedBy: "Trace", command: "git-trace-ancestor" },
  { id: "trace-cherry", label: "Equivalent patch in branch", args: "log --cherry-mark --left-right --no-merges --format=... --since=<date> <seed-tip>...<ref-tip>", kind: "read", description: "Finds a cherry-picked copy (same patch, different hash) on a branch.", usedBy: "Trace", command: "git-trace-cherry" },
  { id: "trace-grep-ref", label: "Mentions on a branch", args: "log <ref> -i --fixed-strings --grep=<q> --format=... -n 5000", kind: "read", description: "Commits on a branch (merges included) whose message mentions the query.", usedBy: "Trace", command: "git-trace-grep-ref" },
  { id: "compare-count", label: "Count commits per side", args: "rev-list --left-right --count --no-merges <b-tip>...<a-tip>", kind: "read", description: "How many commits are only in branch B (left) and only in branch A (right).", usedBy: "Trace (Compare)", command: "git-compare-count" },
  { id: "compare-log", label: "Commits only in A", args: "log --no-merges --format=... -n <limit> --skip <offset> <b-tip>..<a-tip>", kind: "read", description: "One page of the commits that are in branch A but not in branch B.", usedBy: "Trace (Compare)", command: "git-compare-log" },
  { id: "compare-grep", label: "Jira ids mentioned on B", args: "log <b-tip> -i -E --grep=<id|id|...> --since=<date> --format=... -n 5000", kind: "read", description: "Commits on branch B (merges included) whose message names one of the Jira ids of the missing commits.", usedBy: "Trace (Compare)", command: "git-compare-grep" },
  { id: "fetch", label: "Fetch origin", args: "fetch --prune origin", kind: "write", description: "Updates the remote-tracking branches (origin/*) only; never touches your branches or files. Needs git access to the remote (no credentials are handled here).", usedBy: "Trace (Fetch button)", command: "git-fetch" },
  { id: "checkout", label: "Switch branch", args: "checkout <branch>", kind: "write", description: "Switch a tier to an existing local branch (user-confirmed, refused when tracked changes exist). Never creates a branch.", usedBy: "Create release (branch switch)", command: "git-checkout" },
];

export const GIT_ACTION_IDS = GIT_ACTIONS.map((a) => a.id);

/** Write actions are blocked until the user allows them. */
export const DEFAULT_GIT_BLOCKED: string[] = GIT_ACTIONS.filter((a) => a.kind === "write").map((a) => a.id);

/** An action that is blocked in Settings or not available. Callers show `message` instead of failing. */
export class GitBlockedError extends Error {
  constructor(
    readonly actionId: string,
    message: string,
  ) {
    super(message);
    this.name = "GitBlockedError";
  }
}

export const isGitBlocked = (e: unknown): e is GitBlockedError => e instanceof GitBlockedError;

let blocked = new Set<string>(DEFAULT_GIT_BLOCKED);

/** Called whenever settings load or save, so the gate always follows the stored setting. */
export function setGitBlocked(ids: string[]): void {
  blocked = new Set(ids);
}

export interface GitOut {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run one registered git action. Throws GitBlockedError when it is blocked in Settings or not available. */
export async function runGitAction(id: string, cwd: string, args: string[]): Promise<GitOut> {
  const action = GIT_ACTIONS.find((a) => a.id === id);
  if (!action) throw new GitBlockedError(id, `Unknown git action '${id}'`);
  const write = action.kind === "write";
  const note = (result: "ok" | "failed" | "denied", detail?: string) =>
    write &&
    audit({
      category: "git",
      action: id,
      summary: `${action.label} (git ${args.join(" ")})${result === "denied" ? " was refused" : result === "failed" ? " failed" : ""}`,
      target: cwd,
      result,
      detail,
    });
  if (action.planned || !action.command) {
    note("denied", "not available");
    throw new GitBlockedError(id, `Git action '${action.label}' is not available yet`);
  }
  if (blocked.has(id)) {
    note("denied", "blocked in Settings");
    throw new GitBlockedError(id, `Git action '${action.label}' is blocked in Settings → Git`);
  }
  let out;
  try {
    out = await Command.create(action.command, args, { cwd, encoding: "raw" }).execute();
  } catch (e) {
    note("failed", e instanceof Error ? e.message : String(e));
    throw e;
  }
  const res = { code: out.code, stdout: decodeBytes(toBytes(out.stdout)), stderr: decodeBytes(toBytes(out.stderr)) };
  note(res.code === 0 ? "ok" : "failed", res.code === 0 ? undefined : `exit ${res.code}: ${res.stderr.trim().split(/\r?\n/)[0]}`);
  return res;
}
