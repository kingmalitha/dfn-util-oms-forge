/** Release record (types, persistence under <appData>/releases) and the helpers that resolve a release's arguments and paths. */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readDir, readTextFile, stat, writeTextFile } from "@tauri-apps/plugin-fs";
import { buildMavenArgs, findMode } from "./maven";
import { resolveProps } from "./pom";
import { expandTemplate, type TicketRow, type UnparsedCommit } from "./releaseNote";
import { runFolderName } from "./runlog";
import type { TestsTotals } from "./resultBlock";
import type { TierStatus } from "./runner";
import type { UploadResult } from "./winscp";
import { tierPath, type Profile, type ReleaseConfig, type ReleaseStep, type ReleaseType, type Settings, type TierKey } from "./settings";

export type ReleaseStatus = "running" | "awaiting" | "failed" | "cancelled" | "interrupted" | "released" | "released-with-failures";

export interface ReleaseStepRecord {
  index: number;
  tier: TierKey;
  modeId: string;
  modeName: string;
  /** "idle" means not started yet. */
  status: TierStatus;
  command?: string;
  /** Run folder of the step's last attempt (a normal run, listed in History). */
  runDir?: string;
  startedAt?: number;
  durationMs?: number;
  reason?: string;
  tests?: TestsTotals;
  build?: "SUCCESS" | "FAILURE";
  crashed?: boolean;
  /** The failure was accepted ("Continue anyway"); the step stays failed, resume does not rerun it. */
  accepted?: boolean;
  attempts: number;
}

export interface ReleaseOverride {
  kind: "continue" | "package";
  reason: string;
  /** Step index the decision was made at. */
  step: number;
  at: number;
}

/** Git and version state of one tier when the release started. */
export interface TierSnapshot {
  path: string;
  label: string;
  branch: string;
  hash?: string;
  /** Full HEAD hash: the boundary the next release note starts from. */
  head?: string;
  /** Upstream the branch was compared with, e.g. origin/development_sfc. */
  upstream?: string;
  tracked: number;
  untracked: number;
  ahead?: number;
  behind?: number;
  version: string;
  parentVersion?: string;
}

export interface ArtifactInfo {
  /** Name of the built file. */
  name: string;
  path: string;
  size: number;
  sha256: string;
  /** Name used at the destination (differs from `name` when the file existed there). */
  deliveredName: string;
}

/** Where a tier's commit range for the release note starts (the end is the tier's HEAD at release time). */
export interface NoteRange {
  /** Full hash the range starts after ("" when no boundary could be found: the user must pick one). */
  from: string;
  /** Subject of that commit, for display. */
  fromSubject?: string;
  source: "record" | "rel" | "manual";
}

export interface ReleaseRecord {
  id: string;
  /** Absolute release folder under app data (record, evidence, copied step logs). */
  dir: string;
  /** The Custom tier's own version from its pom.xml. */
  version: string;
  type: ReleaseType;
  /** Release label: names the folder and the release note (prefilled from the POM, editable). */
  label: string;
  /** The previous release's label (shown in the release note). */
  lastLabel: string;
  profile: string;
  user: string;
  jdkName: string;
  javaVersion?: string;
  offline: boolean;
  mavenOpts: string;
  startedAt: number;
  endedAt?: number;
  status: ReleaseStatus;
  /** Preflight warnings the user confirmed before starting. */
  warnings: string[];
  /** Config as it was at the start (later settings edits do not change a running release). */
  config: ReleaseConfig;
  steps: ReleaseStepRecord[];
  overrides: ReleaseOverride[];
  tiers: Partial<Record<TierKey, TierSnapshot>>;
  artifact?: ArtifactInfo;
  /** Resolved destination folder (<dest>\<label>), resolved at the start. */
  destDir?: string;
  /** Destination folder the files were written to. */
  deliveredTo?: string;
  /** Evidence files (names) written in `dir` and, when delivered, in `evidenceDir`. */
  evidence?: string[];
  /** Folder of the delivered evidence documents and step logs (<deliveredTo>\evidence). */
  evidenceDir?: string;
  /** Build environment lines of the release note for the Core and Country tiers, formatted at the start. */
  noteEnv?: { core: string; country: string };
  /** Release note: the ticket table (editable, saved), the range per tier, commits that were not turned into rows. */
  tickets?: TicketRow[];
  ranges?: Partial<Record<TierKey, NoteRange>>;
  unparsed?: UnparsedCommit[];
  /** The earlier note whose revision history was used (picked or found). */
  historySource?: string;
  /** Generated release note (.docx) and the template it was made from ("built-in" or a path). */
  notePath?: string;
  noteTemplate?: string;
  noteAt?: number;
  /** Answers given to the "ask when generating" fields of the template mapping (by field key). */
  noteInputs?: Record<string, string>;
  /** Optional EAR upload after delivery (WinSCP): the latest result per target. An upload failure never fails the release. */
  uploads?: UploadResult[];
  /** Why the release did not finish (delivery or artifact error). */
  error?: string;
}

export const ACTIVE_STATUSES: readonly ReleaseStatus[] = ["running", "awaiting"];

/** Safe file/folder name part. */
export function safeName(s: string): string {
  return s.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || "_";
}

async function releasesRoot(): Promise<string> {
  return join(await appDataDir(), "releases");
}

export function stepRecords(settings: Settings, cfg: ReleaseConfig): ReleaseStepRecord[] {
  return cfg.steps.map((s, i) => ({
    index: i,
    tier: s.tier,
    modeId: s.modeId,
    modeName: findMode(settings, s.modeId)?.name ?? s.modeId,
    status: "idle" as TierStatus,
    attempts: 0,
  }));
}

export async function createReleaseDir(version: string, startedAt: number): Promise<{ id: string; dir: string }> {
  const id = `${safeName(version)}-${runFolderName(new Date(startedAt))}`;
  const dir = await join(await releasesRoot(), id);
  await mkdir(dir, { recursive: true });
  return { id, dir };
}

export async function saveRelease(rec: ReleaseRecord): Promise<void> {
  await writeTextFile(await join(rec.dir, "release.json"), JSON.stringify(rec, null, 2));
}

/** Saved releases, newest first. A record still "running"/"awaiting" that is not `liveId` was cut off: shown as interrupted. */
export async function listReleases(liveId = "", cap = 50): Promise<ReleaseRecord[]> {
  const root = await releasesRoot();
  if (!(await exists(root))) return [];
  const names = (await readDir(root)).filter((e) => e.isDirectory).map((e) => e.name);
  const out: ReleaseRecord[] = [];
  for (const name of names) {
    try {
      const dir = await join(root, name);
      const j = JSON.parse(await readTextFile(await join(dir, "release.json"))) as ReleaseRecord;
      if (typeof j.startedAt !== "number" || !Array.isArray(j.steps)) continue;
      const stale = ACTIVE_STATUSES.includes(j.status) && j.id !== liveId;
      // Records from before release types and labels: MAIN, labelled with the version.
      out.push({
        ...j,
        id: name,
        dir,
        type: j.type ?? "main",
        label: j.label ?? j.version,
        lastLabel: j.lastLabel ?? "",
        overrides: j.overrides ?? [],
        warnings: j.warnings ?? [],
        status: stale ? "interrupted" : j.status,
      });
    } catch {
      // Missing or corrupt record: skip this folder.
    }
  }
  return out.sort((a, b) => b.startedAt - a.startedAt).slice(0, cap);
}

/** The newest finished release of a profile other than `excludeId`: its recorded HEADs are the next note's boundaries. */
export function previousRelease(all: ReleaseRecord[], profile: string, excludeId = ""): ReleaseRecord | undefined {
  return all.filter((r) => r.profile === profile && r.id !== excludeId && isFinished(r.status)).sort((a, b) => b.startedAt - a.startedAt)[0];
}

/** Steps that still need to run: not passed and not an accepted failure. */
export function pendingSteps(rec: ReleaseRecord): ReleaseStepRecord[] {
  return rec.steps.filter((s) => s.status !== "passed" && !s.accepted);
}

/** The step a failure decision or resume starts at. */
export function resumeStep(rec: ReleaseRecord): ReleaseStepRecord | undefined {
  return pendingSteps(rec)[0];
}

export const isFinished = (s: ReleaseStatus): boolean => s === "released" || s === "released-with-failures";

/**
 * Maven args of a release step. A release forces clean on, no module filter, no skip packaging and no -T;
 * the tier's extra args and the offline setting still apply.
 */
export function releaseArgs(settings: Settings, profile: Profile, step: Pick<ReleaseStep, "tier" | "modeId">): string[] {
  const forced = { ...settings, buildModes: settings.buildModes.map((m) => ({ ...m, clean: true })) };
  const args = buildMavenArgs(forced, step.modeId, profile.tiers[step.tier].extraArgs, "", {});
  return args.includes("clean") ? args : [args[0], "clean", ...args.slice(1)];
}

const pad = (n: number): string => String(n).padStart(2, "0");

export interface DestContext {
  label: string;
  version: string;
  profile: string;
  /** Resolves a {prop:Name} token (a POM property of the artifact tier); "" when unknown. */
  prop?: (name: string) => string;
}

/** A {prop:Name} resolver over a tier's POM properties (values may reference other properties). */
export function propResolver(props: Record<string, string>): (name: string) => string {
  return (name) => (Object.prototype.hasOwnProperty.call(props, name) ? resolveProps(props[name], props).value : "");
}

/** Expand a label template ({version} {date} {profile} {prop:Name}). The result still holding a "{" or "${" means a value is unknown. */
export function resolveLabel(template: string, ctx: Omit<DestContext, "label">, at = new Date()): string {
  const date = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  return expandTemplate(template, { version: ctx.version, date, profile: ctx.profile }, ctx.prop ?? (() => "")).trim();
}

/** The folder files are delivered to: the template with {dest} {label} {version} {date} {profile} {prop:Name} filled in (no trailing separator). */
export function resolveDestination(cfg: ReleaseConfig, ctx: DestContext, at = new Date()): string {
  const date = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  const dest = cfg.destination.trim().replace(/[\\/]+$/, "");
  const vars = { dest, label: safeName(ctx.label), version: safeName(ctx.version), date, profile: safeName(ctx.profile) };
  return expandTemplate(cfg.pathTemplate, vars, (n) => safeName(ctx.prop?.(n) ?? ""))
    .replace(/\//g, "\\")
    .replace(/(?<!^)\\{2,}/g, "\\")
    .replace(/\\+$/, "");
}

/** Whether `child` is `parent` or below it (Windows paths, case-insensitive). */
export function isInside(parent: string, child: string): boolean {
  const p = parent.replace(/[\\/]+$/, "").toLowerCase().replace(/\//g, "\\");
  const c = child.replace(/[\\/]+$/, "").toLowerCase().replace(/\//g, "\\");
  return c === p || c.startsWith(`${p}\\`);
}

const globRe = (g: string): RegExp => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");

export interface FoundArtifact {
  path: string;
  name: string;
  size: number;
  mtime: number;
}

/**
 * The artifact file: <tier>/<module>/<pattern>, where `*` and `?` may be used in the file name only.
 * With `notBefore`, only files modified at or after it count (so an old EAR is not mistaken for this release's).
 * The newest match wins.
 */
export async function findArtifact(profile: Profile, cfg: ReleaseConfig, notBefore = 0): Promise<FoundArtifact | null> {
  const segs = cfg.artifact.pattern.split(/[\\/]+/).filter(Boolean);
  const filePat = segs.pop();
  if (!filePat) return null;
  const root = tierPath(profile, cfg.artifact.tier);
  if (!root) return null;
  const dir = [root.replace(/[\\/]+$/, ""), ...cfg.artifact.module.split(/[\\/]+/).filter(Boolean), ...segs].join("\\");
  if (!(await exists(dir).catch(() => false))) return null;
  const re = globRe(filePat);
  const found: FoundArtifact[] = [];
  for (const e of await readDir(dir)) {
    if (!e.isFile || !re.test(e.name)) continue;
    const path = `${dir}\\${e.name}`;
    const st = await stat(path).catch(() => null);
    const mtime = st?.mtime?.getTime() ?? 0;
    if (st && mtime >= notBefore) found.push({ path, name: e.name, size: st.size, mtime });
  }
  return found.sort((a, b) => b.mtime - a.mtime)[0] ?? null;
}
