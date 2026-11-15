/**
 * Release note stage: the commit range per tier, the ticket rows, JIRA summaries and the Word document.
 * Read-only git (never fetch or checkout); the only writes are the note files.
 */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readDir, readFile, stat, writeFile } from "@tauri-apps/plugin-fs";
import templateUrl from "@/assets/release-note.template.docx?url";
import { uniqueName } from "./evidence";
import { lastRelCommit, logRange } from "./git";
import { getIssues, type JiraIssue } from "./jira";
import type { NoteData, NoteItem } from "./noteDoc";
import type { AskField } from "./noteMapping";
import { saveNoteDraft, type NoteDraft, type NoteRangeMode } from "./noteDraft";
import { previousRelease, safeName, saveRelease, type NoteRange, type ReleaseRecord } from "./release";
import { collectTickets, formatNoteDate, type Collected, type Commit, type TicketRow, type TierCommits } from "./releaseNote";
import { readTierPoms } from "./versionCheck";
import { TIER_KEYS, getActiveProfile, isIntegrationEnabled, profileByName, tierPath, type Profile, type ReleaseConfig, type Settings, type TierKey } from "./settings";

export const BUILTIN_TEMPLATE = "built-in";

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Where each tier's range starts: the previous release's recorded HEAD, else the newest REL commit, else nothing (the user picks). */
export async function defaultRanges(rec: ReleaseRecord, all: ReleaseRecord[], settings: Settings): Promise<Partial<Record<TierKey, NoteRange>>> {
  const profile = profileByName(settings, rec.profile) ?? getActiveProfile(settings);
  const prev = previousRelease(all, rec.profile, rec.id);
  const out: Partial<Record<TierKey, NoteRange>> = {};
  for (const k of TIER_KEYS) {
    const head = prev?.tiers[k]?.head;
    if (prev && head) {
      out[k] = { from: head, fromSubject: `Release ${prev.label}`, source: "record" };
      continue;
    }
    const rel = await lastRelCommit(tierPath(profile, k)).catch(() => null);
    out[k] = rel ? { from: rel.hash, fromSubject: rel.subject, source: "rel" } : { from: "", source: "manual" };
  }
  return out;
}

/** Commits of every tier in its range (start exclusive, up to `ends[tier]` or HEAD). A tier without a start, or whose git fails, gets none. */
export async function loadCommitsFor(
  profile: Profile,
  ranges: Partial<Record<TierKey, NoteRange>>,
  ends: Partial<Record<TierKey, string | undefined>> = {},
): Promise<{ perTier: TierCommits[]; errors: Partial<Record<TierKey, string>> }> {
  const errors: Partial<Record<TierKey, string>> = {};
  const perTier: TierCommits[] = [];
  for (const k of TIER_KEYS) {
    const r = ranges[k];
    let commits: Commit[] = [];
    if (r?.from) {
      try {
        commits = await logRange(tierPath(profile, k), r.from, ends[k] ?? "HEAD");
      } catch (e) {
        errors[k] = msg(e);
      }
    }
    perTier.push({ tier: k, commits });
  }
  return { perTier, errors };
}

/** Commits of every tier in its range, up to the release's recorded HEAD. */
export async function loadCommits(
  rec: ReleaseRecord,
  settings: Settings,
  ranges: Partial<Record<TierKey, NoteRange>>,
): Promise<{ perTier: TierCommits[]; errors: Partial<Record<TierKey, string>> }> {
  const profile = profileByName(settings, rec.profile) ?? getActiveProfile(settings);
  return loadCommitsFor(profile, ranges, { core: rec.tiers.core?.head, country: rec.tiers.country?.head, custom: rec.tiers.custom?.head });
}

/** Rows and unparsed commits for the current ranges, using the profile's mapping rules. */
export async function collectForRelease(
  rec: ReleaseRecord,
  settings: Settings,
  ranges: Partial<Record<TierKey, NoteRange>>,
): Promise<{ collected: Collected; errors: Partial<Record<TierKey, string>> }> {
  const profile = profileByName(settings, rec.profile) ?? getActiveProfile(settings);
  const { perTier, errors } = await loadCommits(rec, settings, ranges);
  return { collected: collectTickets(perTier, profile.release.note), errors };
}

/** Where a standalone note's range starts: the newest REL commit, the previous release record's HEAD, or a commit the user picked. */
export async function standaloneRange(profile: Profile, tier: TierKey, mode: NoteRangeMode, records: ReleaseRecord[], picked?: Commit): Promise<NoteRange> {
  if (mode === "pick") return picked ? { from: picked.hash, fromSubject: picked.subject, source: "manual" } : { from: "", source: "manual" };
  if (mode === "record") {
    const prev = previousRelease(records, profile.name);
    const head = prev?.tiers[tier]?.head;
    return prev && head ? { from: head, fromSubject: `Release ${prev.label}`, source: "record" } : { from: "", source: "record" };
  }
  const rel = await lastRelCommit(tierPath(profile, tier)).catch(() => null);
  return rel ? { from: rel.hash, fromSubject: rel.subject, source: "rel" } : { from: "", source: "rel" };
}

/** Rows and unparsed commits of the given ranges up to HEAD, without a release record (the standalone note). */
export async function collectForProfile(
  profile: Profile,
  ranges: Partial<Record<TierKey, NoteRange>>,
): Promise<{ collected: Collected; errors: Partial<Record<TierKey, string>> }> {
  const { perTier, errors } = await loadCommitsFor(profile, ranges);
  return { collected: collectTickets(perTier, profile.release.note), errors };
}

/** JIRA summaries for the rows' keys; `error` is the reason JIRA could not be used (no token, offline, ...). */
export async function lookupSummaries(keys: string[], settings: Settings): Promise<{ issues: Record<string, JiraIssue>; error?: string }> {
  if (keys.length === 0) return { issues: {} };
  if (!isIntegrationEnabled(settings, "jira")) return { issues: {}, error: "JIRA integration disabled" };
  try {
    return { issues: await getIssues(keys, settings.jira) };
  } catch (e) {
    return { issues: {}, error: msg(e) };
  }
}

/** Replace commit titles by JIRA summaries (never a title the user typed). Returns the number of titles taken from JIRA. */
export function applySummaries(rows: TicketRow[], issues: Record<string, JiraIssue>): { rows: TicketRow[]; applied: number } {
  let applied = 0;
  const next = rows.map((r) => {
    const i = r.key ? issues[r.key] : undefined;
    if (r.titleSource === "manual" || !i?.found || !i.summary.trim()) return r;
    if (r.titleSource !== "jira" || r.title !== i.summary) applied++;
    return { ...r, title: i.summary.trim(), titleSource: "jira" as const };
  });
  return { rows: next, applied };
}

/** The newest earlier release note below the destination root: <root>\<folder>\<folder>.docx (the current label's folder is skipped). */
export async function findPreviousNote(root: string, currentLabel: string): Promise<string | null> {
  const base = root.trim().replace(/[\\/]+$/, "");
  if (!base || !(await exists(base).catch(() => false))) return null;
  let best: { path: string; mtime: number } | null = null;
  for (const d of await readDir(base).catch(() => [])) {
    if (!d.isDirectory || d.name.toLowerCase() === currentLabel.toLowerCase()) continue;
    const dir = `${base}\\${d.name}`;
    const exact = `${dir}\\${d.name}.docx`;
    let file = (await exists(exact).catch(() => false)) ? exact : "";
    if (!file) {
      const any = (await readDir(dir).catch(() => [])).find((f) => f.isFile && /\.docx$/i.test(f.name) && !f.name.startsWith("~$"));
      file = any ? `${dir}\\${any.name}` : "";
    }
    if (!file) continue;
    const mtime = (await stat(file).catch(() => null))?.mtime?.getTime() ?? 0;
    if (!best || mtime > best.mtime) best = { path: file, mtime };
  }
  return best?.path ?? null;
}

/** The "Release Label Number" written in an earlier note (to prefill the last label on the first run), or "". */
export async function labelFromNote(path: string): Promise<string> {
  try {
    const { readReleaseLabel } = await import("./noteDoc");
    return readReleaseLabel(await readFile(path));
  } catch {
    return "";
  }
}

export async function loadTemplate(path: string): Promise<Uint8Array> {
  if (path.trim()) return readFile(path.trim());
  const res = await fetch(templateUrl);
  if (!res.ok) throw new Error(`The built-in release note template could not be loaded (HTTP ${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

const items = (rows: TicketRow[], type: TicketRow["type"], jiraBase: string): NoteItem[] => {
  const list = rows
    .filter((r) => r.include && r.type === type)
    .map((r) => ({ reference: r.key || "-", description: r.title.trim() || "-", type: r.type, link: r.key && jiraBase ? `${jiraBase}/browse/${r.key}` : "" }));
  return list.length > 0 ? list : [{ reference: "-", description: "-", type, link: "" }];
};

const LAST_INPUTS_KEY = "oms-forge.noteInputs";

/** The last answers given to the "ask when generating" fields of a workspace (prefilled next time). */
export function loadLastInputs(profile: string): Record<string, string> {
  try {
    const all = JSON.parse(localStorage.getItem(LAST_INPUTS_KEY) ?? "{}") as Record<string, Record<string, string>>;
    return all[profile] ?? {};
  } catch {
    return {};
  }
}

function rememberInputs(profile: string, values: Record<string, string> | undefined): void {
  if (!values || Object.keys(values).length === 0) return;
  try {
    const all = JSON.parse(localStorage.getItem(LAST_INPUTS_KEY) ?? "{}") as Record<string, Record<string, string>>;
    all[profile] = { ...all[profile], ...values };
    localStorage.setItem(LAST_INPUTS_KEY, JSON.stringify(all));
  } catch {
    // Not remembering the answers is harmless.
  }
}

/** The "ask when generating" fields of the workspace's template mapping (empty when the template cannot be read). */
export async function noteAskFields(settings: Settings, profileName: string): Promise<AskField[]> {
  const note = (profileByName(settings, profileName) ?? getActiveProfile(settings)).release.note;
  try {
    const { askFields } = await import("./noteMapping");
    const { scanTemplate } = await import("./noteDoc");
    return askFields(scanTemplate(await loadTemplate(note.templatePath)), note.mapping, note.variables);
  } catch {
    return [];
  }
}

/** Render the template of a note config with sample data into <appData>
ote-previewpreview.docx and return the path. */
export async function writeMappingPreview(note: ReleaseConfig["note"], workspace: string): Promise<string> {
  const { askFields, buildTemplateData, sampleData } = await import("./noteMapping");
  const { renderNote, scanTemplate } = await import("./noteDoc");
  const tpl = await loadTemplate(note.templatePath);
  const tags = scanTemplate(tpl);
  const inputs: Record<string, string> = {};
  for (const f of askFields(tags, note.mapping, note.variables)) inputs[f.key] = f.default || `<${f.prompt}>`;
  const bytes = renderNote(tpl, buildTemplateData(tags, note.mapping, { data: sampleData(workspace), workspace, variables: note.variables, inputs, now: new Date() }));
  const dir = await join(await appDataDir(), "note-preview");
  await mkdir(dir, { recursive: true });
  const path = await join(dir, "preview.docx");
  await writeFile(path, bytes);
  return path;
}

export interface NoteOptions {
  /** An earlier note to take the revision history from; empty = find one below the destination. */
  historyPath?: string;
  /** Start a fresh history (no earlier note exists). */
  noHistory?: boolean;
  /** Answers to the "ask when generating" fields of the template mapping, by field key. */
  inputs?: Record<string, string>;
}

export class NeedHistoryError extends Error {}

/** What the note document is made from: a release record fits, and so does a standalone note draft. */
export interface NoteSource {
  profile: string;
  type: ReleaseRecord["type"];
  label: string;
  lastLabel: string;
  startedAt: number;
  endedAt?: number;
  tiers: ReleaseRecord["tiers"];
  tickets?: TicketRow[];
  noteEnv?: ReleaseRecord["noteEnv"];
  historySource?: string;
  config?: ReleaseConfig;
}

/** Fill the template and return the .docx bytes, the earlier note the history came from and the template used. Throws with a readable message. */
export async function renderNoteDoc(rec: NoteSource, settings: Settings, opts: NoteOptions = {}): Promise<{ bytes: Uint8Array; historySource: string; templatePath: string }> {
  const profile = profileByName(settings, rec.profile) ?? getActiveProfile(settings);
  const cfg = rec.config ?? profile.release;
  const author = settings.releaseAuthor.trim();
  if (!author) throw new Error("Set the release author first (Settings > Release > Release note).");

  // Loaded on demand: the Word libraries are only needed here.
  const { readHistoryRows, renderNote, scanTemplate } = await import("./noteDoc");
  let history: NoteData["history"] = [];
  let historySource = "";
  if (!opts.noHistory) {
    historySource = opts.historyPath?.trim() || rec.historySource || (await findPreviousNote(cfg.destination, rec.label)) || "";
    if (!historySource) throw new NeedHistoryError("No earlier release note was found below the destination folder. Pick one to take the revision history from.");
    try {
      history = readHistoryRows(await readFile(historySource));
    } catch (e) {
      throw new Error(`Could not read the revision history from ${historySource}: ${msg(e)}`);
    }
  }
  history = [
    ...history.filter((h) => h.version !== rec.label),
    { date: formatNoteDate(rec.endedAt ?? rec.startedAt), version: rec.label, description: "", author },
  ];

  const rows = rec.tickets ?? [];
  const env = rec.noteEnv;
  // A standalone note has no release record: take the Core and Country versions from each tier's root POM.
  const pomVer = async (k: TierKey, role: string): Promise<string> => {
    if (rec.tiers[k]?.version) return "";
    const v = (await readTierPoms(settings, profile).catch(() => null))?.poms[k]?.version;
    return v ? `${v} (${role})` : "";
  };
  const fromPomCore = env?.core ? "" : await pomVer("core", "Core");
  const fromPomCountry = env?.country ? "" : await pomVer("country", "Country");
  const branch = rec.type === "hotfix" ? (rec.tiers.custom?.branch ?? "-") : "-";
  const jiraBase = settings.jira.baseUrl.trim().replace(/\/+$/, "");
  const data: NoteData = {
    label: rec.label,
    lastLabel: rec.lastLabel || "-",
    client: rec.profile,
    baseline: "-",
    branch: branch || "-",
    coreVersion: env?.core || (rec.tiers.core?.version ? `${rec.tiers.core.version} (Core)` : fromPomCore || "-"),
    countryVersion: env?.country || (rec.tiers.country?.version ? `${rec.tiers.country.version} (Country)` : fromPomCountry || "-"),
    history,
    newFeatures: items(rows, "NEW", jiraBase),
    changed: items(rows, "CHG", jiraBase),
    removed: items(rows, "REMOVED", jiraBase),
    defects: items(rows, "BUG", jiraBase),
  };

  const note = profile.release.note;
  const templatePath = note.templatePath.trim();
  const template = await loadTemplate(templatePath);
  // The template mapping decides which value each placeholder gets; no rows = match by name (the usual placeholders render as before).
  const { buildTemplateData } = await import("./noteMapping");
  const values = buildTemplateData(scanTemplate(template), note.mapping, {
    data,
    workspace: profile.name,
    variables: note.variables,
    inputs: opts.inputs ?? {},
    now: new Date(),
  });
  const bytes = renderNote(template, values);
  return { bytes, historySource, templatePath };
}

/**
 * Fill the template from the release record and write <label>.docx into the release's destination folder (and the app-data
 * release folder). Updates and saves the record (note path, template, history source). Throws with a readable message.
 */
export async function generateNote(rec: ReleaseRecord, settings: Settings, opts: NoteOptions = {}): Promise<ReleaseRecord> {
  const { bytes, historySource, templatePath } = await renderNoteDoc(rec, settings, opts);

  const folder = rec.deliveredTo ?? rec.destDir ?? rec.dir;
  await mkdir(folder, { recursive: true });
  const fileName = `${rec.label}.docx`;
  const notePath = rec.notePath && (await exists(rec.notePath).catch(() => false)) ? rec.notePath : await join(folder, await uniqueName(folder, fileName, rec.startedAt));
  await writeFile(notePath, bytes);
  await writeFile(await join(rec.dir, fileName), bytes);

  const next: ReleaseRecord = { ...rec, notePath, noteTemplate: templatePath || BUILTIN_TEMPLATE, noteAt: Date.now(), historySource: historySource || undefined, noteInputs: opts.inputs };
  rememberInputs(rec.profile, opts.inputs);
  await saveRelease(next);
  return next;
}

/** Write a standalone note draft as <outDir>\<label>.docx (and a copy in its app-data folder). Updates and saves the draft. Throws with a readable message. */
export async function generateDraftNote(draft: NoteDraft, settings: Settings, outDir: string, opts: NoteOptions = {}): Promise<NoteDraft> {
  const { bytes, historySource, templatePath } = await renderNoteDoc({ ...draft, type: "main", tiers: {}, startedAt: draft.createdAt }, settings, opts);
  const folder = outDir.trim().replace(/[\\/]+$/, "");
  await mkdir(folder, { recursive: true });
  const fileName = `${safeName(draft.label)}.docx`;
  const sameFile = !!draft.notePath && draft.notePath.toLowerCase() === `${folder}\\${fileName}`.toLowerCase();
  const sameDir = sameFile && (await exists(draft.notePath!).catch(() => false));
  const notePath = sameDir ? draft.notePath! : await join(folder, await uniqueName(folder, fileName, draft.createdAt));
  await writeFile(notePath, bytes);
  await writeFile(await join(draft.dir, fileName), bytes);
  const next: NoteDraft = { ...draft, outDir: folder, notePath, noteTemplate: templatePath || BUILTIN_TEMPLATE, noteAt: Date.now(), historySource: historySource || undefined, inputs: opts.inputs };
  rememberInputs(draft.profile, opts.inputs);
  await saveNoteDraft(next);
  return next;
}
