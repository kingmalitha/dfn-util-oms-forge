import { appDataDir, join } from "@tauri-apps/api/path";
import { mkdir, writeTextFile } from "@tauri-apps/plugin-fs";
import { CUSTOM_MODE, TEST_MODE, type BuildMode } from "./maven";
import type { RunResult, TierResult, TierSelection, LogStream } from "./runner";
import { TIER_KEYS, type TierKey } from "./settings";
import { LIVE_FILE, SUMMARY_FILE, buildSummary } from "./summary";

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

/** File-name part of a mode name: lowercased, non-alphanumerics to '-', trimmed. */
export function modeSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "build";
}

export interface RunMeta {
  profile: string;
  mode: BuildMode;
  /** Display name of the mode (settings), used for the log file names. */
  modeName?: string;
  customArgs?: string;
  selection: TierSelection;
  /** True when the run left out the tiers' skip modules. */
  skipPackaging?: boolean;
  /** Modules picked per tier (`-pl`), restored by "Rerun same". */
  modules?: Partial<Record<TierKey, string[]>>;
  /** Whether `-am` was added for the picked modules (recorded with modules). */
  alsoMake?: boolean;
  /** Exact per-tier arguments of a single-test run. */
  argsOverride?: Partial<Record<TierKey, string[]>>;
  /** Id of the release this run is a step of (History groups it under the release row). */
  release?: string;
  /** "failed-rerun": the run only re-ran earlier failed tests. */
  kind?: "failed-rerun";
  startedAt: number;
}

const FLUSH_MS = 1000;
const HEARTBEAT_TICKS = 10;
const MAX_ERROR_LINES = 400;

/**
 * Persists one run to <appData>/runs/<yyyyMMdd-HHmmss>/: per-tier `<tier>-<mode>.log`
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
  private runId: string;
  private ticks = 0;
  private done = false;
  /** [ERROR] lines per tier (capped), for the summary's compile errors. */
  private errorLines = new Map<TierKey, string[]>();

  /** `labels`: display label per tier, written into summary.json. */
  constructor(meta: RunMeta, private labels: Partial<Record<TierKey, string>> = {}) {
    this.meta = meta;
    this.runId = runFolderName(new Date(meta.startedAt));
  }

  async init(): Promise<void> {
    this.dir = await join(await appDataDir(), "runs", this.runId);
    await mkdir(this.dir, { recursive: true });
    await this.writeJson("running");
    await this.writeSummary("running").catch((e) => console.error("summary write failed", e));
    this.timer = setInterval(() => {
      this.flush();
      // Heartbeat so a waiting MCP server can tell a live run from an interrupted one.
      if (++this.ticks % HEARTBEAT_TICKS === 0) this.enqueue(() => this.writeSummary("running"));
    }, FLUSH_MS);
  }

  log(tier: TierKey | null, line: string, _stream: LogStream): void {
    if (!this.dir) return;
    if (tier && line.startsWith("[ERROR]")) {
      let errs = this.errorLines.get(tier);
      if (!errs) this.errorLines.set(tier, (errs = []));
      if (errs.length < MAX_ERROR_LINES) errs.push(line);
    }
    const file = tier ? this.logName(tier) : "run.log";
    let buf = this.pending.get(file);
    if (!buf) this.pending.set(file, (buf = []));
    buf.push(line);
  }

  setJava(v: string): void {
    this.javaVersion = v;
  }

  /** `<tier>-<mode>.log`; failed re-runs, single tests and custom args get "rerun", "test" and "custom". */
  private logName(tier: TierKey): string {
    const m = this.meta;
    const slug = m.kind === "failed-rerun" ? "rerun" : m.mode === CUSTOM_MODE || m.mode === TEST_MODE ? m.mode : modeSlug(m.modeName || m.mode);
    return `${tier}-${slug}.log`;
  }

  tier(res: TierResult): void {
    const r = { ...res, log: this.logName(res.tier) };
    const i = this.tiers.findIndex((t) => t.tier === r.tier);
    if (i >= 0) this.tiers[i] = r;
    else this.tiers.push(r);
    if (this.dir && !this.done) this.enqueue(() => this.writeSummary("running"));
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
          modules: digest.modules,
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

  /** summary.json of the run plus live.json (the app-wide pointer to the active run) for the MCP server. */
  private async writeSummary(status: string): Promise<void> {
    const endedAt = status === "running" ? undefined : Date.now();
    const summary = buildSummary({
      runId: this.runId,
      dir: this.dir,
      workspace: this.meta.profile,
      mode: this.meta.mode,
      selection: this.meta.selection,
      release: this.meta.release,
      status,
      startedAt: this.meta.startedAt,
      endedAt,
      javaVersion: this.javaVersion,
      tiers: this.tiers,
      labels: this.labels,
      errorLines: this.errorLines,
    });
    await writeTextFile(await join(this.dir, SUMMARY_FILE), JSON.stringify(summary, null, 2));
    const live = { runId: this.runId, dir: this.dir, status, startedAt: this.meta.startedAt, endedAt, updatedAt: Date.now() };
    await writeTextFile(await join(await appDataDir(), LIVE_FILE), JSON.stringify(live));
  }

  /** Flush remaining lines and write the final run.json and summary.json. */
  async finish(result: RunResult): Promise<void> {
    if (!this.dir) return;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.done = true;
    this.flush();
    for (const t of result.tiers) this.tier(t);
    this.enqueue(() => this.writeJson(result.status));
    this.enqueue(() => this.writeSummary(result.status));
    await this.chain;
  }
}
