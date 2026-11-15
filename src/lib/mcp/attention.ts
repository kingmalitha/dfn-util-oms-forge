import { getCurrentWindow } from "@tauri-apps/api/window";
import { notify } from "../notify";

/** Desktop notification (when the window is not focused), then bring the window to the front. Never throws. */
export async function bringToFront(body: string): Promise<void> {
  await notify({ body, kind: "attention" });
  try {
    const w = getCurrentWindow();
    await w.unminimize();
    await w.show();
    await w.setFocus();
  } catch (e) {
    console.error("bring to front failed", e);
  }
}
