import type { LogStream } from "./runner";
import type { TierKey } from "./settings";

export interface LogLine {
  /** Sequential id within the run. */
  n: number;
  tier: TierKey | null;
  text: string;
  stream: LogStream;
}

export type LogLevel = "error" | "warn" | "info" | "plain";

export function lineLevel(l: LogLine): LogLevel {
  if (l.stream === "info") return "info";
  if (l.text.startsWith("[ERROR]")) return "error";
  if (l.text.startsWith("[WARNING]")) return "warn";
  return "plain";
}

/** Max lines kept in memory (oldest dropped). The full log is always on disk. */
const MAX_LINES = 100_000;
/** Notify subscribers at most this often, regardless of line rate. */
const NOTIFY_MS = 100;

/**
 * Holds the lines of the current run outside React state. Producers call push()
 * per line; subscribers are notified in batches, so React re-renders at most
 * ~10 times a second however fast Maven prints.
 */
export class LogStore {
  all: LogLine[] = [];
  /** Number of lines dropped from the front of `all` because of the cap. */
  dropped = 0;
  version = 0;
  private counter = 0;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  push(tier: TierKey | null, text: string, stream: LogStream): LogLine {
    const line: LogLine = { n: this.counter++, tier, text, stream };
    this.all.push(line);
    if (this.all.length > MAX_LINES * 1.1) {
      const cut = this.all.length - MAX_LINES;
      this.all = this.all.slice(cut);
      this.dropped += cut;
    }
    this.schedule();
    return line;
  }

  clear(): void {
    this.all = [];
    this.dropped = 0;
    this.counter = 0;
    this.bump();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.bump();
    }, NOTIFY_MS);
  }

  private bump(): void {
    this.version++;
    this.listeners.forEach((f) => f());
  }
}
