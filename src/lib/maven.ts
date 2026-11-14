import type { BuildModeConfig, Settings } from "./settings";

/** Id of the built-in free-form mode (args typed on the run screen). */
export const CUSTOM_MODE = "custom";
/** A configured mode id, or CUSTOM_MODE. */
export type BuildMode = string;

/** Split an argument string on whitespace, honouring single/double quotes. */
export function splitArgs(input: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

type MavenConfig = Pick<Settings, "buildBase" | "offline" | "buildModes">;

export function findMode(cfg: MavenConfig, id: BuildMode): BuildModeConfig | undefined {
  return cfg.buildModes.find((m) => m.id === id);
}

/**
 * Maven arguments for one tier: `-B` + base goals, mode args, `-o` (if offline), the tier's saved
 * extra args, then free-form custom args. `-B` (batch mode) avoids ANSI colours in the logs.
 */
export function buildMavenArgs(cfg: MavenConfig, mode: BuildMode, tierExtraArgs: string, customArgs = ""): string[] {
  const isCustom = mode === CUSTOM_MODE;
  const modeArgs = isCustom ? [] : splitArgs(findMode(cfg, mode)?.args ?? "");
  return [
    "-B",
    ...splitArgs(cfg.buildBase),
    ...modeArgs,
    ...(cfg.offline ? ["-o"] : []),
    ...splitArgs(tierExtraArgs),
    ...(isCustom ? splitArgs(customArgs) : []),
  ];
}

/** Full command line text; `tierExtraArgs` may be a placeholder such as "<tier extraArgs>". */
export function formatCommand(args: string[]): string {
  return `mvn ${args.join(" ")}`;
}

/** Profile args (`-P...`, `-D...`) of a mode, for reuse in rerun commands. */
export function modeArgsText(cfg: MavenConfig, mode: BuildMode): string {
  const m = findMode(cfg, mode);
  return m ? m.args.trim() : "";
}
