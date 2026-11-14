/** Decoding of raw process output. Maven/surefire may emit non-UTF-8 bytes (Windows cp1252). */

const utf8Strict = new TextDecoder("utf-8", { fatal: true });
const cp1252 = new TextDecoder("windows-1252");
const utf8Lossy = new TextDecoder("utf-8", { fatal: false });

/** Decode bytes as UTF-8; if they contain invalid sequences, fall back to windows-1252. Never throws. */
export function decodeBytes(bytes: Uint8Array): string {
  try {
    return utf8Strict.decode(bytes);
  } catch {
    try {
      return cp1252.decode(bytes);
    } catch {
      return utf8Lossy.decode(bytes);
    }
  }
}

/** Normalise whatever the plugin delivers (Uint8Array, number[] or string) to bytes. */
export function toBytes(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  if (typeof chunk === "string") return new TextEncoder().encode(chunk);
  if (Array.isArray(chunk)) return Uint8Array.from(chunk as number[]);
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  return new Uint8Array(0);
}

/**
 * Splits a byte stream into lines. Splitting happens on raw 0x0A bytes before decoding, so a
 * multi-byte character cut across two chunks is reassembled; each complete line is decoded
 * separately (UTF-8, falling back to windows-1252). Trailing CR is stripped.
 */
export class LineDecoder {
  private pending: Uint8Array = new Uint8Array(0);

  constructor(private onLine: (line: string) => void) {}

  push(chunk: unknown): void {
    const bytes = toBytes(chunk);
    if (bytes.length === 0) return;
    let buf = bytes;
    if (this.pending.length > 0) {
      buf = new Uint8Array(this.pending.length + bytes.length);
      buf.set(this.pending, 0);
      buf.set(bytes, this.pending.length);
    }
    let start = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0x0a) {
        this.emit(buf.subarray(start, i));
        start = i + 1;
      }
    }
    this.pending = start < buf.length ? buf.slice(start) : new Uint8Array(0);
  }

  /** Emit any unterminated trailing line (call when the stream ends). */
  flush(): void {
    if (this.pending.length > 0) {
      const p = this.pending;
      this.pending = new Uint8Array(0);
      this.emit(p);
    }
  }

  private emit(bytes: Uint8Array): void {
    this.onLine(decodeBytes(bytes).replace(/\r+$/, ""));
  }
}
