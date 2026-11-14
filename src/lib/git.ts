/** Read-only git status per tier. Never fetches: ahead/behind uses the locally cached remote refs. */
import { Command } from "@tauri-apps/plugin-shell";
import { decodeBytes, toBytes } from "./decode";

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
  /** Commit date of HEAD, epoch ms. */
  commitTime?: number;
}

interface Out {
  code: number | null;
  stdout: string;
  stderr: string;
}

async function git(name: string, args: string[], cwd: string): Promise<Out> {
  const out = await Command.create(name, args, { cwd, encoding: "raw" }).execute();
  return { code: out.code, stdout: decodeBytes(toBytes(out.stdout)), stderr: decodeBytes(toBytes(out.stderr)) };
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
      git("git-branch", ["branch", "--show-current"], path),
      git("git-status", ["status", "--porcelain"], path),
      git("git-log-1", ["log", "-1", "--format=%h|%cI"], path),
      canCompare ? git("git-rev-list", ["rev-list", "--left-right", "--count", `HEAD...${baseRef}`], path) : Promise.resolve(undefined),
    ]);
    if (branch.code !== 0) return { ...empty, error: (branch.stderr || branch.stdout).trim() || `git exited with ${branch.code}` };
    const info: GitInfo = { ok: true, branch: branch.stdout.trim(), tracked: 0, untracked: 0 };
    if (status.code === 0) {
      for (const l of status.stdout.split(/\r?\n/)) {
        if (!l) continue;
        if (l.startsWith("??")) info.untracked++;
        else info.tracked++;
      }
    }
    if (log.code === 0) {
      const [hash, iso] = log.stdout.trim().split("|");
      info.hash = hash;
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
    } else {
      info.baseNote = `${baseRef} not found locally (no fetch is done)`;
    }
    return info;
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }
}
