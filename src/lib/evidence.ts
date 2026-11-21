/** Finishing a release: find and hash the artifact, copy it to the destination, write the evidence documents. */
import { homeDir, join } from "@tauri-apps/api/path";
import { copyFile, exists, mkdir, readDir, readFile, writeFile } from "@tauri-apps/plugin-fs";
import type { EvidenceData, EvidenceStep, ReleaseOutcome } from "./evidenceDoc";
import { loadRunLog, tierLogFile } from "./history";
import { extractResultBlock, type ResultBlock } from "./resultBlock";
import { findArtifact, isInside, resolveDestination, type ReleaseRecord, type ReleaseStepRecord } from "./release";
import { basename, getActiveProfile, profileByName, tierLabel, tierRole, type Profile, type Settings } from "./settings";
import { modeSlug, runFolderName } from "./runlog";

export function formatDur(ms?: number): string {
  if (ms === undefined) return "-";
  const s = Math.round(ms / 1000);
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s` : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB (${n.toLocaleString("en-US")} bytes)`;
  return `${n.toLocaleString("en-US")} bytes`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The OS user name, from the home folder name (the webview has no other way to read it). Blank when unknown. */
export async function osUserName(): Promise<string> {
  try {
    return (await homeDir()).replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  } catch {
    return "";
  }
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function stepBlock(s: ReleaseStepRecord): Promise<ResultBlock | undefined> {
  if (!s.runDir) return undefined;
  try {
    const lines = await loadRunLog(s.runDir, s.tier);
    return lines.length > 0 ? extractResultBlock(lines) : undefined;
  } catch {
    return undefined;
  }
}

function changes(t: { tracked: number; untracked: number }): string {
  return t.tracked + t.untracked === 0 ? "clean" : `${t.tracked} modified, ${t.untracked} untracked`;
}

/** The document content for a release, with the result blocks read from the step logs. */
export async function buildEvidence(rec: ReleaseRecord, profile: Profile, outcome: ReleaseOutcome, delivered?: string): Promise<EvidenceData> {
  const blocks = await Promise.all(rec.steps.map(stepBlock));
  const steps: EvidenceStep[] = rec.steps.map((s, i) => ({
    n: i + 1,
    role: tierRole(s.tier),
    mode: s.modeName,
    status: s.status === "idle" ? "not run" : s.status,
    duration: formatDur(s.durationMs),
    tests: s.tests ?? blocks[i]?.totals,
    command: s.command ?? "",
    block: blocks[i],
  }));
  const reasons = rec.overrides.map((o) => {
    const s = steps[o.step];
    return `${o.kind === "continue" ? "Continue anyway" : "Package anyway"} at step ${o.step + 1}${s ? ` (${s.role} ${s.mode})` : ""}: ${o.reason}`;
  });
  if (rec.error) reasons.push(rec.error);
  const failedSteps = steps.filter((s) => s.status !== "passed").map((s) => `${s.n}. ${s.role} ${s.mode} (${s.status})`);
  const end = rec.endedAt ?? Date.now();
  return {
    title: `Release ${rec.label} - ${rec.profile}`,
    outcome,
    reasons,
    failedSteps,
    info: [
      ["Release label", rec.label],
      ["Type", rec.type === "hotfix" ? "HOTFIX" : "MAIN"],
      ["Last release label", rec.lastLabel || "-"],
      ["Version", rec.version],
      ["Started", new Date(rec.startedAt).toLocaleString()],
      ["Finished", new Date(end).toLocaleString()],
      ["User", rec.user],
      ["Profile", rec.profile],
      ["JDK", `${rec.jdkName}${rec.javaVersion ? ` (${rec.javaVersion})` : ""}`],
      ["Maven", `${rec.offline ? "offline (-o)" : "online"}, MAVEN_OPTS: ${rec.mavenOpts || "not set"}`],
      ["Tool", "OMS Forge"],
    ],
    tiers: (Object.keys(rec.tiers) as (keyof ReleaseRecord["tiers"])[]).map((k) => {
      const t = rec.tiers[k]!;
      const sync = t.behind !== undefined ? ` (ahead ${t.ahead ?? 0}, behind ${t.behind})` : "";
      return {
        role: tierRole(k),
        label: tierLabel(profile, k) || basename(t.path),
        branch: `${t.branch || "(detached)"}${sync}`,
        head: t.hash ?? "",
        dirty: changes(t),
        version: t.version,
        parent: t.parentVersion ?? "",
      };
    }),
    steps,
    artifact: rec.artifact && { name: rec.artifact.deliveredName, size: formatBytes(rec.artifact.size), sha256: rec.artifact.sha256, path: delivered ?? "(not delivered)" },
    uploads: (rec.uploads ?? []).map((u) => [
      u.name || u.site,
      `${u.status.toUpperCase()} - ${u.site}:${u.remoteDir || "~"} - ${new Date(u.at).toLocaleString()}${u.message ? ` - ${u.message}` : ""}`,
    ]),
    generatedAt: new Date().toLocaleString(),
  };
}

export async function uniqueName(dir: string, name: string, at: number): Promise<string> {
  if (!(await exists(await join(dir, name)))) return name;
  const dot = name.lastIndexOf(".");
  const stamp = runFolderName(new Date(at));
  return dot > 0 ? `${name.slice(0, dot)}-${stamp}${name.slice(dot)}` : `${name}-${stamp}`;
}

/** Copy a folder recursively (files and subfolders). */
async function copyDir(src: string, dest: string): Promise<void> {
  await mkdir(dest, { recursive: true });
  for (const e of await readDir(src)) {
    const from = await join(src, e.name);
    const to = await join(dest, e.name);
    if (e.isDirectory) await copyDir(from, to);
    else await copyFile(from, to);
  }
}

/** Step name inside a release: `<n>-<tier>-<mode-slug>`. */
const stepFolder = (s: ReleaseStepRecord): string => `${s.index + 1}-${s.tier}-${modeSlug(s.modeName || s.modeId)}`;

/**
 * Copy each step's whole run folder (logs, run.json, summary.json, crash files) into <release>/runs/<n>-<tier>-<mode>/,
 * so the release keeps its builds when History prunes the originals. A failure is logged, never fatal.
 */
async function copyStepRuns(rec: ReleaseRecord): Promise<void> {
  for (const s of rec.steps) {
    if (!s.runDir) continue;
    try {
      if (await exists(s.runDir)) await copyDir(s.runDir, await join(rec.dir, "runs", stepFolder(s)));
    } catch (e) {
      console.error("release run copy failed", s.runDir, e);
    }
  }
}

/**
 * Write the evidence documents again for a finished release (after an upload, so the Upload section is current).
 * Overwrites the files in the release folder and in the delivered evidence folder. Never throws.
 */
export async function refreshEvidence(rec: ReleaseRecord, settings: Settings): Promise<void> {
  if (!rec.evidence?.length) return;
  try {
    const profile = profileByName(settings, rec.profile) ?? getActiveProfile(settings);
    const clean = rec.steps.every((s) => s.status === "passed");
    const outcome: ReleaseOutcome = rec.error ? "NOT RELEASED" : clean ? "RELEASED" : "RELEASED WITH FAILURES";
    const data = await buildEvidence(rec, profile, outcome, rec.deliveredTo && rec.artifact ? `${rec.deliveredTo}\\${rec.artifact.deliveredName}` : undefined);
    const { renderDocx, renderPdf } = await import("./evidenceDoc");
    for (const name of rec.evidence) {
      const bytes = name.endsWith(".pdf") ? renderPdf(data) : name.endsWith(".docx") ? await renderDocx(data) : null;
      if (!bytes) continue;
      await writeFile(await join(rec.dir, name), bytes);
      if (rec.evidenceDir) await writeFile(await join(rec.evidenceDir, name), bytes).catch((e) => console.error("evidence copy failed", e));
    }
  } catch (e) {
    console.error("evidence refresh failed", e);
  }
}

/**
 * Last stage of a release, after all steps ran: copy the EAR to the destination, write the evidence documents
 * (app data and destination) and the step run folders (copied into the release record). Sets `artifact`, `deliveredTo`, `evidence`, `error` and the final status
 * on `rec`; never throws (a failure is recorded in `rec.error` and the status becomes "failed").
 */
export async function finalizeRelease(rec: ReleaseRecord, settings: Settings): Promise<void> {
  const profile = profileByName(settings, rec.profile) ?? getActiveProfile(settings);
  const cfg = rec.config;
  rec.error = undefined;
  let destDir = "";
  try {
    const found = await findArtifact(profile, cfg, rec.startedAt);
    if (!found) throw new Error(`No ${cfg.artifact.pattern} was built in ${tierRole(cfg.artifact.tier)}/${cfg.artifact.module} during this release.`);
    destDir = rec.destDir || resolveDestination(cfg, { label: rec.label, version: rec.version, profile: rec.profile }, new Date(rec.startedAt));
    if (!cfg.destination.trim() || !isInside(cfg.destination, destDir)) throw new Error(`The destination ${destDir || "(empty)"} is not inside the destination folder.`);
    const bytes = await readFile(found.path);
    const sha256 = await sha256Hex(bytes);
    await mkdir(destDir, { recursive: true });
    const deliveredName = await uniqueName(destDir, found.name, rec.startedAt);
    await writeFile(await join(destDir, deliveredName), bytes);
    rec.artifact = { name: found.name, path: found.path, size: found.size, sha256, deliveredName };
    rec.deliveredTo = destDir;
  } catch (e) {
    rec.error = `Artifact delivery failed: ${msg(e)}`;
  }

  await copyStepRuns(rec);

  const clean = rec.steps.every((s) => s.status === "passed");
  const outcome: ReleaseOutcome = rec.error ? "NOT RELEASED" : clean ? "RELEASED" : "RELEASED WITH FAILURES";
  try {
    const data = await buildEvidence(rec, profile, outcome, rec.deliveredTo && rec.artifact ? `${rec.deliveredTo}\\${rec.artifact.deliveredName}` : undefined);
    const files: { name: string; bytes: Uint8Array }[] = [];
    // Loaded on demand: the PDF and Word libraries are large and only needed here.
    const { renderDocx, renderPdf } = await import("./evidenceDoc");
    if (cfg.formats.includes("pdf")) files.push({ name: `evidence-${rec.id}.pdf`, bytes: renderPdf(data) });
    if (cfg.formats.includes("docx")) files.push({ name: `evidence-${rec.id}.docx`, bytes: await renderDocx(data) });
    for (const f of files) await writeFile(await join(rec.dir, f.name), f.bytes);
    // Delivered layout: <dest>\<label>\evidence\ holds the evidence documents and the step logs.
    const evDir = rec.deliveredTo ? await join(rec.deliveredTo, "evidence") : "";
    if (evDir) {
      await mkdir(evDir, { recursive: true });
      for (const f of files) await writeFile(await join(evDir, f.name), f.bytes);
    }
    for (const s of rec.steps) {
      if (!s.runDir) continue;
      if (!evDir) continue;
      const src = await tierLogFile(s.runDir, s.tier);
      if (!(await exists(src))) continue;
      await writeFile(await join(evDir, `${stepFolder(s)}.log`), await readFile(src));
    }
    rec.evidence = files.map((f) => f.name);
    rec.evidenceDir = evDir || undefined;
  } catch (e) {
    rec.error = `${rec.error ? `${rec.error} ` : ""}Evidence failed: ${msg(e)}`;
  }
  rec.status = rec.error ? "failed" : clean ? "released" : "released-with-failures";
}
