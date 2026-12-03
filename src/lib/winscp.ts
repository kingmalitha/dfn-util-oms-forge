/**
 * EAR upload through the console version of WinSCP (WinSCP.com). The login (host, user, key or password) stays in the
 * WinSCP saved site; this app stores only the WinSCP folder and the per-workspace targets. Nothing secret is read or written here.
 *
 * Each step runs a small script file (written under <appData>/uploads, removed afterwards):
 *   check   : open "<site>" -timeout=5 / exit                      (also the VPN check)
 *   exists  : open "<site>" -timeout=5 / stat "<remote file>" / exit (exit code 0 = the file is there)
 *   upload  : open "<site>" -timeout=5 / put -transfer=binary -resumesupport=on "<local>" "<remote file>" / exit
 * with `option batch abort` and `option confirm off` first, so WinSCP never waits for input. The exit code decides the result.
 */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, remove, writeTextFile } from "@tauri-apps/plugin-fs";
import { Command, type Child } from "@tauri-apps/plugin-shell";
import { audit } from "./audit";
import { formatDuration } from "./duration";
import { ProgressTracker, formatSpeed, lastSpeed, parseStatSize, saveSpeed } from "./uploadProgress";
import { LineDecoder, decodeBytes, toBytes } from "./decode";
import { notify } from "./notify";
import { findArtifact, type FoundArtifact } from "./release";
import { runFolderName } from "./runlog";
import { TEST_MODE } from "./maven";
import { DEFAULT_WINSCP_FOLDER, isIntegrationEnabled, type Profile, type Settings, type UploadTarget } from "./settings";

/** The two install folders the shell capability allows (Tauri scopes need a fixed program path). */
export const WINSCP_INSTALLS = [
  { name: "winscp-x86", folder: "C:\\Program Files (x86)\\WinSCP" },
  { name: "winscp", folder: "C:\\Program Files\\WinSCP" },
] as const;

const norm = (p: string): string => p.trim().replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();

export type WinscpResolved = { ok: true; name: string; exe: string; folder: string } | { ok: false; error: string };

/** The WinSCP.com to run for the configured folder; an error text when it is not one of the supported install folders or is missing. */
export async function resolveWinscp(settings: Settings): Promise<WinscpResolved> {
  const folder = settings.winscp.folder || DEFAULT_WINSCP_FOLDER;
  const install = WINSCP_INSTALLS.find((i) => norm(i.folder) === norm(folder));
  if (!install) {
    return { ok: false, error: `Only the standard install folders are supported (${WINSCP_INSTALLS.map((i) => i.folder).join(" or ")}). Pick one of them.` };
  }
  const exe = `${install.folder}\\WinSCP.com`;
  if (!(await exists(exe).catch(() => false))) return { ok: false, error: `WinSCP.com was not found in ${install.folder}. Install WinSCP or pick the other folder.` };
  return { ok: true, name: install.name, exe, folder: install.folder };
}

/** The first supported install folder that holds WinSCP.com, or null. */
export async function detectWinscpFolder(): Promise<string | null> {
  for (const i of WINSCP_INSTALLS) if (await exists(`${i.folder}\\WinSCP.com`).catch(() => false)) return i.folder;
  return null;
}

/** The newest built EAR of the workspace (same lookup as a release: its artifact tier, module and pattern). `notBefore` drops older files. */
export function findEar(profile: Profile, notBefore = 0): Promise<FoundArtifact | null> {
  return findArtifact(profile, profile.release, notBefore);
}

/**
 * The Custom tier's start time when the finished run left a fresh EAR: a passed stand-alone build of Custom with packaging
 * (not a test run, a release step, a re-run or a module subset). Undefined when there is none; never falls back to an old EAR.
 */
export function earFreshSince(
  settings: Settings,
  result: { status: string; tiers: { tier: string; status: string; startedAt?: number }[] } | null,
  ran: { argsOverride?: unknown; mode: string; modules?: Partial<Record<string, string[]>>; release?: string; kind?: string } | null,
): number | undefined {
  if (!isIntegrationEnabled(settings, "winscp") || !result || !ran || result.status !== "passed") return undefined;
  const custom = result.tiers.find((t) => t.tier === "custom");
  if (custom?.status !== "passed" || !custom.startedAt) return undefined;
  if (ran.release || ran.kind || ran.argsOverride || ran.mode === TEST_MODE || (ran.modules?.custom?.length ?? 0) > 0) return undefined;
  return custom.startedAt;
}

// --- script building ---------------------------------------------------------

const quote = (s: string): string => `"${s.replace(/"/g, '""')}"`;
// eslint-disable-next-line no-control-regex
const hasControl = (s: string): boolean => /[\x00-\x1f]/.test(s);

function safeText(label: string, s: string): string {
  if (hasControl(s)) throw new Error(`${label} contains characters that cannot be used.`);
  return s;
}

/** Remote file path: folder and name joined with "/" (an empty folder means the login folder). */
export function remotePath(dir: string, name: string): string {
  const d = dir.trim().replace(/\\/g, "/");
  const t = d.replace(/\/+$/, "");
  if (!t) return d.startsWith("/") ? `/${name}` : name;
  return `${t}/${name}`;
}

const HEAD = ["option batch abort", "option confirm off"];
const open = (t: UploadTarget): string => `open ${quote(safeText("The saved site", t.savedSite.trim()))} -timeout=5`;

export const checkScript = (t: UploadTarget): string[] => [...HEAD, open(t), "exit"];
export const existsScript = (t: UploadTarget, name: string): string[] => [...HEAD, open(t), `stat ${quote(safeText("The folder", remotePath(t.remoteDir, name)))}`, "exit"];
export const uploadScript = (t: UploadTarget, local: string, name: string): string[] => [
  ...HEAD,
  open(t),
  `put -transfer=binary -resumesupport=on ${quote(safeText("The file path", local))} ${quote(safeText("The folder", remotePath(t.remoteDir, name)))}`,
  "exit",
];

// --- running -----------------------------------------------------------------

const slug = (s: string): string => s.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 40) || "target";

/** A cancel handle for the WinSCP process that is running right now. */
export class UploadJob {
  cancelled = false;
  private child: Child | null = null;
  setChild(c: Child | null): void {
    this.child = c;
    if (c && this.cancelled) void this.kill();
  }
  /** The size poll that runs next to the upload (see pollRemoteSize). */
  private poll: Child | null = null;
  setPoll(c: Child | null): void {
    this.poll = c;
  }
  async cancel(): Promise<void> {
    this.cancelled = true;
    await Promise.all([this.kill(), this.killPoll()]);
  }
  async killPoll(): Promise<void> {
    await killPid(this.poll?.pid);
  }
  private async kill(): Promise<void> {
    await killPid(this.child?.pid);
  }
}

async function killPid(pid: number | undefined): Promise<void> {
  if (pid === undefined) return;
  await Command.create("taskkill", ["/PID", String(pid), "/T", "/F"]).execute().catch(() => undefined);
}

interface ScriptOutcome {
  code: number | null;
  /** Last non-empty output lines (for the error text). */
  tail: string[];
  error?: string;
}

async function uploadsDir(): Promise<string> {
  const dir = await join(await appDataDir(), "uploads");
  if (!(await exists(dir))) await mkdir(dir, { recursive: true });
  return dir;
}

/** Run one script with WinSCP.com. Output is read as raw bytes; only the exit code decides success. */
async function runScript(settings: Settings, job: UploadJob, lines: string[], tag: string): Promise<ScriptOutcome> {
  const w = await resolveWinscp(settings);
  if (!w.ok) return { code: null, tail: [], error: w.error };
  const stamp = runFolderName(new Date());
  const dir = await uploadsDir();
  const base = `${stamp}-${slug(tag)}`;
  const scriptFile = await join(dir, `${base}.txt`);
  const logFile = await join(dir, `${base}.log`);
  const text = lines.join("\r\n") + "\r\n";
  // WinSCP reads a script as UTF-8 only with a BOM; add it when the script is not plain ASCII.
  // eslint-disable-next-line no-control-regex
  await writeTextFile(scriptFile, /[^\x00-\x7f]/.test(text) ? `\uFEFF${text}` : text);
  const tail: string[] = [];
  const keep = (line: string) => {
    const t = line.trim();
    if (!t) return;
    tail.push(t.slice(0, 300));
    if (tail.length > 6) tail.shift();
  };
  const dec = new LineDecoder(keep);
  try {
    const cmd = Command.create(w.name, [`/script=${scriptFile}`, `/log=${logFile}`], { encoding: "raw" });
    const onData = (c: unknown) => dec.push(c);
    cmd.stdout.on("data", onData);
    cmd.stderr.on("data", onData);
    return await new Promise<ScriptOutcome>((resolve) => {
      cmd.on("close", ({ code }) => {
        dec.flush();
        resolve({ code, tail });
      });
      cmd.on("error", () => undefined);
      cmd.spawn().then(
        (child) => job.setChild(child),
        (e) => resolve({ code: null, tail, error: e instanceof Error ? e.message : String(e) }),
      );
    });
  } finally {
    job.setChild(null);
    await remove(scriptFile).catch(() => undefined);
  }
}

const UNREACHABLE = /timed out|timeout|network error|cannot connect|connection (refused|failed|reset|closed)|could not resolve|host .*not found|no such host|no route|unreachable|actively refused|cannot initialize/i;

export type CheckResult = { ok: true } | { ok: false; vpn: boolean; message: string };

export const VPN_MESSAGE = "Can't reach server. Are you connected to the VPN?";

/** Connect and leave again: tells if the saved site can be reached (a timeout usually means the VPN is down). */
export async function checkTarget(settings: Settings, target: UploadTarget, job = new UploadJob()): Promise<CheckResult> {
  if (!target.savedSite.trim()) return { ok: false, vpn: false, message: "No WinSCP saved site is set for this target." };
  let out: ScriptOutcome;
  try {
    out = await runScript(settings, job, checkScript(target), `${target.name}-check`);
  } catch (e) {
    return { ok: false, vpn: false, message: e instanceof Error ? e.message : String(e) };
  }
  if (out.error) return { ok: false, vpn: false, message: out.error };
  if (job.cancelled) return { ok: false, vpn: false, message: "Cancelled." };
  if (out.code === 0) return { ok: true };
  const detail = out.tail.slice(-2).join(" | ");
  const vpn = UNREACHABLE.test(out.tail.join("\n")) || out.tail.length === 0;
  return { ok: false, vpn, message: vpn ? `${VPN_MESSAGE}${detail ? ` (${detail})` : ""}` : `Could not connect: ${detail || `WinSCP exited with ${out.code}`}` };
}

/** True when the file is already on the target (after a successful check: a failed `stat` means it is not there). */
export async function remoteFileExists(settings: Settings, target: UploadTarget, name: string, job: UploadJob): Promise<boolean> {
  const out = await runScript(settings, job, existsScript(target, name), `${target.name}-stat`);
  return !out.error && out.code === 0;
}

export const pollScript = (t: UploadTarget, name: string): string[] => [...HEAD, open(t), `stat ${quote(safeText("The folder", `${remotePath(t.remoteDir, name)}.filepart`))}`, "exit"];

let pollSeq = 0;

/**
 * Size of the partial file (`<name>.filepart`) on the server while the upload runs, or null (not there yet, already renamed,
 * or any failure). Its script and log are deleted at once. Never throws and is never audited.
 */
async function pollRemoteSize(settings: Settings, job: UploadJob, target: UploadTarget, name: string): Promise<number | null> {
  let scriptFile = "";
  let logFile = "";
  try {
    const w = await resolveWinscp(settings);
    if (!w.ok || job.cancelled) return null;
    const dir = await uploadsDir();
    const base = `${runFolderName(new Date())}-poll${++pollSeq}`;
    scriptFile = await join(dir, `${base}.txt`);
    logFile = await join(dir, `${base}.log`);
    const text = pollScript(target, name).join("\r\n") + "\r\n";
    // eslint-disable-next-line no-control-regex
    await writeTextFile(scriptFile, /[^\x00-\x7f]/.test(text) ? `﻿${text}` : text);
    let out = "";
    const cmd = Command.create(w.name, [`/script=${scriptFile}`, `/log=${logFile}`], { encoding: "raw" });
    cmd.stdout.on("data", (c) => {
      out += decodeBytes(toBytes(c));
    });
    cmd.stderr.on("data", () => undefined);
    const code = await new Promise<number | null>((resolve) => {
      cmd.on("close", ({ code }) => resolve(code));
      cmd.on("error", () => undefined);
      cmd.spawn().then(
        (child) => job.setPoll(child),
        () => resolve(null),
      );
    });
    return code === 0 ? parseStatSize(out, `${name}.filepart`) : null;
  } catch {
    return null;
  } finally {
    job.setPoll(null);
    if (scriptFile) await remove(scriptFile).catch(() => undefined);
    if (logFile) await remove(logFile).catch(() => undefined);
  }
}

// --- the upload flow -----------------------------------------------------------

export type UploadStatus = "pending" | "checking" | "asking" | "uploading" | "uploaded" | "skipped" | "failed" | "cancelled";

export interface TargetState {
  status: UploadStatus;
  /** 0 to 100 while uploading; undefined until the first size sample (show the estimate or elapsed time instead). */
  percent?: number;
  /** Bytes on the server and the local file size. */
  done?: number;
  total?: number;
  /** Bytes per second (smoothed). */
  speed?: number;
  /** Milliseconds left; `estimated` when it comes from an earlier upload. */
  etaMs?: number;
  estimated?: boolean;
  startedAt?: number;
  /** The error, or why it was skipped. */
  message?: string;
  /** The failure was an unreachable server (offer the VPN hint). */
  vpn?: boolean;
}

/** Stored per target in release.json and shown in the evidence document. */
export interface UploadResult {
  targetId: string;
  name: string;
  site: string;
  remoteDir: string;
  file: string;
  status: "uploaded" | "skipped" | "failed" | "cancelled";
  message?: string;
  at: number;
}

export interface UploadRequest {
  settings: Settings;
  workspace: string;
  /** Local EAR path and the name it gets on the server. */
  file: { path: string; name: string; size?: number };
  targets: UploadTarget[];
  job: UploadJob;
  onState: (targetId: string, state: TargetState) => void;
  /** The file is already on this target: overwrite or skip. */
  askOverwrite: (target: UploadTarget) => Promise<"overwrite" | "skip">;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Upload to each target one after another: check, ask when the file exists, upload. A failure does not stop the others.
 * Every target is audited. Returns one result per target. Never throws.
 */
export async function uploadToTargets(req: UploadRequest): Promise<UploadResult[]> {
  const { settings, workspace, file, job } = req;
  const results: UploadResult[] = [];
  for (const t of req.targets) {
    const site = t.savedSite.trim();
    const where = `${site}:${remotePath(t.remoteDir, file.name)}`;
    const done = (status: UploadResult["status"], message?: string, vpn?: boolean): void => {
      results.push({ targetId: t.id, name: t.name, site, remoteDir: t.remoteDir, file: file.name, status, message, at: Date.now() });
      req.onState(t.id, { status, message, vpn });
      const label = t.name || site;
      audit({
        category: "upload",
        action: "upload",
        summary: status === "uploaded" ? `Uploaded ${file.name} to ${label}` : status === "skipped" ? `Skipped ${file.name} on ${label}` : status === "cancelled" ? `Upload of ${file.name} to ${label} cancelled` : `Upload of ${file.name} to ${label} failed`,
        workspace,
        target: where,
        result: status === "uploaded" ? "ok" : status === "failed" ? "failed" : "cancelled",
        detail: status === "skipped" ? "skipped, file exists" : message,
      });
    };
    if (job.cancelled) {
      done("cancelled");
      continue;
    }
    try {
      req.onState(t.id, { status: "checking" });
      const chk = await checkTarget(settings, t, job);
      if (!chk.ok) {
        if (job.cancelled) done("cancelled");
        else done("failed", chk.message, chk.vpn);
        continue;
      }
      if (await remoteFileExists(settings, t, file.name, job)) {
        const rule = settings.winscp.ifExists;
        if (rule === "ask") req.onState(t.id, { status: "asking" });
        const answer = rule === "ask" ? await req.askOverwrite(t) : rule;
        if (job.cancelled) {
          done("cancelled");
          continue;
        }
        if (answer === "skip") {
          done("skipped", "The file already exists.");
          continue;
        }
      }
      if (job.cancelled) {
        done("cancelled");
        continue;
      }
      const startedAt = Date.now();
      const tracker = new ProgressTracker(file.size ?? 0, await lastSpeed(t.id));
      req.onState(t.id, { status: "uploading", startedAt, ...tracker.initial() });
      // Poll the partial file every 4 s (one poll at a time) while the put runs.
      let stopped = false;
      let polling = false;
      const timer = setInterval(() => {
        if (polling || stopped || !file.size) return;
        polling = true;
        void pollRemoteSize(settings, job, t, file.name)
          .then((size) => {
            if (size !== null && !stopped) req.onState(t.id, { status: "uploading", startedAt, ...tracker.sample(size) });
          })
          .finally(() => {
            polling = false;
          });
      }, 4000);
      let out: ScriptOutcome;
      try {
        out = await runScript(settings, job, uploadScript(t, file.path, file.name), `${t.name}-put`);
      } finally {
        stopped = true;
        clearInterval(timer);
        await job.killPoll();
      }
      if (job.cancelled) done("cancelled");
      else if (out.error) done("failed", out.error);
      else if (out.code === 0) {
        const ms = Date.now() - startedAt;
        const avg = tracker.average(file.size, ms);
        if (avg) void saveSpeed(t.id, avg);
        done("uploaded", `Uploaded in ${formatDuration(ms)}${avg ? ` · ${formatSpeed(avg)}` : ""}`);
      } else done("failed", out.tail.slice(-2).join(" | ") || `WinSCP exited with ${out.code}`);
    } catch (e) {
      done("failed", msg(e));
    }
  }
  if (settings.notifyOnFinish) {
    const ok = results.filter((r) => r.status === "uploaded").length;
    const failed = results.filter((r) => r.status === "failed").length;
    const body = job.cancelled ? "Upload cancelled" : `Upload finished: ${ok} of ${results.length} uploaded${failed ? `, ${failed} failed` : ""}`;
    void notify({ body, kind: job.cancelled ? "cancelled" : failed > 0 ? "failed" : ok > 0 ? "passed" : "neutral" });
  }
  return results;
}
