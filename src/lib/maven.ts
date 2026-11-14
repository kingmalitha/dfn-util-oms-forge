export const BUILD_MODES = ["fast", "unit", "it", "custom"] as const;
export type BuildMode = (typeof BUILD_MODES)[number];

/** Split an argument string on whitespace, honouring single/double quotes. */
export function splitArgs(input: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

const MODE_ARGS: Record<Exclude<BuildMode, "custom">, string[]> = {
  fast: ["-DskipTests", "-o"],
  unit: ["-o"],
  it: ["-PIntegrationTestL1", "-o"],
};

/**
 * Maven arguments for one tier. Every mode runs `clean install` (batch mode, so no ANSI colours).
 * Order: mode args, then the tier's saved extra args, then the free-form custom args.
 */
export function buildMavenArgs(mode: BuildMode, tierExtraArgs: string, customArgs = ""): string[] {
  const modeArgs = mode === "custom" ? [] : MODE_ARGS[mode];
  const custom = mode === "custom" ? splitArgs(customArgs) : [];
  return ["-B", "clean", "install", ...modeArgs, ...splitArgs(tierExtraArgs), ...custom];
}
