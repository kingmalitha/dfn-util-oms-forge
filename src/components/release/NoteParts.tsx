import { useEffect, useMemo, useState, type ReactNode } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { open as openUrl } from "@tauri-apps/plugin-shell";
import { ChevronDown, ChevronRight, ExternalLink, FolderOpen, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TablePager } from "@/components/ui/table-pager";
import { BUILTIN_TEMPLATE, loadLastInputs, noteAskFields } from "@/lib/noteGen";
import type { AskField } from "@/lib/noteMapping";
import { NOTE_TYPES, type NoteType } from "@/lib/releaseNote";
import { getActiveProfile, isIntegrationEnabled, profileByName, tierRole, type Settings } from "@/lib/settings";
import type { NoteRowsApi } from "@/lib/useNoteRows";
import { cn } from "@/lib/utils";

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const short = (h: string): string => h.slice(0, 7);

interface TableProps {
  n: NoteRowsApi;
  settings: Settings;
  /** Collect the commits again (the caller knows the ranges). */
  onCollect: () => void;
  /** Extra buttons next to "Collect again". */
  actions?: ReactNode;
}

/** The ticket table (JIRA id, type, title, impact, include) with the JIRA retry notice and the unparsed commits. */
export function NoteTable({ n, settings, onCollect, actions }: TableProps) {
  const { rows, unparsed, loading, jiraNote, paged } = n;
  const [showUnparsed, setShowUnparsed] = useState(false);
  const base = settings.jira.baseUrl.trim().replace(/\/+$/, "");
  const included = rows.filter((r) => r.include).length;
  return (
    <>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="field-label">Tickets ({included} of {rows.length} included)</div>
          {loading && <span className="text-muted-foreground text-xs">Collecting...</span>}
          <Button size="sm" variant="ghost" disabled={loading} onClick={onCollect}>
            <RefreshCw className={cn(loading && "animate-spin")} /> Collect again
          </Button>
          {actions}
        </div>
        {!isIntegrationEnabled(settings, "jira") ? (
          <div className="text-muted-foreground text-xs">JIRA integration disabled. The titles are the commit titles.</div>
        ) : (
          jiraNote && (
            <div className="text-warning flex flex-wrap items-center gap-2 text-xs">
              <span>JIRA is not available ({jiraNote}). The titles are the commit titles.</span>
              <Button size="sm" variant="outline" disabled={loading} onClick={() => void n.retryJira()}>
                Retry JIRA
              </Button>
            </div>
          )
        )}
        <div className="border">
          <div className="field-label grid grid-cols-[2rem_11rem_7rem_1fr_11rem_2rem] items-center gap-2 border-b px-2 py-1.5">
            <span />
            <span>JIRA ID</span>
            <span>Type</span>
            <span>Title</span>
            <span>Impact</span>
            <span />
          </div>
          {rows.length === 0 && <div className="text-muted-foreground px-3 py-3 text-xs">No tickets. Add a row, or change a tier's start commit.</div>}
          {paged.slice.map((r) => (
            <div key={r.id} className={cn("grid grid-cols-[2rem_11rem_7rem_1fr_11rem_2rem] items-center gap-2 border-b px-2 py-1 last:border-b-0", !r.include && "opacity-50")}>
              <input type="checkbox" className="accent-foreground size-3.5" checked={r.include} onChange={(e) => n.patchRow(r.id, { include: e.target.checked })} aria-label="Include in the release note" />
              <div className="flex items-center gap-1">
                <Input variant="box" value={r.key} onChange={(e) => n.patchRow(r.id, { key: e.target.value.trim().toUpperCase() })} className="font-mono text-xs" placeholder="NTPSFC-1234" aria-label="JIRA ID" />
                <Hint label={r.key ? `Open ${base}/browse/${r.key}` : "No JIRA ID"} wrap>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-6 shrink-0"
                    disabled={!r.key || !/^https:\/\//i.test(base)}
                    aria-label="Open in JIRA"
                    onClick={() => void openUrl(`${base}/browse/${r.key}`).catch((e) => n.setError(msg(e)))}
                  >
                    <ExternalLink className="size-3.5" />
                  </Button>
                </Hint>
              </div>
              <Select value={r.type} onValueChange={(v) => n.patchRow(r.id, { type: v as NoteType })}>
                <SelectTrigger className="h-7 w-full text-xs" aria-label="Type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NOTE_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="min-w-0">
                <Input variant="box" value={r.title} onChange={(e) => n.patchRow(r.id, { title: e.target.value, titleSource: "manual" })} className="text-xs" placeholder="Description" aria-label="Title" />
                <div className="field-label mt-0.5">
                  {r.titleSource === "jira" ? "JIRA summary" : r.titleSource === "commit" ? "Commit title" : "Edited"}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {r.impact.length === 0 ? (
                  <span className="field-label">-</span>
                ) : (
                  r.impact.map((t) => (
                    <span key={t} className="field-label border px-1.5 py-0.5">
                      {tierRole(t)}
                    </span>
                  ))
                )}
              </div>
              <Hint label="Remove row">
                <Button type="button" size="icon" variant="ghost" className="size-6" aria-label="Remove row" onClick={() => n.removeRow(r.id)}>
                  <Trash2 className="size-3.5" />
                </Button>
              </Hint>
            </div>
          ))}
          <TablePager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />
        </div>
        <Button size="sm" variant="outline" onClick={() => n.addRow()}>
          <Plus /> Add row
        </Button>
      </div>

      {unparsed.length > 0 && (
        <div className="space-y-2">
          <button type="button" className="flex items-center gap-1.5 text-xs" onClick={() => setShowUnparsed((v) => !v)} aria-expanded={showUnparsed}>
            {showUnparsed ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            <span className="field-label">Unparsed commits ({unparsed.length})</span>
          </button>
          {showUnparsed && (
            <ul className="space-y-1">
              {unparsed.map((u) => (
                <li key={`${u.tier}-${u.hash}`} className="flex min-w-0 items-center gap-2 text-xs">
                  <span className="w-20 shrink-0 font-semibold tracking-wider uppercase">{tierRole(u.tier)}</span>
                  <span className="text-muted-foreground shrink-0 font-mono">{short(u.hash)}</span>
                  <Hint label={`${u.subject} (${u.reason})`}>
                    <span className="min-w-0 flex-1 truncate">
                      {u.subject}
                    </span>
                  </Hint>
                  <span className="text-muted-foreground hidden shrink-0 md:inline">{u.reason}</span>
                  <Button size="sm" variant="outline" onClick={() => n.addFromUnparsed(u)}>
                    Add as row
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/**
 * The "ask when generating" fields of the workspace's template mapping and their answers. An answer starts as the one saved
 * with the note, else the last one given in this workspace, else the field's default.
 */
export function useNoteInputs(settings: Settings, profileName: string, saved?: Record<string, string>) {
  const note = (profileByName(settings, profileName) ?? getActiveProfile(settings)).release.note;
  const sig = useMemo(() => JSON.stringify([note.templatePath, note.mapping, note.variables]), [note]);
  const [fields, setFields] = useState<AskField[]>([]);
  const [values, setValues] = useState<Record<string, string>>(saved ?? {});
  useEffect(() => {
    let alive = true;
    void noteAskFields(settings, profileName).then((f) => {
      if (!alive) return;
      setFields(f);
      const last = loadLastInputs(profileName);
      setValues((cur) => Object.fromEntries(f.map((x) => [x.key, cur[x.key] ?? saved?.[x.key] ?? last[x.key] ?? x.default])));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, profileName]);
  return { fields, values, set: (key: string, v: string) => setValues((cur) => ({ ...cur, [key]: v })) };
}

/** Inputs for the template's "ask when generating" placeholders (nothing when the mapping has none). */
export function NoteInputsFields({ inputs }: { inputs: ReturnType<typeof useNoteInputs> }) {
  if (inputs.fields.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="field-label">Template inputs</div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {inputs.fields.map((f) => (
          <label key={f.key} className="flex min-w-0 flex-col gap-1.5">
            <span className="field-label">{f.prompt}</span>
            <Input value={inputs.values[f.key] ?? ""} onChange={(e) => inputs.set(f.key, e.target.value)} />
          </label>
        ))}
      </div>
    </div>
  );
}

/** Choose an earlier release note (.docx) to take the revision history from; null when cancelled. */
export async function pickHistoryFile(): Promise<string | null> {
  const r = await openDialog({ multiple: false, directory: false, filters: [{ name: "Word document", extensions: ["docx"] }] });
  return typeof r === "string" ? r : null;
}

interface GenerateProps {
  author: string;
  onAuthor: (v: string) => void;
  historyPath: string;
  onPickHistory: () => void;
  templateName: string;
  needHistory: boolean;
  busy: boolean;
  onNoHistory: () => void;
}

/** Author, earlier note and template of the Word document, and the "start a new history" notice. */
export function NoteGenerateFields({ author, onAuthor, historyPath, onPickHistory, templateName, needHistory, busy, onNoHistory }: GenerateProps) {
  return (
    <>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="field-label">Release author (revision history)</span>
          <Input value={author} onChange={(e) => onAuthor(e.target.value)} placeholder="Your name" />
        </label>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="field-label">Earlier note (revision history)</span>
          <div className="flex items-center gap-1.5">
            <Hint label={historyPath}>
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {historyPath || "Found automatically below the destination folder"}
              </span>
            </Hint>
            <Hint label="Choose earlier note">
              <Button type="button" size="icon" variant="outline" aria-label="Choose earlier note" onClick={onPickHistory}>
                <FolderOpen />
              </Button>
            </Hint>
          </div>
        </div>
      </div>
      <div className="text-muted-foreground text-xs">Template: {templateName === BUILTIN_TEMPLATE ? "built-in" : templateName}</div>
      {needHistory && (
        <div className="text-warning flex flex-wrap items-center gap-2 text-xs">
          <span>Pick the earlier release note, or start a new revision history.</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={onNoHistory}>
            Start a new history
          </Button>
        </div>
      )}
    </>
  );
}
