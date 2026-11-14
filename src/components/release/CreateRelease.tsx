import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CircleAlert, FileText, Loader2, Pencil, RefreshCw, RotateCcw, Rocket } from "lucide-react";
import { StatusBadge } from "@/components/status";
import { formatDuration } from "@/components/TierCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { lastTierDuration, listRuns, type RunRecord } from "@/lib/history";
import { checkoutBranch, listLocalBranches, trackedChanges } from "@/lib/git";
import type { LogStore } from "@/lib/logstore";
import { findPreviousNote, labelFromNote } from "@/lib/noteGen";
import { readReleaseDefaults, type PreflightItem, type ReleasePlan } from "@/lib/preflight";
import { isFinished, previousRelease, releaseArgs } from "@/lib/release";
import { TIER_KEYS, getActiveProfile, tierLabel, tierPath, tierRole, type ReleaseType, type Settings, type TierKey } from "@/lib/settings";
import type { ReleaseApi } from "@/lib/useRelease";
import { cn } from "@/lib/utils";
import { FilePath, KV, OUTCOME, Panel, TYPE_LABEL, releaseDuration } from "./parts";
import { ReleaseNotePanel } from "./ReleaseNotePanel";
import { RunSections } from "./RunSections";

interface Props {
  settings: Settings;
  rel: ReleaseApi;
  running: boolean;
  store: LogStore;
  tierKeys: readonly TierKey[];
  tierLabels: Record<TierKey, string>;
  type: ReleaseType;
  onType: (t: ReleaseType) => void;
  onBack: () => void;
  /** Open Settings on the Release tab. */
  onEdit: () => void;
  /** Open Settings on the Git tab. */
  onGitSettings: () => void;
  onStop: () => void;
  onSaveSettings: (patch: Partial<Settings>) => Promise<void>;
}

/** One preflight check as a Trace line: short detail inline, longer detail (files, commits, hints) in a collapsible. */
function CheckLine({ item }: { item: PreflightItem }) {
  const { level, title, detail } = item;
  const icon =
    level === "ok" ? (
      <Check className="text-muted-foreground" />
    ) : level === "warning" ? (
      <AlertTriangle className="text-warning" />
    ) : (
      <CircleAlert className="text-danger" />
    );
  const tone = level === "warning" ? "text-warning" : undefined;
  const text = detail?.trim() ?? "";
  if (!text || (!text.includes("\n") && text.length <= 40)) {
    return (
      <TraceLine status={level === "error" ? "error" : undefined} className={tone}>
        <TraceIcon>{icon}</TraceIcon>
        <TraceTitle>{title}</TraceTitle>
        {text && <TraceDescription>{text}</TraceDescription>}
      </TraceLine>
    );
  }
  return (
    <TraceCollapsible defaultOpen={level === "error"}>
      <TraceCollapsibleTrigger>
        <TraceLine status={level === "error" ? "error" : undefined} className={tone}>
          <TraceIcon>{icon}</TraceIcon>
          <TraceTitle>{title}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="text-xs break-words whitespace-pre-line">{text}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

const emptyBranches =(): Record<TierKey, string> => ({ core: "", country: "", custom: "" });

const globRe = (g: string): RegExp => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");

function formatTotal(ms: number): string {
  const min = Math.round(ms / 60000);
  return min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${Math.max(1, min)} min`;
}

/** The Create release view: release info, branches, checks, then the run and the release note. */
export function CreateRelease({ settings, rel, running, store, tierKeys, tierLabels, type, onType, onBack, onEdit, onGitSettings, onStop, onSaveSettings }: Props) {
  const profile = getActiveProfile(settings);
  const cfg = profile.release;
  const { preflight, checking, error, live } = rel;
  const [label, setLabel] = useState("");
  const [labelEdited, setLabelEdited] = useState(false);
  const [lastLabel, setLastLabel] = useState("");
  const [lastEdited, setLastEdited] = useState(false);
  const [version, setVersion] = useState("");
  const [changingType, setChangingType] = useState(false);
  const [pattern, setPattern] = useState(cfg.hotfixPattern);
  const [lists, setLists] = useState<Partial<Record<TierKey, string[]>>>({});
  const [listErrors, setListErrors] = useState<Partial<Record<TierKey, string>>>({});
  const [picked, setPicked] = useState<Record<TierKey, string>>(emptyBranches);
  const [past, setPast] = useState<RunRecord[]>([]);
  const [startedAt, setStartedAt] = useState(0);
  // Stepper: the current step and the furthest step reached (a release already running opens on the pipeline).
  const [step, setStepNow] = useState(() => (live && rel.record ? 2 : 0));
  const [reached, setReached] = useState(() => (live && rel.record ? 2 : 0));
  const [confirm, setConfirm] = useState<null | "blocked" | "warn">(null);
  const [sw, setSw] = useState<null | { tier: TierKey; from: string; to: string; phase: "checking" | "dirty" | "missing" | "confirm" | "running" | "done"; files: string[]; msg: string; ok: boolean }>(null);
  const labelEditedRef = useRef(false);
  labelEditedRef.current = labelEdited;

  // A new Create view starts without a release shown (a release in progress stays).
  useEffect(() => {
    if (!live) rel.open(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    void readReleaseDefaults(settings).then((d) => {
      if (!alive) return;
      setVersion(d.version);
      if (!labelEditedRef.current) setLabel(d.label);
    });
    return () => {
      alive = false;
    };
  }, [settings]);

  // Last label: the previous release record, else the "Release Label Number" of the newest earlier note.
  useEffect(() => {
    if (lastEdited) return;
    let alive = true;
    void (async () => {
      const prev = previousRelease(rel.records, profile.name);
      let l = prev?.label ?? "";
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
  }, [rel.records.length, profile.name, cfg.destination, lastEdited]);

  useEffect(() => {
    if (!running) listRuns("", 200).then(setPast, () => setPast([]));
  }, [running]);

  // HOTFIX: the local branches of every tier.
  useEffect(() => {
    if (type !== "hotfix") return;
    let alive = true;
    for (const k of TIER_KEYS) {
      listLocalBranches(tierPath(profile, k)).then(
        (l) => alive && setLists((x) => ({ ...x, [k]: l })),
        (e) => alive && setListErrors((x) => ({ ...x, [k]: e instanceof Error ? e.message : String(e) })),
      );
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, profile.id]);

  const filtered = (k: TierKey): string[] => {
    const all = lists[k] ?? [];
    const p = pattern.trim();
    return p ? all.filter((b) => globRe(p).test(b)) : all;
  };

  // HOTFIX: preselect the branch a tier is on when it matches the filter (the user can change it).
  useEffect(() => {
    if (type !== "hotfix" || !preflight) return;
    setPicked((cur) => {
      const next = { ...cur };
      for (const k of TIER_KEYS) {
        const now = preflight.snapshot[k]?.branch;
        if (!next[k] && now && filtered(k).includes(now)) next[k] = now;
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, preflight?.snapshot, lists, pattern]);

  const branches = type === "main" ? cfg.mainBranch : picked;
  const plan: ReleasePlan = useMemo(() => ({ type, label, branches: { ...branches } }), [type, label, branches]);
  const planKey = JSON.stringify(plan);
  const started = (startedAt > 0 && !!rel.record && rel.record.startedAt >= startedAt - 1000) || (live && !!rel.record);
  const locked = started || live;

  // Re-check when the plan changes (debounced), not once the release runs.
  useEffect(() => {
    if (locked) return;
    const t = setTimeout(() => void rel.check(plan), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, locked, running]);

  const estimate = () => {
    let total = 0;
    let known = 0;
    for (const s of cfg.steps) {
      const ms = lastTierDuration(past, profile.name, s.tier, `mvn ${releaseArgs(settings, profile, s).join(" ")}`);
      if (ms !== undefined) {
        total += ms;
        known++;
      }
    }
    return { total, known, of: cfg.steps.length };
  };
  const est = estimate();

  const warnings = preflight?.warnings ?? [];
  const problems = (preflight?.items ?? []).filter((i) => i.level !== "ok");
  const rec = rel.record;
  const ended = !!rec && !live;
  const noteReady = ended && !!rec && (rec.status === "released" || rec.status === "released-with-failures");

  const checkoutBlocked = settings.git.blocked.includes("checkout");
  const swBusy = running || live;

  /** Safety checks before a switch: tracked changes block it, so does a target that is not a local branch. */
  const startSwitch = async (tier: TierKey, from: string, to: string) => {
    const base = { tier, from, to, files: [] as string[], msg: "", ok: false };
    setSw({ ...base, phase: "checking" });
    const path = tierPath(profile, tier);
    try {
      const files = await trackedChanges(path);
      if (files.length > 0) return setSw({ ...base, phase: "dirty", files });
      const local = await listLocalBranches(path);
      if (!local.includes(to)) return setSw({ ...base, phase: "missing" });
      setSw({ ...base, phase: "confirm" });
    } catch (e) {
      setSw({ ...base, phase: "done", msg: e instanceof Error ? e.message : String(e) });
    }
  };

  const runSwitch = async () => {
    if (!sw) return;
    const cur = sw;
    setSw({ ...cur, phase: "running" });
    let ok = false;
    let msg = "";
    try {
      const out = await checkoutBranch(tierPath(profile, cur.tier), cur.to);
      ok = out.code === 0;
      msg = ok ? `Switched to ${cur.to}.` : (out.stderr || out.stdout).trim() || `git exited with ${out.code}`;
    } catch (e) {
      msg = e instanceof Error ? e.message : String(e);
    }
    setSw({ ...cur, phase: "done", msg, ok });
    void rel.check(plan);
  };

  /** "Switch to <branch>" for a tier on the wrong branch; disabled with a hint while checkout is blocked or a build runs. */
  const switchControl = (k: TierKey, now: string | undefined, need: string | undefined) => {
    if (locked || now === undefined || !need || now === need) return null;
    const hint = checkoutBlocked ? "Checkout is blocked. Allow it in Settings → Git" : swBusy ? "A build or release is running" : undefined;
    return (
      <span className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={!!hint} title={hint} onClick={() => void startSwitch(k, now, need)}>
          Switch to {need}
        </Button>
        {checkoutBlocked && (
          <>
            <span className="text-muted-foreground">Checkout is blocked. Allow it in Settings → Git</span>
            <Button size="sm" variant="ghost" onClick={onGitSettings}>
              Open Git settings
            </Button>
          </>
        )}
      </span>
    );
  };

  const setStep = (n: number) => {
    setStepNow(n);
    setReached((r) => Math.max(r, n));
  };

  const start = () => {
    setConfirm(null);
    setStartedAt(Date.now());
    setStep(2);
    void rel.start(plan, lastLabel, warnings);
  };

  /** Next on CHECKS: errors only explain; warnings ask; clean checks start the release. */
  const nextFromChecks = () => {
    if (!preflight) return;
    if (preflight.blocking) setConfirm("blocked");
    else if (warnings.length > 0) setConfirm("warn");
    else start();
  };

  /** A step can be opened when reached, never while the pipeline runs, and not back into BRANCHES/CHECKS once the release started. */
  const canGo = (i: number): boolean => !live && i <= reached && !(started && i < 2);

  const STEPS = ["BRANCHES", "CHECKS", "PIPELINE", "RESULT", "RELEASE NOTE"];
  const nextDisabled =
    step === 0
      ? !label.trim()
      : step === 1
        ? !preflight || checking || (running && !live)
        : step === 2
          ? !ended
          : step === 3
            ? !noteReady
            : true;
  const nextText = step === 1 ? "START RELEASE" : step === 3 ? "Create release note" : "Next";
  const onNext = () => {
    if (step === 1) nextFromChecks();
    else setStep(step + 1);
  };

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft /> Releases
        </Button>
        <h1 className="panel-title">Create release</h1>
      </div>

      <ol className="bg-card flex items-center border px-5 py-3" aria-label="Release steps">
        {STEPS.map((name, i) => {
          const active = i === step;
          const done = i < step;
          const ok = canGo(i);
          const bad = i === 1 && active && !!preflight?.blocking;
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
                    bad && "border-danger text-danger bg-transparent",
                  )}
                >
                  {done && !active ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className={cn("text-[10px] font-semibold tracking-widest uppercase", active ? "text-foreground" : "text-muted-foreground")}>{name}</span>
              </button>
              {i < STEPS.length - 1 && <span className={cn("mx-3 hidden h-px flex-1 sm:block", i < reached ? "bg-foreground/60" : "bg-border")} aria-hidden />}
            </li>
          );
        })}
      </ol>

      {step === 0 && (
      <>
      <Panel
        title="Release info"
        action={
          <Button size="sm" variant="outline" onClick={onEdit}>
            <Pencil /> Release settings
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-muted-foreground w-24 shrink-0">Type</span>
            <span className="font-semibold tracking-widest uppercase">{TYPE_LABEL[type]} RELEASE</span>
            {!locked && (
              <button type="button" className="text-muted-foreground hover:text-foreground underline underline-offset-2" onClick={() => setChangingType((v) => !v)}>
                change
              </button>
            )}
            {changingType && !locked && (
              <span className="flex gap-2">
                {(["main", "hotfix"] as const).map((t) => (
                  <Button
                    key={t}
                    size="sm"
                    variant={t === type ? "default" : "outline"}
                    onClick={() => {
                      onType(t);
                      setChangingType(false);
                    }}
                  >
                    {TYPE_LABEL[t]}
                  </Button>
                ))}
              </span>
            )}
          </div>
          <KV label="Profile">{profile.name || "(unnamed)"}</KV>
          <KV label="Version">
            <span className="font-mono">{version || "-"}</span>
          </KV>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Release label</span>
              <Input
                value={label}
                disabled={locked}
                onChange={(e) => {
                  setLabel(e.target.value);
                  setLabelEdited(true);
                }}
                className="font-mono text-xs"
                placeholder="e.g. DFNNTPOMS_SA_SFC_X_3.090.00.0"
              />
              <span className="text-muted-foreground text-xs">
                Prefilled from the POM; editable. It names the release folder and the release note; the EAR keeps its built name.
              </span>
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Last release label</span>
              <Input
                value={lastLabel}
                disabled={locked}
                onChange={(e) => {
                  setLastLabel(e.target.value);
                  setLastEdited(true);
                }}
                className="font-mono text-xs"
                placeholder="The previous release's label"
              />
              <span className="text-muted-foreground text-xs">From the previous release record; editable.</span>
            </label>
          </div>
          <KV label="Destination">
            <span className="font-mono" title={preflight?.destDir}>
              {preflight?.destDir || "not set"}
            </span>
          </KV>
        </div>
      </Panel>

      <Panel title="Branches">
        <div className="space-y-3 text-xs">
          {type === "main" ? (
            <p className="text-muted-foreground">Every tier must be on its configured main release branch (Settings &gt; Release &gt; Branches).</p>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-muted-foreground">Pick the hotfix branch of each tier from its local branches.</p>
              <label className="ml-auto flex items-center gap-2">
                <span className="field-label">Branch filter</span>
                <Input value={pattern} disabled={locked} onChange={(e) => setPattern(e.target.value)} className="h-7 w-44 font-mono text-xs" placeholder="*-hotfix (empty = all)" />
              </label>
            </div>
          )}
          {TIER_KEYS.map((k) => {
            const now = preflight?.snapshot[k]?.branch;
            const need = branches[k];
            return (
              <div key={k} className="grid grid-cols-[5rem_8rem_1fr] items-center gap-3">
                <span className="font-semibold tracking-wider uppercase">{tierRole(k)}</span>
                <span className="text-muted-foreground truncate">{tierLabel(profile, k)}</span>
                {type === "main" ? (
                  <span className="flex min-w-0 flex-wrap items-center gap-x-3 font-mono">
                    <span>{need || <span className="text-warning">not set</span>}</span>
                    {now !== undefined && (
                      <span className={cn(need && now !== need ? "text-danger" : "text-muted-foreground")}>currently on {now || "(detached)"}</span>
                    )}
                    {switchControl(k, now, need)}
                  </span>
                ) : (
                  <span className="flex min-w-0 flex-wrap items-center gap-3">
                    <Select value={picked[k] || undefined} disabled={locked} onValueChange={(v) => setPicked((p) => ({ ...p, [k]: v }))}>
                      <SelectTrigger className="w-full max-w-md font-mono text-xs" aria-label={`${tierRole(k)} hotfix branch`}>
                        <SelectValue placeholder={filtered(k).length ? "Choose a branch" : "No branch matches the filter"} />
                      </SelectTrigger>
                      <SelectContent>
                        {filtered(k).map((b) => (
                          <SelectItem key={b} value={b} className="font-mono text-xs">
                            {b}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {now !== undefined && <span className={cn("font-mono", picked[k] && now !== picked[k] ? "text-danger" : "text-muted-foreground")}>currently on {now || "(detached)"}</span>}
                    {switchControl(k, now, picked[k])}
                    {listErrors[k] && <span className="text-danger">{listErrors[k]}</span>}
                  </span>
                )}
              </div>
            );
          })}
          <p className="text-muted-foreground">
            OMS Forge only switches to an existing local branch, after you confirm and only when there are no tracked changes. It never fetches or creates branches.
          </p>
        </div>
      </Panel>
      </>
      )}

      {step === 1 && (
      <Panel
        title="Checks"
        action={
          <Button size="sm" variant="outline" disabled={checking || locked} onClick={() => void rel.check(plan)}>
            <RefreshCw className={cn(checking && "animate-spin")} /> Re-check
          </Button>
        }
      >
        {!preflight ? (
          <Trace className="text-xs">
            <TraceLine status="running">
              <TraceIcon>
                <Loader2 className="animate-spin" />
              </TraceIcon>
              <TraceTitle>Checking release preconditions</TraceTitle>
            </TraceLine>
          </Trace>
        ) : (
          <Trace className="gap-2 text-xs">
            {checking && (
              <TraceLine status="running">
                <TraceIcon>
                  <Loader2 className="animate-spin" />
                </TraceIcon>
                <TraceTitle>Checking release preconditions</TraceTitle>
              </TraceLine>
            )}
            {preflight.items.map((i) => (
              <CheckLine key={i.id} item={i} />
            ))}
          </Trace>
        )}
        <p className="text-muted-foreground mt-3 text-xs">
          "Behind" is measured against the last fetched state of the upstream: OMS Forge never fetches. Fetch or pull in git yourself if you are unsure.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground text-xs">
            {cfg.steps.length} steps.{" "}
            {est.known > 0 ? `Estimated ${formatTotal(est.total)} (from the last run of ${est.known} of ${est.of} steps).` : "No earlier runs to estimate from."}
          </span>
          {running && !live && <span className="text-warning text-xs">A build is running; wait for it or stop it first.</span>}
        </div>
      </Panel>
      )}

      {step === 2 &&
        (rec && started ? (
          <RunSections rel={rel} record={rec} live={live} running={running} store={store} tierKeys={tierKeys} tierLabels={tierLabels} onStop={onStop} hideResult />
        ) : (
          <Panel title="Pipeline">
            <span className="text-muted-foreground text-xs">{error || "Starting the release..."}</span>
          </Panel>
        ))}

      {step === 3 && rec && (
        <Panel
          title="Result"
          action={
            !live &&
            !isFinished(rec.status) && (
              <Button
                size="sm"
                variant="outline"
                disabled={running}
                onClick={() => {
                  setStep(2);
                  void rel.resume();
                }}
              >
                <RotateCcw /> Resume
              </Button>
            )
          }
        >
          <div className="space-y-4">
            <div className="space-y-2">
              <KV label="Status">
                <span className={cn("font-semibold tracking-widest uppercase", OUTCOME[rec.status].tone)}>{OUTCOME[rec.status].label}</span>
              </KV>
              <KV label="Label">
                <span className="font-mono">{rec.label}</span>
              </KV>
              <KV label="Type">{TYPE_LABEL[rec.type]}</KV>
              <KV label="Duration">{releaseDuration(rec)}</KV>
              {rec.error && <div className="text-danger text-xs break-words">{rec.error}</div>}
              {rec.overrides.map((x, i) => (
                <div key={i} className="text-warning text-xs">
                  {x.kind === "continue" ? "Continued anyway" : "Packaged anyway"} at step {x.step + 1}: {x.reason}
                </div>
              ))}
              {!isFinished(rec.status) && <div className="text-muted-foreground text-xs">The release is not finished. Resume it, or go back to the pipeline step to decide.</div>}
            </div>
            <div className="space-y-2">
              <FilePath label="Release folder" path={rec.dir} />
              {rec.deliveredTo && rec.artifact && <FilePath label="Artifact" path={`${rec.deliveredTo}\\${rec.artifact.deliveredName}`} />}
              {rec.evidence?.map((f) => (
                <FilePath key={f} label="Evidence" path={`${rec.evidenceDir ?? rec.deliveredTo ?? rec.dir}\\${f}`} />
              ))}
              {rec.notePath && <FilePath label="Release note" path={rec.notePath} />}
            </div>
            <div className="space-y-1.5">
              <div className="field-label">Steps</div>
              {rec.steps.map((s) => (
                <div key={`${s.index}-${s.attempts}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="w-40 shrink-0 font-semibold tracking-wider uppercase">
                    {tierRole(s.tier)} <span className="text-muted-foreground">{s.modeName}</span>
                  </span>
                  <StatusBadge status={s.status} />
                  <span className="text-muted-foreground tabular-nums">{formatDuration(s.durationMs)}</span>
                  {s.accepted && <span className="text-warning text-[10px] font-semibold tracking-widest uppercase">Accepted</span>}
                  {s.reason && s.status !== "passed" && <span className="text-muted-foreground break-words">{s.reason}</span>}
                </div>
              ))}
            </div>
          </div>
        </Panel>
      )}

      {step === 4 && rec && noteReady && <ReleaseNotePanel key={rec.id} settings={settings} rel={rel} rec={rec} onSaveSettings={onSaveSettings} />}

      <div className="bg-card flex flex-wrap items-center gap-3 border px-5 py-3">
        <Button variant="outline" disabled={step === 0 || !canGo(step - 1)} onClick={() => setStep(step - 1)}>
          <ArrowLeft /> Back
        </Button>
        {error && step < 3 && (
          <span role="alert" className="text-danger text-xs">
            {error}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {step === 4 ? (
            <Button onClick={onBack}>Done</Button>
          ) : (
            <Button disabled={nextDisabled} onClick={onNext}>
              {step === 1 ? <Rocket /> : step === 3 ? <FileText /> : null}
              {nextText}
              {step !== 1 && step !== 3 && <ArrowRight />}
            </Button>
          )}
        </div>
      </div>

      <Dialog open={sw !== null} onOpenChange={(o) => !o && sw?.phase !== "running" && setSw(null)}>
        <DialogContent className="max-w-lg" showClose={false}>
          {sw && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {sw.phase === "dirty"
                    ? "Uncommitted changes"
                    : sw.phase === "missing"
                      ? "Branch not found locally"
                      : sw.phase === "done"
                        ? sw.ok
                          ? "Branch switched"
                          : "Checkout failed"
                        : "Switch branch"}
                </DialogTitle>
                <DialogDescription>
                  {tierRole(sw.tier)} · {tierLabel(profile, sw.tier)}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-xs">
                <div className="font-mono">
                  {sw.from || "(detached)"} → {sw.to}
                </div>
                {sw.phase === "checking" && <p className="text-muted-foreground">Checking the working tree and local branches...</p>}
                {sw.phase === "dirty" && (
                  <>
                    <p className="text-danger">This tier has uncommitted tracked changes. Commit or stash them first, then try again.</p>
                    <pre className="max-h-48 overflow-auto border p-2 font-mono break-words whitespace-pre-wrap">{sw.files.join("\n")}</pre>
                  </>
                )}
                {sw.phase === "missing" && (
                  <p className="text-danger">
                    {sw.to} does not exist as a local branch. OMS Forge never creates branches or fetches: fetch/create it yourself in git, then try again.
                  </p>
                )}
                {(sw.phase === "confirm" || sw.phase === "running") && (
                  <p className="text-muted-foreground">
                    The working tree is clean (untracked files are ignored). No build or release may be running while the branch changes.
                  </p>
                )}
                {sw.phase === "done" && <pre className={cn("max-h-48 overflow-auto font-mono break-words whitespace-pre-wrap", sw.ok ? "text-muted-foreground" : "text-danger")}>{sw.msg}</pre>}
              </div>
              <DialogFooter>
                {sw.phase === "confirm" || sw.phase === "running" ? (
                  <>
                    <Button variant="outline" disabled={sw.phase === "running"} onClick={() => setSw(null)}>
                      Cancel
                    </Button>
                    <Button disabled={sw.phase === "running" || swBusy || checkoutBlocked} onClick={() => void runSwitch()}>
                      Checkout
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" disabled={sw.phase === "checking"} onClick={() => setSw(null)}>
                    Close
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="max-w-lg" showClose={false}>
          <DialogHeader>
            <DialogTitle>{confirm === "blocked" ? "Checks failed" : "Proceed with warnings?"}</DialogTitle>
            <DialogDescription>
              {confirm === "blocked"
                ? "These problems must be fixed before the release can start. Fix them in git, then press Re-check."
                : "These checks have warnings. You can proceed anyway."}
            </DialogDescription>
          </DialogHeader>
          <Trace className="gap-2 overflow-auto text-xs">
            {problems.map((i) => (
              <CheckLine key={i.id} item={i} />
            ))}
          </Trace>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              {confirm === "blocked" ? "Close" : "Cancel"}
            </Button>
            {confirm === "warn" && <Button onClick={start}>Proceed anyway</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
