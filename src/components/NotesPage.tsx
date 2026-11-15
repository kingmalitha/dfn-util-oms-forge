import { useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, ArrowRight, Check, ClipboardCopy, FileText, FolderOpen, Plus, Save, ScrollText, Settings2, Trash2 } from "lucide-react";
import { FilePath, KV, Panel } from "@/components/release/parts";
import { NoteGenerateFields, NoteInputsFields, NoteTable, pickHistoryFile, short, useNoteInputs } from "@/components/release/NoteParts";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TablePager, usePaged } from "@/components/ui/table-pager";
import { logRecent } from "@/lib/git";
import { BUILTIN_TEMPLATE, NeedHistoryError, collectForProfile, findPreviousNote, generateDraftNote, labelFromNote, standaloneRange } from "@/lib/noteGen";
import { createNoteDir, deleteNoteDraft, listNoteDrafts, saveNoteDraft, type NoteDraft, type NoteRangeMode } from "@/lib/noteDraft";
import { showInExplorer } from "@/lib/openFolder";
import { readReleaseDefaults } from "@/lib/preflight";
import { previousRelease, safeName, type NoteRange, type ReleaseRecord } from "@/lib/release";
import { ticketsToText, type Commit } from "@/lib/releaseNote";
import { TIER_KEYS, getActiveProfile, profileByName, tierLabel, tierPath, tierRole, type Settings, type TierKey } from "@/lib/settings";
import { useNoteRows } from "@/lib/useNoteRows";
import { cn } from "@/lib/utils";

interface Props {
  settings: Settings;
  /** Saved releases (the previous release's label and HEADs come from them). */
  records: ReleaseRecord[];
  onSaveSettings: (patch: Partial<Settings>) => Promise<void>;
  /** Open Settings > Release (release note options). */
  onOpenSettings?: () => void;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const STEPS = ["SOURCE", "CHANGES", "LABEL", "GENERATE"];
const MODE_LABEL: Record<NoteRangeMode, string> = {
  rel: "Since the last REL commit",
  record: "Since the last release record",
  pick: "Since a commit I pick",
};
const dateText = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

interface EditorProps extends Props {
  draft: NoteDraft | null;
  onSaved: () => void;
  onBack: () => void;
}

/** The note editor: SOURCE (commit range per tier), CHANGES (ticket table), LABEL, GENERATE (Word document). */
function NoteEditor({ settings, records, onSaveSettings, draft, onSaved, onBack }: EditorProps) {
  const profile = (draft && profileByName(settings, draft.profile)) || getActiveProfile(settings);
  const cfg = profile.release;
  const n = useNoteRows(settings, { rows: draft?.tickets ?? [], unparsed: draft?.unparsed ?? [] });
  const [saved, setSaved] = useState<NoteDraft | null>(draft);
  const [step, setStepNow] = useState(draft ? 1 : 0);
  const [reached, setReached] = useState(draft ? 3 : 0);
  const [tierSel, setTierSel] = useState<TierKey[]>(draft?.tierSel ?? ["custom"]);
  const [modes, setModes] = useState<Partial<Record<TierKey, NoteRangeMode>>>(draft?.modes ?? {});
  const [picked, setPicked] = useState<Partial<Record<TierKey, Commit>>>(() => {
    const out: Partial<Record<TierKey, Commit>> = {};
    for (const k of TIER_KEYS) {
      const r = draft?.ranges[k];
      if (draft?.modes[k] === "pick" && r?.from) out[k] = { hash: r.from, date: 0, subject: r.fromSubject ?? "" };
    }
    return out;
  });
  const [recent, setRecent] = useState<Partial<Record<TierKey, Commit[]>>>({});
  const [ranges, setRanges] = useState<Partial<Record<TierKey, NoteRange>>>(draft?.ranges ?? {});
  const [scanned, setScanned] = useState(!!draft);
  const [label, setLabel] = useState(draft?.label ?? "");
  const [labelEdited, setLabelEdited] = useState(!!draft);
  const [lastLabel, setLastLabel] = useState(draft?.lastLabel ?? "");
  const [lastEdited, setLastEdited] = useState(!!draft);
  const [author, setAuthor] = useState(settings.releaseAuthor);
  const [historyPath, setHistoryPath] = useState(draft?.historySource ?? "");
  const [needHistory, setNeedHistory] = useState(false);
  const [outDir, setOutDir] = useState(draft?.outDir ?? "");
  const [outEdited, setOutEdited] = useState(!!draft?.outDir);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const [leaveAsk, setLeaveAsk] = useState(false);
  const labelEditedRef = useRef(labelEdited);
  labelEditedRef.current = labelEdited;
  const { error, setError } = n;
  const inputs = useNoteInputs(settings, profile.name, draft?.inputs);

  const modeOf = (k: TierKey): NoteRangeMode => modes[k] ?? "rel";

  // Label prefilled from the label template (POM property tokens), unless typed or loaded from a draft.
  useEffect(() => {
    if (labelEditedRef.current) return;
    let alive = true;
    void readReleaseDefaults(settings).then(
      (d) => alive && !labelEditedRef.current && d.label && setLabel(d.label),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [settings]);

  // Last label: the previous release record, else the "Release Label Number" of the newest earlier note below the destination.
  useEffect(() => {
    if (lastEdited) return;
    let alive = true;
    void (async () => {
      let l = previousRelease(records, profile.name)?.label ?? "";
      if (!l && cfg.destination.trim()) {
        const note = await findPreviousNote(cfg.destination, "").catch(() => null);
        l = note ? await labelFromNote(note) : "";
      }
      if (alive && l) setLastLabel(l);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records.length, profile.name, cfg.destination, lastEdited]);

  // Output folder: <release destination>\<label> until the user picks one.
  useEffect(() => {
    if (outEdited) return;
    const dest = cfg.destination.trim().replace(/[\\/]+$/, "");
    setOutDir(dest && label.trim() ? `${dest}\\${safeName(label.trim())}` : "");
  }, [outEdited, cfg.destination, label]);

  const setStep = (i: number) => {
    setStepNow(i);
    setReached((r) => Math.max(r, i));
  };

  const toggleTier = (k: TierKey, on: boolean) => setTierSel((cur) => TIER_KEYS.filter((x) => (x === k ? on : cur.includes(x))));

  const setMode = async (k: TierKey, m: NoteRangeMode) => {
    setModes((cur) => ({ ...cur, [k]: m }));
    if (m !== "pick" || recent[k]) return;
    try {
      const list = await logRecent(tierPath(profile, k));
      setRecent((r) => ({ ...r, [k]: list }));
    } catch (e) {
      setError(`${tierRole(k)}: ${msg(e)}`);
    }
  };

  /** Resolve the range of every chosen tier, count and parse its commits (read-only git, then JIRA titles). */
  const scan = async () => {
    setError("");
    const next: Partial<Record<TierKey, NoteRange>> = {};
    for (const k of tierSel) next[k] = await standaloneRange(profile, k, modeOf(k), records, picked[k]);
    setRanges(next);
    setScanned(true);
    await n.collect(() => collectForProfile(profile, next));
  };

  const persist = async (): Promise<NoteDraft> => {
    const now = Date.now();
    const base: NoteDraft =
      saved ??
      ({
        ...(await createNoteDir(label.trim(), now)),
        profile: profile.name,
        label: "",
        lastLabel: "",
        createdAt: now,
        updatedAt: now,
        tierSel,
        modes,
        ranges,
        tickets: [],
        unparsed: [],
      } as NoteDraft);
    const next: NoteDraft = {
      ...base,
      profile: profile.name,
      label: label.trim(),
      lastLabel: lastLabel.trim(),
      updatedAt: now,
      tierSel,
      modes,
      ranges,
      tickets: n.rows,
      unparsed: n.unparsed,
      historySource: historyPath.trim() || base.historySource,
      outDir: outDir.trim() || base.outDir,
    };
    await saveNoteDraft(next);
    setSaved(next);
    n.setDirty(false);
    onSaved();
    return next;
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await persist();
      setInfo("Draft saved");
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = (markdown: boolean) => {
    void navigator.clipboard.writeText(ticketsToText(n.rows, markdown)).then(
      () => setInfo(markdown ? "Copied as markdown" : "Copied as text"),
      (e) => setError(msg(e)),
    );
  };

  const pickHistory = async () => {
    const r = await pickHistoryFile();
    if (!r) return;
    setHistoryPath(r);
    setNeedHistory(false);
    if (!lastLabel.trim()) {
      const l = await labelFromNote(r);
      if (l) setInfo(`The earlier note's Release Label Number is ${l}.`);
    }
  };

  const pickOutDir = async () => {
    // A folder chosen in the dialog is granted write access by the app.
    const r = await openDialog({ multiple: false, directory: true, defaultPath: outDir || cfg.destination || undefined });
    if (typeof r === "string") {
      setOutDir(r);
      setOutEdited(true);
    }
  };

  const generate = async (noHistory = false) => {
    const who = author.trim();
    if (!who) {
      setError("Enter the release author first: it goes into the revision history.");
      return;
    }
    if (!label.trim()) {
      setError("Enter the release label first.");
      return;
    }
    if (!outDir.trim()) {
      setError("Choose the folder the note is written to.");
      return;
    }
    setBusy(true);
    setError("");
    setInfo("");
    try {
      if (who !== settings.releaseAuthor.trim()) await onSaveSettings({ releaseAuthor: who });
      const d = await persist();
      const next = await generateDraftNote(d, { ...settings, releaseAuthor: who }, outDir, { historyPath, noHistory, inputs: inputs.values });
      setSaved(next);
      onSaved();
      setNeedHistory(false);
      setInfo("Release note written");
    } catch (e) {
      if (e instanceof NeedHistoryError) setNeedHistory(true);
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const nextDisabled = step === 0 ? !scanned || n.loading || tierSel.length === 0 : step === 2 ? !label.trim() : false;
  const included = n.rows.filter((r) => r.include).length;
  const templateName = cfg.note.templatePath.trim() || BUILTIN_TEMPLATE;

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => (n.dirty ? setLeaveAsk(true) : onBack())}>
          <ArrowLeft /> Release notes
        </Button>
        <h2 className="panel-title">{saved ? `Release note: ${saved.label || "draft"}` : "New release note"}</h2>
        <span className="text-muted-foreground text-xs">{profile.name || "(unnamed)"}</span>
      </div>

      <ol className="bg-card flex items-center border px-5 py-3" aria-label="Release note steps">
        {STEPS.map((name, i) => {
          const active = i === step;
          const done = i < step;
          const ok = i <= reached;
          return (
            <li key={name} className="flex items-center last:flex-none sm:flex-1 last:sm:flex-none">
              <button
                type="button"
                disabled={!ok || active}
                aria-current={active ? "step" : undefined}
                onClick={() => setStep(i)}
                className={cn("flex items-center gap-2 text-left disabled:cursor-default", !ok && !active && "opacity-40")}
              >
                <span
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center border text-xs font-semibold tabular-nums",
                    active && "bg-foreground text-background border-foreground",
                    !active && done && "border-foreground/60",
                  )}
                >
                  {done && !active ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className={cn("field-label", active ? "text-foreground" : "text-muted-foreground")}>{name}</span>
              </button>
              {i < STEPS.length - 1 && <span className={cn("mx-3 hidden h-px flex-1 sm:block", i < reached ? "bg-foreground/60" : "bg-border")} aria-hidden />}
            </li>
          );
        })}
      </ol>

      {step === 0 && (
        <Panel
          title="Source"
          action={
            <Button size="sm" disabled={n.loading || tierSel.length === 0} onClick={() => void scan()}>
              {n.loading ? "Scanning..." : scanned ? "Scan again" : "Scan commits"}
            </Button>
          }
        >
          <div className="space-y-3 text-xs">
            <p className="text-muted-foreground">
              Workspace {profile.name || "(unnamed)"}. The range ends at the tier's current HEAD. Git is read only.
            </p>
            {TIER_KEYS.map((k) => {
              const on = tierSel.includes(k);
              const r = ranges[k];
              const c = n.counts[k];
              return (
                <div key={k} className="space-y-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <input type="checkbox" className="accent-foreground size-3.5" checked={on} onChange={(e) => toggleTier(k, e.target.checked)} aria-label={`Scan ${tierRole(k)}`} />
                    <span className="w-20 shrink-0 font-semibold tracking-wider uppercase">{tierRole(k)}</span>
                    <span className="text-muted-foreground w-28 shrink-0 truncate">{tierLabel(profile, k)}</span>
                    {on && (
                      <Select value={modeOf(k)} onValueChange={(v) => void setMode(k, v as NoteRangeMode)}>
                        <SelectTrigger className="h-7 w-60 text-xs" aria-label={`${tierRole(k)} start`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(Object.keys(MODE_LABEL) as NoteRangeMode[]).map((m) => (
                            <SelectItem key={m} value={m}>
                              {MODE_LABEL[m]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {on && modeOf(k) === "pick" && (
                      <Select value={picked[k]?.hash} onValueChange={(h) => setPicked((p) => ({ ...p, [k]: recent[k]?.find((x) => x.hash === h) }))}>
                        <SelectTrigger className="w-full max-w-xl font-mono text-xs" aria-label={`${tierRole(k)} start commit`}>
                          <SelectValue placeholder={recent[k] ? "Choose the commit the note starts after" : "Loading commits..."} />
                        </SelectTrigger>
                        <SelectContent>
                          {(recent[k] ?? []).map((x) => (
                            <SelectItem key={x.hash} value={x.hash} className="font-mono text-xs">
                              {short(x.hash)} · {x.date ? new Date(x.date).toISOString().slice(0, 10) : "?"} · {x.subject.slice(0, 90)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  {on && scanned && (
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 pl-[1.625rem]">
                      {r?.from ? (
                        <Hint label={`${r.from} ${r.fromSubject ?? ""}`}>
                          <span className="min-w-0 truncate font-mono">
                            after {short(r.from)}
                            {r.fromSubject ? ` · ${r.fromSubject}` : ""}
                          </span>
                        </Hint>
                      ) : (
                        <span className="text-warning">No start commit found for this choice: pick a commit instead</span>
                      )}
                      {c !== undefined && r?.from && <span className="text-muted-foreground tabular-nums">{c === 0 ? "No commits" : `${c} commit${c === 1 ? "" : "s"}`}</span>}
                      {n.gitErrors[k] && <span className="text-danger">{n.gitErrors[k]}</span>}
                    </div>
                  )}
                </div>
              );
            })}
            {scanned && !n.loading && <p className="text-muted-foreground">{n.rows.length} ticket rows and {n.unparsed.length} unparsed commits found.</p>}
          </div>
        </Panel>
      )}

      {step === 1 && (
        <Panel title="Changes">
          <div className="space-y-5">
            <NoteTable
              n={n}
              settings={settings}
              onCollect={() => void scan()}
              actions={
                <>
                  <Button size="sm" variant="ghost" onClick={() => copy(false)}>
                    <ClipboardCopy /> Copy as text
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => copy(true)}>
                    <ClipboardCopy /> Copy as markdown
                  </Button>
                </>
              }
            />
          </div>
        </Panel>
      )}

      {step === 2 && (
        <Panel title="Label and version">
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="field-label">Release label</span>
                <Input
                  value={label}
                  onChange={(e) => {
                    setLabel(e.target.value);
                    setLabelEdited(true);
                  }}
                  className="font-mono text-xs"
                  placeholder="e.g. DFNNTPOMS_SA_SFC_X_3.090.00.0"
                />
                <span className="text-muted-foreground text-xs">Prefilled from the label template (POM properties); editable. It names the note file and its folder.</span>
              </label>
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="field-label">Last release label</span>
                <Input
                  value={lastLabel}
                  onChange={(e) => {
                    setLastLabel(e.target.value);
                    setLastEdited(true);
                  }}
                  className="font-mono text-xs"
                  placeholder="The previous release's label"
                />
                <span className="text-muted-foreground text-xs">From the previous release record or the newest earlier note; editable.</span>
              </label>
            </div>
            <KV label="Revision author">{author.trim() || <span className="text-warning">not set: enter it on the next step</span>}</KV>
            <KV label="Tickets">
              {included} of {n.rows.length} included
            </KV>
          </div>
        </Panel>
      )}

      {step === 3 && (
        <Panel title="Generate">
          <div className="space-y-4">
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
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Write the note to</span>
              <div className="flex items-center gap-1.5">
                <Hint label={outDir}>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">
                    {outDir ? `${outDir}\\${safeName(label.trim() || "label")}.docx` : "Choose a folder (no release destination is set)"}
                  </span>
                </Hint>
                <Hint label="Choose output folder">
                  <Button type="button" size="icon" variant="outline" aria-label="Choose output folder" onClick={() => void pickOutDir()}>
                    <FolderOpen />
                  </Button>
                </Hint>
                {outEdited && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setOutEdited(false)}>
                    Use destination
                  </Button>
                )}
              </div>
              <span className="text-muted-foreground text-xs">Default: the release destination folder, then the label. A folder you choose here is granted write access.</span>
            </div>
            <NoteInputsFields inputs={inputs} />
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy || n.loading} onClick={() => void generate()}>
                <FileText /> Generate release note
              </Button>
              <Button variant="ghost" onClick={() => copy(false)}>
                <ClipboardCopy /> Copy as text
              </Button>
              <Button variant="ghost" onClick={() => copy(true)}>
                <ClipboardCopy /> Copy as markdown
              </Button>
            </div>
            {saved?.notePath && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <FilePath label="Release note" path={saved.notePath} />
                </div>
                <Button size="sm" variant="outline" onClick={() => void showInExplorer(saved.notePath!).catch((e) => setError(msg(e)))}>
                  <FolderOpen /> Open folder
                </Button>
              </div>
            )}
          </div>
        </Panel>
      )}

      <div className="bg-card flex flex-wrap items-center gap-3 border px-5 py-3">
        <Button variant="outline" disabled={step === 0} onClick={() => setStep(step - 1)}>
          <ArrowLeft /> Back
        </Button>
        <Hint label={label.trim() ? undefined : "Enter a label first (step 3)"}>
          <Button variant="outline" disabled={busy || n.loading || !label.trim()} onClick={() => void save()}>
            <Save /> Save draft
          </Button>
        </Hint>
        {n.dirty && <span className="text-warning text-[10px] font-semibold tracking-widest uppercase">Unsaved changes</span>}
        {info && <span className="text-success text-xs">{info}</span>}
        {error && (
          <span role="alert" className="text-danger text-xs break-words">
            {error}
          </span>
        )}
        {step < 3 && (
          <Button className="ml-auto" disabled={nextDisabled} onClick={() => setStep(step + 1)}>
            Next <ArrowRight />
          </Button>
        )}
      </div>

      <Dialog open={leaveAsk} onOpenChange={setLeaveAsk}>
        <DialogContent className="max-w-md" showClose={false}>
          <DialogHeader>
            <DialogTitle>Leave without saving?</DialogTitle>
            <DialogDescription>This release note has unsaved changes. If you leave now they are lost.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeaveAsk(false)}>
              Keep editing
            </Button>
            <Button variant="destructive" onClick={onBack}>
              Leave
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Release notes without a release run: earlier drafts and generated notes, and the editor for a new or reopened one. */
export function NotesPage(props: Props) {
  const [drafts, setDrafts] = useState<NoteDraft[]>([]);
  const [loaded, setLoaded] = useState(false);
  // `null`: the list. `n` makes every open a fresh editor, even for the same draft.
  const [open, setOpen] = useState<{ draft: NoteDraft | null; n: number } | null>(null);
  const [count, setCount] = useState(0);
  const [delAsk, setDelAsk] = useState<NoteDraft | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState("");
  const paged = usePaged(drafts);

  const reload = () => {
    listNoteDrafts().then(
      (l) => {
        setDrafts(l);
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  };
  useEffect(reload, []);

  const doDelete = async () => {
    if (!delAsk) return;
    setDelBusy(true);
    setDelError("");
    try {
      await deleteNoteDraft(delAsk);
      setDelAsk(null);
      reload();
    } catch (e) {
      setDelError(msg(e));
    } finally {
      setDelBusy(false);
    }
  };

  const profileId = getActiveProfile(props.settings).id;
  const openEditor = (draft: NoteDraft | null) => {
    setCount((c) => c + 1);
    setOpen({ draft, n: count + 1 });
  };

  if (open) {
    return <NoteEditor key={`${open.draft?.id ?? "new"}-${open.n}-${open.draft ? "" : profileId}`} {...props} draft={open.draft} onSaved={reload} onBack={() => setOpen(null)} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="Release notes"
        action={
          <>
            {props.onOpenSettings && (
              <Button size="sm" variant="outline" onClick={props.onOpenSettings}>
                <Settings2 /> Settings
              </Button>
            )}
            <Button size="sm" onClick={() => openEditor(null)}>
              <Plus /> NEW RELEASE NOTE
            </Button>
          </>
        }
      >
        {loaded && drafts.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ScrollText />
              </EmptyMedia>
              <EmptyTitle>No release notes yet</EmptyTitle>
              <EmptyDescription>Create one from your git commits, without running a release. Saved drafts and generated notes are listed here.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => openEditor(null)}>
                <Plus /> NEW RELEASE NOTE
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <div className="border">
            {paged.slice.map((d) => (
              <div key={d.id} className="grid grid-cols-[minmax(10rem,2fr)_8rem_9rem_6rem_minmax(8rem,2fr)_8rem] items-center gap-3 border-b px-3 py-2 text-xs last:border-b-0">
                <Hint label={d.label}>
                  <span className="min-w-0 truncate font-mono">
                    {d.label || "(no label)"}
                  </span>
                </Hint>
                <span className="text-muted-foreground truncate">{d.profile}</span>
                <span className="text-muted-foreground tabular-nums">{dateText(d.updatedAt)}</span>
                <span className="text-muted-foreground tabular-nums">{d.tickets.filter((t) => t.include).length} tickets</span>
                <Hint label={d.notePath}>
                  <span className={cn("min-w-0 truncate font-mono", d.notePath ? "" : "text-muted-foreground")}>
                    {d.notePath ?? "Draft: not generated"}
                  </span>
                </Hint>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => openEditor(d)}>
                    Open
                  </Button>
                  <Hint label="Delete draft">
                    <Button size="icon" variant="ghost" aria-label={`Delete draft ${d.label || d.id}`} onClick={() => { setDelError(""); setDelAsk(d); }}>
                      <Trash2 />
                    </Button>
                  </Hint>
                </div>
              </div>
            ))}
            <TablePager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />
          </div>
        )}
      </Panel>

      <Dialog open={!!delAsk} onOpenChange={(o) => !delBusy && !o && setDelAsk(null)}>
        <DialogContent className="max-w-md" showClose={false}>
          <DialogHeader>
            <DialogTitle>Delete draft?</DialogTitle>
            <DialogDescription>
              The draft {delAsk?.label || delAsk?.id} and its app-data copy are removed. {delAsk?.notePath ? "The note already written to its output folder is not touched. " : ""}This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {delError && (
            <p role="alert" className="text-danger text-xs break-words">
              {delError}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={delBusy} onClick={() => setDelAsk(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={delBusy} onClick={() => void doDelete()}>
              <Trash2 /> {delBusy ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
