/**
 * The one registry of every git command the app can run, and the gate they all go through.
 * `runGitAction` is the only place that spawns git; an action blocked in Settings > Git (or not available) throws.
 */
import { Command } from "@tauri-apps/plugin-shell";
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
  if (action.planned || !action.command) throw new GitBlockedError(id, `Git action '${action.label}' is not available yet`);
  if (blocked.has(id)) throw new GitBlockedError(id, `Git action '${action.label}' is blocked in Settings → Git`);
  const out = await Command.create(action.command, args, { cwd, encoding: "raw" }).execute();
  return { code: out.code, stdout: decodeBytes(toBytes(out.stdout)), stderr: decodeBytes(toBytes(out.stderr)) };
}
