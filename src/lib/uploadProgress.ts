/**
 * Upload progress. WinSCP.com prints no progress when run from a script, so the size of the partial file on the server
 * (`<name>.filepart`) is polled (see winscp.ts) and turned into percent, speed and time left here. Also keeps the last
 * average speed per target (uploads/speeds.json) for an estimate before the first sample.
 */
import { appDataDir, join } from "@tauri-apps/api/path";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { formatDuration } from "./duration";

/** Size from a WinSCP `stat` output: the line that holds the file name, in ls style (permissions, owner, group, SIZE, date, name). */
export function parseStatSize(output: string, fileName: string): number | null {
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.includes(fileName) || /^(winscp>|stat\b)/i.test(line)) continue;
    // The size is the integer right before the date (month name, ISO date or numeric date).
    const m = line.match(/(\d+)\s+(?:[A-Za-z]{3}\s+\d{1,2}\b|\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})/);
    if (m) return Number(m[1]);
  }
  return null;
}

export interface Progress {
  done: number;
  total: number;
  percent: number;
  /** Bytes per second, smoothed; undefined until two samples exist. */
  speed?: number;
  /** Milliseconds left. */
  etaMs?: number;
  /** The time left comes from an earlier upload, not from this one. */
  estimated?: boolean;
}

/** Collects size samples and works out percent, a smoothed speed and the time left. Uses deltas, so a resumed upload is fine. */
export class ProgressTracker {
  private first: { t: number; b: number } | null = null;
  private last: { t: number; b: number } | null = null;
  private ema: number | undefined;
  constructor(
    private total: number,
    private pastSpeed?: number,
  ) {}

  /** The estimate before any sample, or null when there is no history or no size. */
  initial(): { etaMs: number; estimated: true } | null {
    if (!this.pastSpeed || !this.total) return null;
    return { etaMs: (this.total / this.pastSpeed) * 1000, estimated: true };
  }

  sample(bytes: number, t = Date.now()): Progress {
    const b = Math.min(bytes, this.total || bytes);
    if (this.last && b < this.last.b) {
      // The file started over: forget the earlier samples.
      this.first = null;
      this.last = null;
      this.ema = undefined;
    }
    if (!this.first) this.first = { t, b };
    if (this.last && t > this.last.t) {
      const inst = ((b - this.last.b) / (t - this.last.t)) * 1000;
      this.ema = this.ema === undefined ? inst : 0.6 * this.ema + 0.4 * inst;
    }
    this.last = { t, b };
    const left = Math.max(0, this.total - b);
    const p: Progress = { done: b, total: this.total, percent: this.total ? Math.min(100, Math.floor((b / this.total) * 100)) : 0 };
    if (this.ema && this.ema > 0) {
      p.speed = this.ema;
      p.etaMs = (left / this.ema) * 1000;
    } else if (this.pastSpeed && this.pastSpeed > 0) {
      p.etaMs = (left / this.pastSpeed) * 1000;
      p.estimated = true;
    }
    return p;
  }

  /** Average speed of this upload in bytes per second (null when it cannot be told). Resume-safe: not based on the full size. */
  average(sizeBytes: number | undefined, durationMs: number): number | null {
    if (this.first && this.last && this.last.t - this.first.t >= 2000 && this.last.b > this.first.b) {
      return ((this.last.b - this.first.b) / (this.last.t - this.first.t)) * 1000;
    }
    if (!this.first && sizeBytes && durationMs >= 1000) return (sizeBytes / durationMs) * 1000;
    return null;
  }
}

export const formatMb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`;
export const formatSpeed = (bytesPerSec: number): string => `${formatMb(bytesPerSec)}/s`;

/** `45% · 46.0 of 102.0 MB · 2.4 MB/s · 23s left`; the panel passes `short` to drop the sizes. */
export function progressText(p: { done?: number; total?: number; percent?: number; speed?: number; etaMs?: number; estimated?: boolean }, short = false): string {
  const parts: string[] = [];
  if (p.percent !== undefined && p.done !== undefined) {
    parts.push(`${p.percent}%`);
    if (!short && p.total) parts.push(`${formatMb(p.done)} of ${formatMb(p.total)}`);
  }
  if (p.speed) parts.push(formatSpeed(p.speed));
  if (p.etaMs !== undefined) parts.push(`${p.estimated ? "about " : ""}${formatDuration(Math.ceil(p.etaMs / 1000) * 1000)} left`);
  return parts.join(" · ");
}

// --- last speed per target ------------------------------------------------------

async function speedsFile(): Promise<string> {
  return join(await appDataDir(), "uploads", "speeds.json");
}

async function readSpeeds(): Promise<Record<string, number>> {
  try {
    const j: unknown = JSON.parse(await readTextFile(await speedsFile()));
    return j && typeof j === "object" ? (j as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export async function lastSpeed(targetId: string): Promise<number | undefined> {
  const v = (await readSpeeds())[targetId];
  return typeof v === "number" && v > 0 ? v : undefined;
}

export async function saveSpeed(targetId: string, bytesPerSec: number): Promise<void> {
  try {
    const all = await readSpeeds();
    all[targetId] = Math.round(bytesPerSec);
    await writeTextFile(await speedsFile(), JSON.stringify(all));
  } catch {
    // best effort
  }
}
