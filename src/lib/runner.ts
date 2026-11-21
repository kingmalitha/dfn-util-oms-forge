import { Command, type Child } from "@tauri-apps/plugin-shell";
import { exists } from "@tauri-apps/plugin-fs";
import { TIER_KEYS, getActiveProfile, getProfileJdk, tierPath, type Settings, type TierConfig, type TierKey } from "./settings";
import { collectTierDigest, type ReportDigest } from "./reports";
import { collectCrashFiles, isCrashLine, type CrashFile } from "./crash";
import { LineDecoder, decodeBytes, toBytes } from "./decode";
import { buildMavenArgs, formatCommand, perfArgsFor, type BuildMode } from "./maven";
import { readHead } from "./git";
import { parseReactorSummary, type ModuleTime } from "./reactor";

export type TierStatus = "idle" | "running" | "passed" | "failed" | "skipped" | "cancelled";

export type TierSelection =
  | { kind: "all" }
  | { kind: "from"; tier: TierKey }
  | { kind: "single"; tier: TierKey };

export interface TierResult {
  tier: TierKey;
  status: TierStatus;
  /** Epoch ms; set when the tier starts. */
  startedAt?: number;
  durationMs?: number;
  /** Exit code of mvn, when it ran to completion. */
  exitCode?: number | null;
  /** Short failure reason (Maven's failed goal, or a spawn/preflight error). */
  reason?: string;
  /** Log file name in the run folder (`<tier>-<mode>.log`; absent on older runs, which used `<tier>.log`). */
  log?: string;
  /** Absolute tier folder the command ran in. */
  path?: string;
  /** The command line that was run, for display. */
  command?: string;
  /** Full git HEAD of the tier folder when its build started (absent on older runs or when git could not read it). */
  head?: string;
  /** Failed-test digest parsed from surefire/failsafe reports (after the tier ran). */
  digest?: ReportDigest;
  /** True when the log showed a forked VM crash. */
  crashed?: boolean;
  /** Crash files copied into the run folder. */
  crashFiles?: CrashFile[];
  /** Per-module rows of Maven's Reactor Summary (absent when the log had none). */
  modules?: ModuleTime[];
}

export type LogStream = "stdout" | "stderr" | "info";

export interface RunOptions {
  mode: BuildMode;
  /** Free-form Maven arguments, used when mode is "custom". */
  customArgs?: string;
  selection: TierSelection;
  /** Leave out each tier's configured skip modules (`-pl !A,!B`). Default off. */
  skipPackaging?: boolean;
  /** Modules to build per tier (`-pl A,B`); a tier with none builds whole. Not combined with skipPackaging for that tier. */
  modules?: Partial<Record<TierKey, string[]>>;
  /** With modules: also make the upstream modules (`-am`). Default on. */
  alsoMake?: boolean;
  /** Exact Maven arguments per tier (test runs); replaces the mode, scope and extra args. Tiers without an entry are skipped. */
  argsOverride?: Partial<Record<TierKey, string[]>>;
  /** Marks a run that only re-runs earlier failed tests (all failing tiers run even if one fails). */
  kind?: "failed-rerun";
  /** Run folder; when set, crash files are collected into <runDir>/crash. */
  runDir?: string;
  /** Called whenever a tier's result changes (status, duration, reason). */
  onTier?: (result: TierResult) => void;
  /** Called per output line. tier is null for run-level messages (e.g. java -version). */
  onLog?: (tier: TierKey | null, line: string, stream: LogStream) => void;
}

export interface RunResult {
  status: "passed" | "failed" | "cancelled";
  tiers: TierResult[];
  javaVersion?: string;
}

/** Tiers to build, in build order, for a selection. */
export function selectedTiers(sel: TierSelection): TierKey[] {
  if (sel.kind === "all") return [...TIER_KEYS];
  if (sel.kind === "single") return [sel.tier];
  return TIER_KEYS.slice(TIER_KEYS.indexOf(sel.tier));
}

// Fallback so cmd.exe and system tools resolve; JDK and Maven bins go first.
const SYSTEM_PATH = "C:\\Windows\\System32;C:\\Windows";

/** Environment for spawned processes: JAVA_HOME and PATH with the JDK and Maven first; MAVEN_OPTS only when set. */
export function buildEnv(javaHome: string, mavenHome: string, mavenOpts = ""): Record<string, string> {
  const javaBin = `${javaHome.replace(/[\\/]+$/, "")}\\bin`;
  const mvnBin = `${mavenHome.replace(/[\\/]+$/, "")}\\bin`;
  return {
    JAVA_HOME: javaHome,
    MAVEN_HOME: mavenHome,
    PATH: `${javaBin};${mvnBin};${SYSTEM_PATH}`,
    ...(mavenOpts.trim() ? { MAVEN_OPTS: mavenOpts.trim() } : {}),
  };
}

/** Extract the version from a `java -version` first line, e.g. `openjdk version "1.8.0_342"` -> `1.8.0_342`. */
export function parseJavaVersion(line: string): string {
  return /"([^"]+)"/.exec(line)?.[1] ?? line;
}

/** Run `java -version` with a JDK; returns the first line and the parsed version. Throws if it fails. */
export async function verifyJava(javaHome: string, mavenHome: string): Promise<{ line: string; version: string }> {
  if (!javaHome.trim()) throw new Error("JDK path is empty");
  // Raw bytes: decode ourselves so non-UTF-8 output cannot make the plugin throw.
  const out = await Command.create("java", ["-version"], {
    env: buildEnv(javaHome, mavenHome),
    encoding: "raw",
  }).execute();
  const stderr = decodeBytes(toBytes(out.stderr));
  const stdout = decodeBytes(toBytes(out.stdout));
  if (out.code !== 0) throw new Error(`java -version exited with ${out.code}: ${stderr || stdout}`);
  // java prints its version on stderr.
  const text = (stderr || stdout).trim();
  const line = (text.split(/\r?\n/)[0] ?? text).trim();
  return { line, version: parseJavaVersion(line) };
}

/** Pull a short failure reason out of Maven [ERROR] lines. */
function failureReason(errors: string[]): string | undefined {
  const goal = errors.find((l) => l.startsWith("[ERROR] Failed to execute goal"));
  const line =
    goal ?? errors.find((l) => /^\[ERROR\]\s+\S/.test(l) && !/^\[ERROR\]\s+(->|For more|Re-run|To see|Help)/.test(l));
  return line?.replace(/^\[ERROR\]\s*/, "").trim();
}

export class BuildRun {
  private cancelled = false;
  private child: Child | null = null;
  private javaHome = "";
  private tiers = new Map<TierKey, TierResult>();

  constructor(
    private settings: Settings,
    private opts: RunOptions,
  ) {}

  private update(tier: TierKey, patch: Partial<TierResult>): void {
    const next = { ...this.tiers.get(tier)!, ...patch };
    this.tiers.set(tier, next);
    this.opts.onTier?.(next);
  }

  /** Stop the run: kill the running Maven process tree; remaining tiers are skipped. */
  async cancel(): Promise<void> {
    this.cancelled = true;
    const pid = this.child?.pid;
    if (pid === undefined) return;
    await Command.create("taskkill", ["/PID", String(pid), "/T", "/F"]).execute();
  }

  async start(): Promise<RunResult> {
    const { settings, opts } = this;
    const profile = getActiveProfile(settings);
    const selected = selectedTiers(opts.selection);
    for (const t of TIER_KEYS) {
      this.tiers.set(t, { tier: t, status: "idle" });
      opts.onTier?.(this.tiers.get(t)!);
    }
    const results = () => TIER_KEYS.map((t) => this.tiers.get(t)!);

    const jdk = getProfileJdk(settings, profile);
    let javaVersion: string;
    try {
      if (!jdk) throw new Error("no JDK configured for this profile");
      javaVersion = (await verifyJava(jdk.path, settings.mavenHome)).line;
      this.javaHome = jdk.path;
      opts.onLog?.(null, `JDK: ${jdk.name} (JAVA_HOME=${jdk.path})`, "info");
      opts.onLog?.(null, javaVersion, "info");
    } catch (e) {
      const reason = `JDK check failed: ${e instanceof Error ? e.message : String(e)}`;
      opts.onLog?.(null, reason, "info");
      for (const t of selected) this.update(t, { status: "skipped", reason });
      return { status: "failed", tiers: results() };
    }

    let failed = false;
    for (const tier of selected) {
      if (this.cancelled || (failed && !settings.continueOnFailure && opts.kind !== "failed-rerun") || (opts.argsOverride && !opts.argsOverride[tier])) {
        this.update(tier, { status: "skipped" });
        continue;
      }
      const ok = await this.runTier(tier, tierPath(profile, tier), profile.tiers[tier]);
      if (!ok) failed = true;
    }

    const status = this.cancelled ? "cancelled" : failed ? "failed" : "passed";
    return { status, tiers: results(), javaVersion };
  }

  private async runTier(tier: TierKey, cwd: string, cfg: TierConfig): Promise<boolean> {
    const { settings, opts } = this;
    const args =
      opts.argsOverride?.[tier] ??
      buildMavenArgs(
        settings,
        opts.mode,
        cfg.extraArgs,
        opts.customArgs,
        perfArgsFor(cfg, { skipPackaging: opts.skipPackaging, modules: opts.modules?.[tier], alsoMake: opts.alsoMake }),
      );
    const command = formatCommand(args);
    const startedAt = Date.now();
    this.update(tier, { status: "running", startedAt, command, path: cwd });
    const log = (line: string, stream: LogStream) => opts.onLog?.(tier, line, stream);
    const finish = (status: TierStatus, patch: Partial<TierResult> = {}) =>
      this.update(tier, { status, durationMs: Date.now() - startedAt, ...patch });

    if (!(await exists(cwd).catch(() => false))) {
      const reason = `Tier folder not found: ${cwd}`;
      log(reason, "info");
      finish("failed", { reason });
      return false;
    }
    // The commit being built (Smart build compares against it later); unknown when git cannot read the folder.
    const head = await readHead(cwd);
    if (head) this.update(tier, { head });
    log(`> ${cwd}`, "info");
    log(`> ${command}`, "info");

    const errors: string[] = [];
    let crashed = false;
    const summary: string[] = [];
    // Raw bytes: Maven/surefire may emit non-UTF-8 (cp1252) output, which the plugin's own
    // UTF-8 decoding rejects. LineDecoder splits lines on bytes and decodes each one leniently.
    const cmd = Command.create("mvn", args, {
      cwd,
      env: buildEnv(this.javaHome, settings.mavenHome, settings.mavenOpts),
      encoding: "raw",
    });
    const onLine = (stream: LogStream) => (line: string) => {
      if (line.startsWith("[ERROR]")) errors.push(line);
      if (isCrashLine(line)) crashed = true;
      if (line.includes("Reactor Summary") || summary.length > 0) summary.push(line);
      log(line, stream);
    };
    const out = new LineDecoder(onLine("stdout"));
    const err = new LineDecoder(onLine("stderr"));
    cmd.stdout.on("data", (c) => out.push(c));
    cmd.stderr.on("data", (c) => err.push(c));

    const outcome = await new Promise<{ code: number | null } | { error: string }>((resolve) => {
      cmd.on("close", ({ code }) => {
        out.flush();
        err.flush();
        resolve({ code });
      });
      // Stream/IO errors do not decide the tier: only close (exit code) does. Maven may still be running.
      cmd.on("error", (e) => log(`Process stream error (build continues): ${String(e)}`, "info"));
      cmd.spawn().then(
        (child) => {
          this.child = child;
          // Cancel requested while spawning: kill straight away.
          if (this.cancelled) void this.cancel();
        },
        (e) => resolve({ error: e instanceof Error ? e.message : String(e) }),
      );
    });
    this.child = null;

    const extras = async (): Promise<Partial<TierResult>> => {
      const patch: Partial<TierResult> = {};
      const modules = parseReactorSummary(summary);
      if (modules.length > 0) patch.modules = modules;
      try {
        const digest = await collectTierDigest(cwd);
        if (digest.tests > 0) patch.digest = digest;
      } catch (e) {
        log(`Test report parsing failed: ${e instanceof Error ? e.message : String(e)}`, "info");
      }
      if (crashed) {
        patch.crashed = true;
        if (opts.runDir) {
          try {
            patch.crashFiles = await collectCrashFiles(cwd, opts.runDir, tier, startedAt);
            log(`Forked VM crash detected; ${patch.crashFiles.length} crash file(s) collected.`, "info");
          } catch (e) {
            log(`Crash collection failed: ${e instanceof Error ? e.message : String(e)}`, "info");
          }
        }
      }
      return patch;
    };

    if ("error" in outcome) {
      log(outcome.error, "info");
      finish("failed", { reason: outcome.error });
      return false;
    }
    if (this.cancelled) {
      finish("cancelled", { exitCode: outcome.code });
      return false;
    }
    if (outcome.code === 0) {
      finish("passed", { exitCode: 0, ...(await extras()) });
      return true;
    }
    finish("failed", {
      exitCode: outcome.code,
      reason: failureReason(errors) ?? `mvn exited with code ${outcome.code}`,
      ...(await extras()),
    });
    return false;
  }
}

/** Create a run; call `.start()` to execute and `.cancel()` to stop it. */
export function createRun(settings: Settings, opts: RunOptions): BuildRun {
  return new BuildRun(settings, opts);
}
