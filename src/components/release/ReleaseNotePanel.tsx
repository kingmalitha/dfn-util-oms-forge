import { useEffect, useRef, useState } from "react";
import { FileText, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { logRecent } from "@/lib/git";
import { NeedHistoryError, BUILTIN_TEMPLATE, collectForRelease, defaultRanges, generateNote, labelFromNote } from "@/lib/noteGen";
import type { Commit } from "@/lib/releaseNote";
import type { NoteRange, ReleaseRecord } from "@/lib/release";
import { TIER_KEYS, getActiveProfile, profileByName, tierLabel, tierPath, tierRole, type Settings, type TierKey } from "@/lib/settings";
import { useNoteRows } from "@/lib/useNoteRows";
import type { ReleaseApi } from "@/lib/useRelease";
import { FilePath, Panel } from "./parts";
import { NoteGenerateFields, NoteInputsFields, NoteTable, pickHistoryFile, short, useNoteInputs } from "./NoteParts";
import { Hint } from "@/components/Hint";

interface Props {
  settings: Settings;
  rel: ReleaseApi;
  rec: ReleaseRecord;
  onSaveSettings: (patch: Partial<Settings>) => Promise<void>;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The release note: commit ranges, the editable ticket table, and the Word document. */
export function ReleaseNotePanel({ settings, rel, rec, onSaveSettings }: Props) {
  const profile = profileByName(settings, rec.profile) ?? getActiveProfile(settings);
  const n = useNoteRows(settings, { rows: rec.tickets ?? [], unparsed: rec.unparsed ?? [] });
  const { rows, unparsed, loading, dirty, error, setError } = n;
  const [ranges, setRanges] = useState<Partial<Record<TierKey, NoteRange>>>(rec.ranges ?? {});
  const [picking, setPicking] = useState<TierKey | null>(null);
  const [recent, setRecent] = useState<Partial<Record<TierKey, Commit[]>>>({});
  const [historyPath, setHistoryPath] = useState(rec.historySource ?? "");
  const [needHistory, setNeedHistory] = useState(false);
  const [author, setAuthor] = useState(settings.releaseAuthor);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const inputs = useNoteInputs(settings, rec.profile, rec.noteInputs);
  const started = useRef(false);

  /** Collect the commits of the given ranges into rows (keeping edits), then fill titles from JIRA. */
  const collect = (r: Partial<Record<TierKey, NoteRange>>) => n.collect(() => collectForRelease(rec, settings, r));

  // First display of a release without a saved table: pick the ranges and collect (read-only git, then JIRA).
  useEffect(() => {
    if (started.current || rec.tickets !== undefined) return;
    started.current = true;
    void (async () => {
      const r = rec.ranges ?? (await defaultRanges(rec, rel.records, settings));
      setRanges(r);
      await collect(r);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickStart = async (tier: TierKey) => {
    setPicking(tier);
    if (recent[tier]) return;
    try {
      const list = await logRecent(tierPath(profile, tier));
      setRecent((r) => ({ ...r, [tier]: list }));
    } catch (e) {
      setError(`${tierRole(tier)}: ${msg(e)}`);
    }
  };

  const chooseStart = (tier: TierKey, c: Commit) => {
    const next = { ...ranges, [tier]: { from: c.hash, fromSubject: c.subject, source: "manual" as const } };
    setRanges(next);
    setPicking(null);
    void collect(next);
  };

  const persist = async (): Promise<ReleaseRecord> => {
    const next: ReleaseRecord = { ...rec, tickets: rows, ranges, unparsed };
    await rel.update(next);
    n.setDirty(false);
    return next;
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await persist();
      setInfo("Saved");
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const pickHistory = async () => {
    const r = await pickHistoryFile();
    if (r) {
      setHistoryPath(r);
      setNeedHistory(false);
      if (!rec.lastLabel) {
        const l = await labelFromNote(r);
        if (l) setInfo(`The earlier note's Release Label Number is ${l}.`);
      }
    }
  };

  const generate = async (noHistory = false) => {
    const who = author.trim();
    if (!who) {
      setError("Enter the release author first: it goes into the revision history.");
      return;
    }
    setBusy(true);
    setError("");
    setInfo("");
    try {
      if (who !== settings.releaseAuthor.trim()) await onSaveSettings({ releaseAuthor: who });
      const saved = await persist();
      const next = await generateNote(saved, { ...settings, releaseAuthor: who }, { historyPath, noHistory, inputs: inputs.values });
      await rel.update(next);
      setNeedHistory(false);
      setInfo("Release note written");
    } catch (e) {
      if (e instanceof NeedHistoryError) setNeedHistory(true);
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const templateName = profile.release.note.templatePath.trim() || BUILTIN_TEMPLATE;

  return (
    <Panel
      title="Release note"
      action={
        <>
          {dirty && <span className="text-warning text-[10px] font-semibold tracking-widest uppercase">Unsaved changes</span>}
          <Button size="sm" variant="outline" disabled={busy || loading || !dirty} onClick={() => void save()}>
            <Save /> Save
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="space-y-2">
          <div className="field-label">Commit range per tier</div>
          {TIER_KEYS.map((k) => {
            const r = ranges[k];
            const c = n.counts[k];
            return (
              <div key={k} className="space-y-1.5">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="w-20 shrink-0 font-semibold tracking-wider uppercase">{tierRole(k)}</span>
                  <span className="text-muted-foreground w-28 shrink-0 truncate">{tierLabel(profile, k)}</span>
                  {r?.from ? (
                    <Hint label={`${r.from} ${r.fromSubject ?? ""}`}>
                      <span className="min-w-0 truncate font-mono">
                        after {short(r.from)}
                        {r.fromSubject ? ` · ${r.fromSubject}` : ""}
                        <span className="text-muted-foreground"> ({r.source === "record" ? "previous release" : r.source === "rel" ? "last REL commit" : "picked"})</span>
                      </span>
                    </Hint>
                  ) : (
                    <span className="text-warning">No start commit found: pick one</span>
                  )}
                  {c !== undefined && r?.from && <span className="text-muted-foreground tabular-nums">{c === 0 ? "No changes" : `${c} commit${c === 1 ? "" : "s"}`}</span>}
                  {n.gitErrors[k] && <span className="text-danger">{n.gitErrors[k]}</span>}
                  <Button size="sm" variant="ghost" className="ml-auto" disabled={loading} onClick={() => void pickStart(k)}>
                    Change start
                  </Button>
                </div>
                {picking === k && (
                  <div className="flex items-center gap-2 pl-20">
                    <Select onValueChange={(h) => chooseStart(k, recent[k]!.find((x) => x.hash === h)!)}>
                      <SelectTrigger className="w-full max-w-3xl font-mono text-xs" aria-label={`${tierRole(k)} start commit`}>
                        <SelectValue placeholder={recent[k] ? "Choose the commit the release note starts after" : "Loading commits..."} />
                      </SelectTrigger>
                      <SelectContent>
                        {(recent[k] ?? []).map((x) => (
                          <SelectItem key={x.hash} value={x.hash} className="font-mono text-xs">
                            {short(x.hash)} · {x.date ? new Date(x.date).toISOString().slice(0, 10) : "?"} · {x.subject.slice(0, 90)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="ghost" onClick={() => setPicking(null)}>
                      Cancel
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <NoteTable n={n} settings={settings} onCollect={() => void collect(ranges)} />

        <div className="space-y-3 border-t pt-4">
          <div className="field-label">Generate</div>
          <NoteGenerateFields
            author={author}
            onAuthor={setAuthor}
            historyPath={historyPath}
            onPickHistory={() => void pickHistory()}
            templateName={templateName}
            needHistory={needHistory}
            busy={busy}
            onNoHistory={() => void generate(true)}
          />
          <NoteInputsFields inputs={inputs} />
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy || loading} onClick={() => void generate()}>
              <FileText /> Generate release note
            </Button>
            {info && <span className="text-success text-xs">{info}</span>}
            {error && (
              <span role="alert" className="text-danger text-xs break-words">
                {error}
              </span>
            )}
          </div>
          {rec.notePath && (
            <FilePath label="Release note" path={rec.notePath} />
          )}
        </div>
      </div>
    </Panel>
  );
}
