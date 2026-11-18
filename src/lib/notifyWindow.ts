import { emit } from "@tauri-apps/api/event";
import { currentMonitor, getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { themeBackground } from "@/lib/theme";

export type NotifyKind = "passed" | "failed" | "cancelled" | "neutral" | "attention";
export type NotifyPayload = { body: string; kind: NotifyKind };

export const NOTIFY_LABEL = "notify";
export const NOTIFY_EVENT = "notify:update";
const WIDTH = 360;
const HEIGHT = 96;
const MARGIN = 16;

/** Shows the themed popup at the bottom right of the main window's monitor; reuses it when it is already open. */
export async function showNotifyWindow(p: NotifyPayload): Promise<void> {
  const existing = await WebviewWindow.getByLabel(NOTIFY_LABEL);
  if (existing) {
    await emit(NOTIFY_EVENT, p);
    return;
  }
  const mon = (await currentMonitor()) ?? (await primaryMonitor());
  let x: number | undefined;
  let y: number | undefined;
  if (mon) {
    const f = mon.scaleFactor;
    const pos = mon.workArea.position.toLogical(f);
    const size = mon.workArea.size.toLogical(f);
    x = Math.round(pos.x + size.width - WIDTH - MARGIN);
    y = Math.round(pos.y + size.height - HEIGHT - MARGIN);
  }
  const q = new URLSearchParams({ view: "notify", body: p.body, kind: p.kind });
  const w = new WebviewWindow(NOTIFY_LABEL, {
    url: `index.html?${q.toString()}`,
    width: WIDTH,
    height: HEIGHT,
    x,
    y,
    decorations: false,
    transparent: false,
    backgroundColor: themeBackground(),
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    focus: false,
    shadow: true,
    title: "OMS Forge",
  });
  await new Promise<void>((resolve, reject) => {
    void w.once("tauri://created", () => resolve());
    void w.once("tauri://error", (e) => reject(new Error(String(e.payload))));
  });
}

/** Brings the main window to the front (used when the popup is clicked). */
export async function focusMainWindow(): Promise<void> {
  const main = await WebviewWindow.getByLabel("main");
  const w = main ?? getCurrentWindow();
  await w.unminimize();
  await w.show();
  await w.setFocus();
}
