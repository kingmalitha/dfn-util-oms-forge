/** In-memory state of the EAR upload, so it keeps running when its window is minimized or the page changes. */
import { useSyncExternalStore } from "react";
import type { Profile, Settings, UploadTarget } from "./settings";
import { UploadJob, resolveWinscp, uploadToTargets, type TargetState, type UploadResult } from "./winscp";

export interface UploadFile {
  /** Local EAR path. */
  path: string;
  /** Name on the server. */
  name: string;
  size?: number;
  /** Epoch ms the file was last written. */
  mtime?: number;
}

export interface UploadSession {
  file: UploadFile;
  warning?: string;
  workspace: string;
  targets: UploadTarget[];
  ticked: Record<string, boolean>;
  states: Record<string, TargetState>;
  running: boolean;
  /** WinSCP setup problem, empty when fine. */
  setup: string;
  /** The target whose "file exists" question is open. */
  ask: UploadTarget | null;
  /** The window is open (otherwise the session shows as the bottom panel). */
  open: boolean;
  /** Waiting for the user to confirm a cancel while a transfer runs. */
  confirmCancel: boolean;
  /** Epoch ms when the last round ended. */
  finishedAt?: number;
  /** Name of the EAR queued to upload next (an auto upload that arrived while this one ran). */
  next?: string;
}

export interface OpenUploadOptions {
  settings: Settings;
  profile: Profile;
  file: UploadFile;
  warning?: string;
  /** Called after each round with the latest result per target. */
  onResults?: (results: UploadResult[]) => void;
  /** Open the WinSCP page of Apps (to add targets). */
  onOpenApps?: () => void;
  /** Start right away with the default-ticked targets. */
  auto?: boolean;
}

let snap: UploadSession | null = null;
let settingsRef: Settings | null = null;
let onResultsRef: ((r: UploadResult[]) => void) | undefined;
let onOpenAppsRef: (() => void) | undefined;
let job: UploadJob | null = null;
let answerFn: ((a: "overwrite" | "skip") => void) | null = null;
let all: Record<string, UploadResult> = {};
/** One auto upload waiting for the running one to finish. */
let pending: OpenUploadOptions | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<UploadSession> | null): void {
  snap = patch === null ? null : snap ? { ...snap, ...patch } : snap;
  listeners.forEach((l) => l());
}

export function useUploadSession(): UploadSession | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => snap,
  );
}

export const uploadRunning = (): boolean => !!snap?.running;

/** True while the minimized upload panel is on screen (re-renders only when that changes). */
export function useUploadPanelShown(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => !!snap && !snap.open,
  );
}

/** True while an upload runs (re-renders only when that changes). */
export function useUploadRunning(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    uploadRunning,
  );
}
export const uploadOpenApps = (): (() => void) | undefined => onOpenAppsRef;

/** Open the upload window for an EAR. A running upload is brought back instead of replaced; an auto upload waits (latest wins). */
export function openUpload(o: OpenUploadOptions): void {
  if (snap?.running) {
    if (o.auto) {
      pending = o;
      set({ next: o.file.name });
    } else set({ open: true });
    return;
  }
  pending = null;
  settingsRef = o.settings;
  onResultsRef = o.onResults;
  onOpenAppsRef = o.onOpenApps;
  all = {};
  const targets = o.profile.uploads.targets;
  snap = {
    file: o.file,
    warning: o.warning,
    workspace: o.profile.name,
    targets,
    ticked: Object.fromEntries(targets.map((t) => [t.id, t.defaultOn])),
    states: {},
    running: false,
    setup: "",
    ask: null,
    open: true,
    confirmCancel: false,
  };
  listeners.forEach((l) => l());
  void resolveWinscp(o.settings).then((r) => {
    if (!snap || snap.file !== o.file) return;
    set({ setup: r.ok ? "" : r.error });
    if (o.auto && r.ok) startUpload();
  });
}

export function tickTarget(id: string, on: boolean): void {
  if (snap) set({ ticked: { ...snap.ticked, [id]: on } });
}

async function run(list: UploadTarget[]): Promise<void> {
  const s = snap;
  if (!s || !settingsRef || list.length === 0 || s.running) return;
  const j = new UploadJob();
  job = j;
  set({
    running: true,
    finishedAt: undefined,
    confirmCancel: false,
    states: { ...s.states, ...Object.fromEntries(list.map((t) => [t.id, { status: "pending" as const }])) },
  });
  const results = await uploadToTargets({
    settings: settingsRef,
    workspace: s.workspace,
    file: s.file,
    targets: list,
    job: j,
    onState: (id, st) => {
      if (snap) set({ states: { ...snap.states, [id]: st } });
    },
    askOverwrite: (target) =>
      new Promise((resolve) => {
        answerFn = resolve;
        // A question while minimized brings the window back.
        set({ ask: target, open: true });
      }),
  });
  for (const r of results) all[r.targetId] = r;
  onResultsRef?.(Object.values(all));
  job = null;
  answerFn = null;
  set({ ask: null, running: false, confirmCancel: false, finishedAt: Date.now(), next: undefined });
  const queued = pending;
  pending = null;
  if (queued) openUpload(queued);
}

export function startUpload(): void {
  if (snap) void run(snap.targets.filter((t) => snap!.ticked[t.id]));
}

export function retryTargets(ids: string[]): void {
  if (snap) void run(snap.targets.filter((t) => ids.includes(t.id)));
}

export function answerExists(a: "overwrite" | "skip"): void {
  // (A cancel answers "skip" after setting job.cancelled; the flow then records "cancelled".)
  const f = answerFn;
  answerFn = null;
  set({ ask: null });
  f?.(a);
}

/** Ask for a cancel: confirms first when a transfer is under way. */
export function requestCancel(): void {
  if (!snap?.running) return;
  if (Object.values(snap.states).some((s) => s.status === "uploading")) set({ confirmCancel: true, open: true });
  else void cancelUpload();
}

export async function cancelUpload(): Promise<void> {
  pending = null;
  set({ confirmCancel: false, next: undefined });
  // A pending question counts as skipped; the job is cancelled so the rest is skipped.
  const j = job;
  if (j) j.cancelled = true;
  answerExists("skip");
  await j?.cancel();
}

export const abortCancel = (): void => set({ confirmCancel: false });

/** Window closed (Esc, overlay or Minimize): a running or started upload keeps going as the bottom panel. */
export function closeUploadWindow(): void {
  if (!snap) return;
  if (snap.running || Object.keys(snap.states).length > 0) set({ open: false, confirmCancel: false });
  else set(null);
}

export const openUploadWindow = (): void => set({ open: true });

/** Remove the panel (only when nothing is running). */
export function dismissUpload(): void {
  if (snap && !snap.running) set(null);
}
