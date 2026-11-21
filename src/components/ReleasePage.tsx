import { useEffect, useState } from "react";
import { ArrowLeft, GitBranch, Hammer, Settings2, Plus, Rocket, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { TablePager, usePaged } from "@/components/ui/table-pager";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CreateRelease } from "@/components/release/CreateRelease";
import { KV, OUTCOME, Panel, TYPE_LABEL, releaseDuration } from "@/components/release/parts";
import { ReleaseNotePanel } from "@/components/release/ReleaseNotePanel";
import { RunSections } from "@/components/release/RunSections";
import { isFinished, type ReleaseRecord } from "@/lib/release";
import { TIER_KEYS, tierRole, type ReleaseType, type Settings, type TierKey } from "@/lib/settings";
import type { ReleaseApi } from "@/lib/useRelease";
import { cn } from "@/lib/utils";
import type { LogStore } from "@/lib/logstore";
import { Hint } from "@/components/Hint";

interface Props {
  settings: Settings;
  rel: ReleaseApi;
  running: boolean;
  store: LogStore;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  /** Open Settings on the Release tab. */
  onEdit: () => void;
  /** Open Settings on the Git tab. */
  onGitSettings: () => void;
  onStop: () => void;
  onSaveSettings: (patch: Partial<Settings>) => Promise<void>;
  /** From the command palette: open the New release dialog or the resume confirmation. `n` changes on every request. */
  intent?: { kind: "start" | "resume"; n: number };
}

/** The last palette request handled (the page remounts on every visit, the request stays set in App). */
let handledIntent = 0;

type View = { kind: "list" } | { kind: "create"; type: ReleaseType } | { kind: "detail"; id: string };

const COLUMNS = "grid-cols-[minmax(12rem,2.2fr)_5rem_9.5rem_11rem_6rem_minmax(8rem,1.2fr)_minmax(10rem,1.6fr)]";

/** The branch(es) of a release: one name when all tiers share it, else per tier. */
function branchText(rec: ReleaseRecord): string {
  const parts = TIER_KEYS.flatMap((k) => (rec.tiers[k] ? [[k, rec.tiers[k]!.branch || "(detached)"] as const] : []));
  if (parts.length === 0) return "-";
  const distinct = new Set(parts.map(([, b]) => b));
  return distinct.size === 1 ? parts[0][1] : parts.map(([k, b]) => `${tierRole(k)}: ${b}`).join(", ");
}

const TYPE_OPTIONS: { type: ReleaseType; title: string; icon: typeof Hammer; text: string }[] = [
  { type: "main", title: "MAIN RELEASE", icon: Hammer, text: "A regular release built from each tier's main release branch." },
  { type: "hotfix", title: "HOTFIX RELEASE", icon: Zap, text: "A fix release built from a hotfix branch that you pick for each tier." },
];

/** Release: the list of earlier releases, a release's detail, and the Create release view. */
export function ReleasePage({ settings, rel, running, store, tierKeys, tierLabels, onEdit, onGitSettings, onStop, onSaveSettings, intent }: Props) {
  const { live, record, records } = rel;
  const [view, setView] = useState<View>(() => (live && record ? { kind: "detail", id: record.id } : { kind: "list" }));
  const [newOpen, setNewOpen] = useState(false);
  const [resumeRequest, setResumeRequest] = useState(0);
  const [now, setNow] = useState(Date.now());
  const paged = usePaged(records, records.length);

  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live]);

  // Palette requests.
  useEffect(() => {
    if (!intent || intent.n === handledIntent) return;
    handledIntent = intent.n;
    if (intent.kind === "start") {
      if (!running && !live) setNewOpen(true);
      return;
    }
    const r = rel.resumable;
    if (!r) return;
    rel.open(r.id);
    setView({ kind: "detail", id: r.id });
    setResumeRequest((x) => x + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent?.n]);

  const openRow = (id: string) => {
    if (!(live && record?.id === id)) rel.open(id);
    setView({ kind: "detail", id });
  };

  if (view.kind === "create") {
    return (
      <CreateRelease
        settings={settings}
        rel={rel}
        running={running}
        store={store}
        tierKeys={tierKeys}
        tierLabels={tierLabels}
        type={view.type}
        onType={(t) => setView({ kind: "create", type: t })}
        onBack={() => setView({ kind: "list" })}
        onEdit={onEdit}
        onGitSettings={onGitSettings}
        onStop={onStop}
        onSaveSettings={onSaveSettings}
      />
    );
  }

  if (view.kind === "detail") {
    const rec = record?.id === view.id ? record : null;
    return (
      <div className="flex min-h-0 flex-col gap-4">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => setView({ kind: "list" })}>
            <ArrowLeft /> Releases
          </Button>
          <h1 className="panel-title">{rec?.label ?? "Release"}</h1>
        </div>
        {!rec ? (
          <Panel title="Release">
            <span className="text-muted-foreground text-xs">This release could not be loaded.</span>
          </Panel>
        ) : (
          <>
            <Panel title="Release">
              <div className="grid grid-cols-1 gap-x-8 gap-y-2 md:grid-cols-2">
                <KV label="Label">
                  <span className="font-mono">{rec.label}</span>
                </KV>
                <KV label="Type">{TYPE_LABEL[rec.type]}</KV>
                <KV label="Status">
                  <span className={cn("font-semibold tracking-widest uppercase", OUTCOME[rec.status].tone)}>{OUTCOME[rec.status].label}</span>
                </KV>
                <KV label="Started">{new Date(rec.startedAt).toLocaleString()}</KV>
                <KV label="Duration">{releaseDuration(rec, now)}</KV>
                <KV label="Version">
                  <span className="font-mono">{rec.version}</span>
                </KV>
                <KV label="Last label">
                  <span className="font-mono">{rec.lastLabel || "-"}</span>
                </KV>
                <KV label="Profile">{rec.profile}</KV>
                {TIER_KEYS.map((k) => {
                  const t = rec.tiers[k];
                  return t ? (
                    <KV key={k} label={tierRole(k)}>
                      <span className="flex items-center gap-1.5 font-mono">
                        <GitBranch className="text-muted-foreground size-3.5 shrink-0" />
                        {t.branch || "(detached)"}
                        {t.hash ? <span className="text-muted-foreground"> @ {t.hash}</span> : null}
                      </span>
                    </KV>
                  ) : null;
                })}
                <KV label="Artifact">
                  <span className="font-mono">{rec.artifact?.deliveredName ?? "-"}</span>
                </KV>
              </div>
            </Panel>
            <RunSections rel={rel} record={rec} live={live} running={running} store={store} tierKeys={tierKeys} tierLabels={tierLabels} onStop={onStop} resumeRequest={resumeRequest} settings={settings} />
            {!live && isFinished(rec.status) && <ReleaseNotePanel key={rec.id} settings={settings} rel={rel} rec={rec} onSaveSettings={onSaveSettings} />}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <Panel
        title="Releases"
        action={
          <>
            <Button size="sm" variant="outline" onClick={onEdit}>
              <Settings2 /> Settings
            </Button>
            <Hint label={running || live ? "A build or release is running" : undefined}>
              <Button size="sm" disabled={running || live} onClick={() => setNewOpen(true)}>
                <Plus /> NEW RELEASE
              </Button>
            </Hint>
          </>
        }
      >
        {records.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Rocket />
              </EmptyMedia>
              <EmptyTitle>No releases yet</EmptyTitle>
              <EmptyDescription>Releases you create appear here, with their status and artifact.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Hint label={running || live ? "A build or release is running" : undefined}>
                <Button disabled={running || live} onClick={() => setNewOpen(true)}>
                  <Plus /> NEW RELEASE
                </Button>
              </Hint>
            </EmptyContent>
          </Empty>
        ) : (
          <div className="border">
            <div className={cn("field-label grid items-center gap-3 border-b px-3 py-2", COLUMNS)}>
              <span>Release</span>
              <span>Type</span>
              <span>Date</span>
              <span>Status</span>
              <span>Duration</span>
              <span>Branch</span>
              <span>Artifact</span>
            </div>
            {paged.slice.map((r) => {
              const o = OUTCOME[live && r.id === record?.id && r.status === "running" ? "running" : r.status];
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => openRow(r.id)}
                  className={cn("hover:bg-muted/40 grid w-full items-center gap-3 border-b px-3 py-2 text-left text-xs last:border-b-0", COLUMNS)}
                >
                  <Hint label={r.label}>
                    <span className="truncate font-mono">
                      {r.label}
                    </span>
                  </Hint>
                  <span className="font-semibold tracking-widest">{TYPE_LABEL[r.type]}</span>
                  <span className="text-muted-foreground tabular-nums">{new Date(r.startedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span>
                  <span className={cn("truncate font-semibold tracking-widest uppercase", o.tone)}>{o.label}</span>
                  <span className="text-muted-foreground tabular-nums">{releaseDuration(r, now)}</span>
                  <Hint label={branchText(r)}>
                    <span className="truncate font-mono">
                      {branchText(r)}
                    </span>
                  </Hint>
                  <Hint label={r.artifact?.deliveredName}>
                    <span className="truncate font-mono">
                      {r.artifact?.deliveredName ?? "-"}
                    </span>
                  </Hint>
                </button>
              );
            })}
            <TablePager page={paged.page} pages={paged.pages} total={paged.total} onPage={paged.setPage} />
          </div>
        )}
        {rel.error && (
          <div role="alert" className="text-danger mt-3 text-xs">
            {rel.error}
          </div>
        )}
      </Panel>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-w-2xl" showClose={false}>
          <DialogHeader>
            <DialogTitle>New release</DialogTitle>
            <DialogDescription>Choose the kind of release to create.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {TYPE_OPTIONS.map((o) => (
              <button
                key={o.type}
                type="button"
                className="hover:bg-muted/40 hover:border-foreground/40 focus-visible:border-foreground flex flex-col items-start gap-3 border p-5 text-left transition-colors"
                onClick={() => {
                  setNewOpen(false);
                  setView({ kind: "create", type: o.type });
                }}
              >
                <o.icon className="size-6" />
                <span className="panel-title">{o.title}</span>
                <span className="text-muted-foreground text-xs">{o.text}</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
