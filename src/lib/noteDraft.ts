/** Standalone release note drafts (no release run): persisted under <appData>/notes/<id>/note.json. */
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readDir, readTextFile, remove, writeTextFile } from "@tauri-apps/plugin-fs";
import type { NoteRange } from "./release";
import { safeName } from "./release";
import type { TicketRow, UnparsedCommit } from "./releaseNote";
import { runFolderName } from "./runlog";
import type { TierKey } from "./settings";

export type NoteRangeMode = "rel" | "record" | "pick";

export interface NoteDraft {
  id: string;
  /** Absolute folder under app data (draft file and a copy of the generated note). */
  dir: string;
  /** Workspace name the note was made for. */
  profile: string;
  label: string;
  lastLabel: string;
  createdAt: number;
  updatedAt: number;
  /** Tiers that were scanned. */
  tierSel: TierKey[];
  /** How each scanned tier's range was chosen. */
  modes: Partial<Record<TierKey, NoteRangeMode>>;
  ranges: Partial<Record<TierKey, NoteRange>>;
  tickets: TicketRow[];
  unparsed: UnparsedCommit[];
  historySource?: string;
  /** Folder the note was written to, the file, and the template it was made from. */
  outDir?: string;
  notePath?: string;
  noteTemplate?: string;
  noteAt?: number;
  /** Answers given to the "ask when generating" fields of the template mapping (by field key). */
  inputs?: Record<string, string>;
}

async function notesRoot(): Promise<string> {
  return join(await appDataDir(), "notes");
}

export async function createNoteDir(label: string, at: number): Promise<{ id: string; dir: string }> {
  const id = `${safeName(label || "note")}-${runFolderName(new Date(at))}`;
  const dir = await join(await notesRoot(), id);
  await mkdir(dir, { recursive: true });
  return { id, dir };
}

export async function saveNoteDraft(d: NoteDraft): Promise<void> {
  await writeTextFile(await join(d.dir, "note.json"), JSON.stringify(d, null, 2));
}

/** Saved drafts, most recently changed first. */
export async function listNoteDrafts(cap = 100): Promise<NoteDraft[]> {
  const root = await notesRoot();
  if (!(await exists(root))) return [];
  const out: NoteDraft[] = [];
  for (const e of (await readDir(root)).filter((x) => x.isDirectory)) {
    try {
      const dir = await join(root, e.name);
      const j = JSON.parse(await readTextFile(await join(dir, "note.json"))) as NoteDraft;
      if (typeof j.createdAt !== "number" || !Array.isArray(j.tickets)) continue;
      out.push({ ...j, id: e.name, dir, unparsed: j.unparsed ?? [], tierSel: j.tierSel ?? ["custom"], modes: j.modes ?? {}, ranges: j.ranges ?? {}, lastLabel: j.lastLabel ?? "" });
    } catch {
      // Missing or corrupt draft: skip this folder.
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, cap);
}

/** Delete one saved draft: only the folder <appData>\notes\<id>\ (the id must be a plain folder name). A note already written to its output folder stays. */
export async function deleteNoteDraft(d: Pick<NoteDraft, "id">): Promise<void> {
  if (!d.id || /[\/]|^\.+$/.test(d.id)) throw new Error("Refused: invalid draft id");
  const dir = await join(await notesRoot(), d.id);
  if (await exists(dir)) await remove(dir, { recursive: true });
}
