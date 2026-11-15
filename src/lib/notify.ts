import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { showNotifyWindow, type NotifyPayload } from "./notifyWindow";
import type { ReleaseRecord } from "./release";
import { selectedTiers, type RunResult, type TierSelection } from "./runner";
import { loadSettings, tierRole } from "./settings";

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

/** Desktop notification (themed popup or Windows toast, per settings); only when the window is not focused. Never throws. */
export async function notify({ body, kind }: NotifyPayload): Promise<void> {
  try {
    if (await getCurrentWindow().isFocused()) return;
    const style = (await loadSettings()).notifications.style;
    if (style === "off") return;
    if (style === "themed") {
      await showNotifyWindow({ body, kind });
      return;
    }
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (!granted) return;
    sendNotification({ title: "OMS Forge", body });
  } catch (e) {
    console.error("notification failed", e);
  }
}

/** Desktop notification for a finished run; only when the window is not focused. Never throws. */
export async function notifyRunFinished(res: RunResult, selection: TierSelection, durationMs: number): Promise<void> {
  await notify({ body: finishMessage(res, selection, durationMs), kind: res.status === "passed" ? "passed" : res.status === "failed" ? "failed" : "cancelled" });
}

/** The one notification at the end of a release, e.g. "RELEASED 3.090.00.0 · 41m 02s". */
export async function notifyReleaseFinished(rec: ReleaseRecord): Promise<void> {
  const total = formatTotal((rec.endedAt ?? Date.now()) - rec.startedAt);
  const failed = rec.steps.find((s) => s.status === "failed" && !s.accepted);
  const body =
    rec.status === "released"
      ? `RELEASED ${rec.version} · ${total}`
      : rec.status === "released-with-failures"
        ? `RELEASED WITH FAILURES ${rec.version} · ${total}`
        : rec.status === "cancelled"
          ? "Release cancelled"
          : failed
            ? `Release FAILED at ${tierRole(failed.tier)} ${failed.modeName} · ${total}`
            : `Release FAILED · ${total}`;
  await notify({
    body,
    kind: rec.status === "released" ? "passed" : rec.status === "cancelled" ? "cancelled" : rec.status === "released-with-failures" ? "neutral" : "failed",
  });
}
