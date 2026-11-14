/** Tiny window-level bus so the command palette can drive the log viewer without prop drilling. */
export type LogAction = "toggle-maximize" | "first-error" | "focus-search";

const LOG_EVENT = "forge:log-action";

export function dispatchLogAction(action: LogAction): void {
  window.dispatchEvent(new CustomEvent<LogAction>(LOG_EVENT, { detail: action }));
}

/** Listen for log actions; returns the unsubscribe function. */
export function onLogAction(handler: (a: LogAction) => void): () => void {
  const l = (e: Event) => handler((e as CustomEvent<LogAction>).detail);
  window.addEventListener(LOG_EVENT, l);
  return () => window.removeEventListener(LOG_EVENT, l);
}

/** Focus an element by id, waiting up to ~1 s for it to appear (after a page switch or a state change). */
export function focusById(id: string): void {
  let tries = 0;
  const tick = () => {
    const el = document.getElementById(id);
    if (el instanceof HTMLElement && !(el as HTMLInputElement).disabled) {
      el.focus();
      if (el instanceof HTMLInputElement) el.select();
    } else if (++tries < 20) setTimeout(tick, 50);
  };
  setTimeout(tick, 50);
}
