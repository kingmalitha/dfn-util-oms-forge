/** Seconds as `45s`, `3m 5s`, or `1h 5m` from one hour up. Non-finite values give "-". Rounds before splitting. */
export function formatSeconds(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return "-";
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

/** Milliseconds, same format as formatSeconds. */
export function formatDuration(ms?: number): string {
  return ms === undefined ? "-" : formatSeconds(ms / 1000);
}
