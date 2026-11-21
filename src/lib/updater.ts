/**
 * Auto-update: asks GitHub for a newer signed release (tauri-plugin-updater), downloads it and restarts.
 * One shared state so the shell banner and Settings > General show the same thing. The check never throws and never blocks the app.
 */
import { useSyncExternalStore } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { audit } from "@/lib/audit";

export type UpdatePhase = "idle" | "checking" | "available" | "downloading" | "installing" | "uptodate";

export interface UpdateState {
  phase: UpdatePhase;
  version: string;
  /** Download progress 0..1, or -1 when the size is unknown. */
  progress: number;
  error: string;
  /** The banner was dismissed with "Later" (this launch only). */
  dismissed: boolean;
}

let state: UpdateState = { phase: "idle", version: "", progress: 0, error: "", dismissed: false };
let pending: Update | null = null;
let startupChecked = false;
const listeners = new Set<() => void>();

function set(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useUpdate(): UpdateState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160);

/** Look for a newer version. `manual` (Settings) also reports "up to date" and errors; the startup check stays quiet on failure. */
export async function checkForUpdate(manual: boolean): Promise<void> {
  if (state.phase === "checking" || state.phase === "downloading" || state.phase === "installing") return;
  set({ phase: "checking", error: "" });
  try {
    const u = await check();
    if (u) {
      pending = u;
      set({ phase: "available", version: u.version, dismissed: false });
    } else {
      set({ phase: manual ? "uptodate" : "idle" });
    }
  } catch (e) {
    set({ phase: "idle", error: manual ? msg(e) : "" });
  }
}

/** Startup check: not in dev, at most once per launch. */
export function checkForUpdateOnStartup(): void {
  if (startupChecked || import.meta.env.DEV) return;
  startupChecked = true;
  void checkForUpdate(false);
}

export function dismissUpdate() {
  set({ dismissed: true });
}

export async function installUpdate(): Promise<void> {
  const u = pending;
  if (!u || state.phase !== "available") return;
  audit({ category: "update", action: "install", summary: `Update to ${u.version} started`, target: u.version, result: "ok" });
  set({ phase: "downloading", progress: 0, error: "" });
  try {
    let total = 0;
    let got = 0;
    await u.downloadAndInstall((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength ?? 0;
      else if (ev.event === "Progress") {
        got += ev.data.chunkLength;
        set({ progress: total > 0 ? Math.min(got / total, 1) : -1 });
      } else if (ev.event === "Finished") set({ phase: "installing" });
    });
    await relaunch();
  } catch (e) {
    audit({ category: "update", action: "install", summary: `Update to ${u.version} failed`, target: u.version, result: "failed", detail: msg(e) });
    set({ phase: "available", error: msg(e) });
  }
}
