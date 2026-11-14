import { getVersion } from "@tauri-apps/api/app";

// First launch shows the splash a little longer; reloads (Ctrl+R) keep it short.
const FIRST_LOAD = !sessionStorage.getItem("omsforge.splashShown");
sessionStorage.setItem("omsforge.splashShown", "1");
const MIN_VISIBLE_MS = FIRST_LOAD ? 700 : 350;
const FADE_MS = 150;
let hiding = false;
let failed = false;

/** Fills the version line of the static splash and catches startup errors. */
export function initSplash() {
  const el = document.getElementById("splash-version");
  if (el) {
    el.textContent = `v${__APP_VERSION__}`;
    getVersion().then(
      (v) => (el.textContent = `v${v}`),
      () => {},
    );
  }
  // Errors before the app is ready are shown on the splash itself.
  window.addEventListener("error", (e) => showSplashError(e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => showSplashError(e.reason));
}

/** Fades the splash out once it has been visible for the minimum time. */
export function hideSplash() {
  const el = document.getElementById("splash");
  if (!el || hiding || failed) return;
  hiding = true;
  const wait = Math.max(0, MIN_VISIBLE_MS - performance.now());
  window.setTimeout(() => {
    if (failed) return;
    el.classList.add("splash-out");
    window.setTimeout(() => el.remove(), FADE_MS);
  }, wait);
}

/** True while the splash is still on screen. */
export function splashVisible(): boolean {
  const el = document.getElementById("splash");
  return !!el && !el.classList.contains("splash-out");
}

/**
 * Shows an error under the loader, with Copy and Reload buttons.
 * Returns false if the splash is already gone (the caller shows its own error screen).
 */
export function showSplashError(err: unknown, extra = ""): boolean {
  const el = document.getElementById("splash");
  if (!el || (hiding && !failed)) return false;
  failed = true;
  el.classList.remove("splash-out");
  el.classList.add("splash-failed");
  const text = [errorText(err), extra.trim()].filter(Boolean).join("\n\n");
  const box = document.getElementById("splash-error");
  const pre = document.getElementById("splash-error-text");
  if (!box || !pre) return true;
  pre.textContent = pre.textContent ? `${pre.textContent}\n\n${text}` : text;
  box.hidden = false;
  const copy = document.getElementById("splash-error-copy");
  if (copy)
    copy.onclick = () => {
      void navigator.clipboard.writeText(pre.textContent ?? "").then(() => {
        copy.textContent = "Copied";
        window.setTimeout(() => (copy.textContent = "Copy error"), 1500);
      });
    };
  const reload = document.getElementById("splash-error-reload");
  if (reload) reload.onclick = () => location.reload();
  return true;
}

/** Removes the splash at once. */
export function removeSplash() {
  hiding = true;
  document.getElementById("splash")?.remove();
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.stack && err.stack.includes(err.message) ? err.stack : `${err.message}\n${err.stack ?? ""}`;
  return String(err);
}
