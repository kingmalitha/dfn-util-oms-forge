import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { selectedTiers, type RunResult, type TierSelection } from "./runner";
import { tierRole } from "./settings";

function formatTotal(ms: number): string {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

/** Notification body, e.g. "FAILED at COUNTRY · 4m 12s" or "PASSED · CORE → CUSTOM · 9m 03s". */
export function finishMessage(res: RunResult, selection: TierSelection, durationMs: number): string {
  if (res.status === "cancelled") return "Cancelled";
  const total = formatTotal(durationMs);
  if (res.status === "failed") {
    const failed = res.tiers.find((t) => t.status === "failed");
    return failed ? `FAILED at ${tierRole(failed.tier)} · ${total}` : `FAILED · ${total}`;
  }
  const sel = selectedTiers(selection);
  const range = sel.length > 1 ? `${tierRole(sel[0])} → ${tierRole(sel[sel.length - 1])}` : tierRole(sel[0]);
  return `PASSED · ${range} · ${total}`;
}

/** Desktop notification for a finished run; only when the window is not focused. Never throws. */
export async function notifyRunFinished(res: RunResult, selection: TierSelection, durationMs: number): Promise<void> {
  try {
    if (await getCurrentWindow().isFocused()) return;
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (!granted) return;
    sendNotification({ title: "OMS Forge", body: finishMessage(res, selection, durationMs) });
  } catch (e) {
    console.error("notification failed", e);
  }
}
