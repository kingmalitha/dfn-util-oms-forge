import { useRef, useState } from "react";
import { PAGE_SIZE, usePaged } from "@/components/ui/table-pager";
import { applySummaries, lookupSummaries } from "./noteGen";
import { findKey, mergeRows, newRowId, type Collected, type TicketRow, type UnparsedCommit } from "./releaseNote";
import type { Settings, TierKey } from "./settings";

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The editable ticket table of a release note, shared by the release wizard's RELEASE NOTE step and the standalone Release notes page:
 * collecting rows from commits (keeping edits), JIRA titles, row edits and paging.
 */
export function useNoteRows(settings: Settings, initial: { rows: TicketRow[]; unparsed: UnparsedCommit[] }) {
  const [rows, setRows] = useState<TicketRow[]>(initial.rows);
  const [unparsed, setUnparsed] = useState<UnparsedCommit[]>(initial.unparsed);
  const [counts, setCounts] = useState<Partial<Record<TierKey, number>>>({});
  const [gitErrors, setGitErrors] = useState<Partial<Record<TierKey, string>>>({});
  const [jiraNote, setJiraNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // Back to page 1 when a collection starts or ends; adding a row jumps to the last page, removing one clamps.
  const paged = usePaged(rows, loading);

  /** Collect commits into rows (keeping edits), then fill titles from JIRA. */
  const collect = async (load: () => Promise<{ collected: Collected; errors: Partial<Record<TierKey, string>> }>) => {
    setLoading(true);
    setError("");
    try {
      const { collected, errors } = await load();
      const { issues, error: jiraError } = await lookupSummaries(collected.rows.map((x) => x.key), settings);
      const filled = applySummaries(collected.rows, issues).rows;
      setJiraNote(jiraError ?? "");
      const merged = mergeRows(rowsRef.current, filled);
      const manualTitles = new Set(merged.filter((m) => m.manual).map((m) => m.commitTitle));
      setRows(merged);
      setUnparsed(collected.unparsed.filter((u) => !manualTitles.has(u.subject)));
      setCounts(collected.counts);
      setGitErrors(errors);
      setDirty(true);
    } catch (e) {
      setError(msg(e));
    } finally {
      setLoading(false);
    }
  };

  const retryJira = async () => {
    setLoading(true);
    const { issues, error: jiraError } = await lookupSummaries(rows.map((x) => x.key).filter(Boolean), settings);
    setJiraNote(jiraError ?? "");
    const r = applySummaries(rows, issues);
    setRows(r.rows);
    if (r.applied > 0) setDirty(true);
    setLoading(false);
  };

  const patchRow = (id: string, patch: Partial<TicketRow>) => {
    setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setDirty(true);
  };

  const addRow = (partial: Partial<TicketRow> = {}) => {
    setRows((all) => [...all, { id: newRowId(), include: true, key: "", type: "CHG", title: "", titleSource: "manual", impact: [], commitTitle: "", manual: true, ...partial }]);
    setDirty(true);
    paged.setPage(Math.floor(rows.length / PAGE_SIZE));
  };

  const removeRow = (id: string) => {
    setRows((all) => all.filter((x) => x.id !== id));
    setDirty(true);
  };

  const addFromUnparsed = (u: UnparsedCommit) => {
    addRow({ key: findKey(u.subject), title: u.subject, commitTitle: u.subject, impact: [u.tier] });
    setUnparsed((all) => all.filter((x) => x !== u));
  };

  return { rows, unparsed, counts, gitErrors, jiraNote, loading, dirty, setDirty, error, setError, paged, collect, retryJira, patchRow, addRow, removeRow, addFromUnparsed };
}

export type NoteRowsApi = ReturnType<typeof useNoteRows>;
