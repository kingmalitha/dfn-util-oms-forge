import { appDataDir, join } from "@tauri-apps/api/path";
import { mkdir, writeTextFile } from "@tauri-apps/plugin-fs";
import type { BuildMode } from "./maven";
import type { RunResult, TierResult, TierSelection, LogStream } from "./runner";
import { TIER_KEYS, type TierKey } from "./settings";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** yyyyMMdd-HHmmss in local time. */
export function runFolderName(d = new Date()): string {
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

export interface RunMeta {
  profile: string;
  mode: BuildMode;
  customArgs?: string;
  selection: TierSelection;
  /** True when the run left out the tiers' skip modules. */
  skipPackaging?: boolean;
  startedAt: number;
}

const FLUSH_MS = 1000;

/**
 * Persists one run to <appData>/runs/<yyyyMMdd-HHmmss>/: per-tier `<tier>.log`
 * (appended in batches), `run.json` (written at start and at the end).
 * Run-level lines (tier = null) go to `run.log`.
 */
export class RunRecorder {
  dir = "";
  private pending = new Map<string, string[]>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private tiers: TierResult[] = [];
  private meta: RunMeta;
  private javaVersion?: string;

  constructor(meta: RunMeta) {
    this.meta = meta;
  }

  async init(): Promise<void> {
    this.dir = await join(await appDataDir(), "runs", runFolderName(new Date(this.meta.startedAt)));
    await mkdir(this.dir, { recursive: true });
    await this.writeJson("running");
    this.timer = setInterval(() => this.flush(), FLUSH_MS);
  }

  log(tier: TierKey | null, line: string, _stream: LogStream): void {
    if (!this.dir) return;
    const file = `${tier ?? "run"}.log`;
    let buf = this.pending.get(file);
    if (!buf) this.pending.set(file, (buf = []));
    buf.push(line);
  }

  setJava(v: string): void {
    this.javaVersion = v;
  }

  tier(r: TierResult): void {
    const i = this.tiers.findIndex((t) => t.tier === r.tier);
    if (i >= 0) this.tiers[i] = r;
    else this.tiers.push(r);
  }

  private enqueue(fn: () => Promise<unknown>): void {
    this.chain = this.chain.then(fn).catch((e) => console.error("run log write failed", e));
  }

  private flush(): void {
    for (const [file, lines] of this.pending) {
      if (lines.length === 0) continue;
      const text = lines.join("\n") + "\n";
      this.pending.set(file, []);
      this.enqueue(async () => writeTextFile(await join(this.dir, file), text, { append: true }));
    }
  }

  private async writeJson(status: string): Promise<void> {
    const ordered = TIER_KEYS.map((k) => this.tiers.find((t) => t.tier === k))
      .filter((t): t is TierResult => !!t)
      // Persist the digest as a summary (counts + failed test ids), not full traces.
      .map(({ digest, ...rest }) => ({
        ...rest,
        digest: digest && {
          tests: digest.tests,
          failures: digest.failures,
          errors: digest.errors,
          skipped: digest.skipped,
          failed: digest.failed.map((f) => ({
            id: `${f.className}#${f.method}`,
            module: f.module,
            kind: f.kind,
            source: f.source,
          })),
        },
      }));
    const json = {
      ...this.meta,
      status,
      javaVersion: this.javaVersion,
      endedAt: status === "running" ? undefined : Date.now(),
      tiers: ordered,
    };
    await writeTextFile(await join(this.dir, "run.json"), JSON.stringify(json, null, 2));
  }

  /** Flush remaining lines and write the final run.json. */
  async finish(result: RunResult): Promise<void> {
    if (!this.dir) return;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.flush();
    for (const t of result.tiers) this.tier(t);
    this.enqueue(() => this.writeJson(result.status));
    await this.chain;
  }
}
