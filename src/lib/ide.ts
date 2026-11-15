/**
 * "Open in IDE" for failed tests: finds the test source file and the failing line, then starts VS Code or IntelliJ.
 * The IDE is started by name from PATH (`code.cmd`, `idea64.exe`): the shell scope in the capabilities lists those
 * programs with validated arguments only, and a scope cannot take a typed program path. If it cannot be started,
 * `path:line` is copied to the clipboard instead.
 */
import { Command } from "@tauri-apps/plugin-shell";
import { exists, readTextFile } from "@tauri-apps/plugin-fs";
import type { FailedTest } from "./reports";
import type { IdeConfig, IdeKind } from "./settings";

const sepOf = (p: string) => (p.includes("/") && !p.includes("\\") ? "/" : "\\");

/** VS Code is the default IDE when `code` answers on PATH, else none. */
export async function detectIdeKind(): Promise<IdeKind> {
  try {
    const out = await Command.create("ide-code-version", ["--version"]).execute();
    return out.code === 0 ? "vscode" : "none";
  } catch {
    return "none";
  }
}

/** `com.x.FooTest$Inner` -> package path `com/x` and outer class `FooTest` (an inner class lives in its outer file). */
export function splitClass(className: string): { pkgPath: string; outer: string; fqOuter: string } {
  const noInner = className.split("$")[0];
  const i = noInner.lastIndexOf(".");
  return { pkgPath: i >= 0 ? noInner.slice(0, i).replace(/\./g, "/") : "", outer: noInner.slice(i + 1), fqOuter: noInner };
}

/** Absolute path of the test class source under the tier folder (src/test/java, then src/it/java), or null when not found. */
export async function resolveTestFile(tierDir: string, module: string, className: string, roots: string[] = ["src/test/java", "src/it/java"]): Promise<string | null> {
  if (!tierDir.trim()) return null;
  const sep = sepOf(tierDir);
  const { pkgPath, outer } = splitClass(className);
  const base = [tierDir.replace(/[\\/]+$/, ""), ...module.split("/").filter(Boolean)].join(sep);
  for (const root of roots) {
    const p = [base, ...root.split("/"), ...pkgPath.split("/").filter(Boolean), `${outer}.java`].join(sep);
    if (await exists(p).catch(() => false)) return p;
  }
  return null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Line of the first stack frame in the test's own class (`at <class>.<method>(<File>.java:<line>)`), or undefined. */
export function frameLine(trace: string, className: string): number | undefined {
  const { fqOuter } = splitClass(className);
  const m = new RegExp(`at\\s+${escapeRe(fqOuter)}(?:\\$[\\w$]*)?\\.[^\\s(]+\\(\\w+\\.java:(\\d+)\\)`).exec(trace);
  return m ? Number(m[1]) : undefined;
}

/** The line to open: from the digest's trace, else from the full trace in the report file, else 1. */
export async function failureLine(tierDir: string, t: FailedTest): Promise<number> {
  const quick = frameLine(t.trace, t.className);
  if (quick) return quick;
  const sep = sepOf(tierDir);
  const base = [tierDir.replace(/[\\/]+$/, ""), ...t.module.split("/").filter(Boolean)].join(sep);
  for (const r of t.source === "failsafe" ? ["failsafe-reports", "surefire-reports"] : ["surefire-reports", "failsafe-reports"]) {
    try {
      const xml = await readTextFile([base, "target", r, `TEST-${t.className}.xml`].join(sep));
      const line = frameLine(xml, t.className);
      if (line) return line;
    } catch {
      // No report for this class here; try the next one.
    }
  }
  return 1;
}

export interface OpenResult {
  ok: boolean;
  /** One line for the user (what happened). */
  message: string;
}

/** Start the IDE at file:line; on any failure copy `path:line` to the clipboard. */
export async function openInIde(ide: IdeConfig, file: string, line: number): Promise<OpenResult> {
  const where = `${file}:${line}`;
  const copy = async (why: string): Promise<OpenResult> => {
    await navigator.clipboard.writeText(where).catch(() => {});
    return { ok: false, message: `${why} Copied ${where} to the clipboard.` };
  };
  if (ide.kind === "none") return copy("No IDE is set (Settings > General).");
  try {
    const cmd =
      ide.kind === "vscode"
        ? Command.create("ide-code", ["-g", where])
        : Command.create("ide-idea", ["--line", String(line), file]);
    const out = await cmd.execute();
    if (out.code !== 0) return copy(`${ide.kind === "vscode" ? "VS Code" : "IntelliJ"} exited with code ${out.code}.`);
    return { ok: true, message: `Opened ${where} in ${ide.kind === "vscode" ? "VS Code" : "IntelliJ"}.` };
  } catch {
    return copy(`${ide.kind === "vscode" ? "code" : "idea64"} could not be started (it must be on PATH).`);
  }
}

/** Open a clicked stack frame (`at pkg.Class.method(File.java:NN)`): its class is looked up in the test module (tests first, then main sources). */
export async function openFrame(ide: IdeConfig, tierDir: string, module: string, frameClass: string, line: number): Promise<OpenResult> {
  const file = await resolveTestFile(tierDir, module, frameClass, ["src/test/java", "src/it/java", "src/main/java"]);
  if (!file) return { ok: false, message: `Source of ${frameClass} not found in ${module || "the tier folder"}.` };
  return openInIde(ide, file, line);
}

/** Resolve and open one failed test (the line comes from its stack trace). */
export async function openFailedTest(ide: IdeConfig, tierDir: string, t: FailedTest, lineOverride?: number): Promise<OpenResult> {
  const file = await resolveTestFile(tierDir, t.module, t.className);
  if (!file) return { ok: false, message: `Source file of ${t.className} not found under ${t.module || "the tier folder"} (src/test/java, src/it/java).` };
  return openInIde(ide, file, lineOverride ?? (await failureLine(tierDir, t)));
}
