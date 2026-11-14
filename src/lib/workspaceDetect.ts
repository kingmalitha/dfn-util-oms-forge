/**
 * Read-only detection for the new-workspace wizard: what the three tier folders suggest as overrides
 * (artifact module, release label formats). Pure except for the injected reader; brokerage-neutral.
 */
import { propertiesOf, readModules, scanPom } from "./pom";
import type { TierKey } from "./settings";

/** Reads a text file; null when it does not exist or cannot be read. */
export type ReadFile = (path: string) => Promise<string | null>;

export interface TierProbe {
  /** The folder has a readable pom.xml. */
  ok: boolean;
  modules: string[];
  properties: Record<string, string>;
}

/** One detected value the user may accept as an override of the workspace. */
export interface Suggestion {
  id: string;
  /** Dotted path in the profile defaults. */
  path: string;
  title: string;
  value: unknown;
  /** Where it was found. */
  source: string;
}

export interface Detection {
  tiers: Partial<Record<TierKey, TierProbe>>;
  suggestions: Suggestion[];
}

export function pomFile(dir: string, ...rest: string[]): string {
  return [dir.replace(/[\\/]+$/, ""), ...rest, "pom.xml"].join("\\");
}

/**
 * The properties that make up a release label: `<X>_V_Prefix` plus the version property it belongs to.
 * The version is the `_V` property whose stem is the longest proper start of X (CustomOMS -> Custom_V);
 * without one, `<X>_V` itself.
 */
export function labelProperties(props: Record<string, string>): { prefix: string; version: string } | null {
  const names = Object.keys(props);
  for (const name of names) {
    if (!name.endsWith("_V_Prefix")) continue;
    const base = name.slice(0, -"_V_Prefix".length);
    const stems = names
      .filter((n) => n.endsWith("_V") && !n.endsWith("_V_Prefix"))
      .map((n) => n.slice(0, -2))
      .filter((s) => s.length > 0 && s !== base && base.startsWith(s))
      .sort((a, b) => b.length - a.length);
    if (stems.length > 0) return { prefix: name, version: `${stems[0]}_V` };
    if (names.includes(`${base}_V`)) return { prefix: name, version: `${base}_V` };
  }
  return null;
}

/** The first module of a tier whose pom has `<packaging>ear</packaging>` (one level below the root). */
export async function findEarModule(dir: string, modules: string[], read: ReadFile): Promise<string | null> {
  for (const m of modules.slice(0, 80)) {
    const src = await read(pomFile(dir, m));
    if (src && scanPom(src).get("project/packaging")?.text === "ear") return m;
  }
  return null;
}

export async function detectWorkspace(paths: Partial<Record<TierKey, string>>, read: ReadFile): Promise<Detection> {
  const tiers: Detection["tiers"] = {};
  const suggestions: Suggestion[] = [];
  for (const k of ["core", "country", "custom"] as const) {
    const dir = paths[k]?.trim();
    if (!dir) continue;
    const src = await read(pomFile(dir));
    tiers[k] = src ? { ok: true, modules: readModules(src), properties: propertiesOf(scanPom(src)) } : { ok: false, modules: [], properties: {} };
  }
  const custom = tiers.custom;
  const customDir = paths.custom?.trim();
  if (custom?.ok && customDir) {
    const ear = await findEarModule(customDir, custom.modules, read);
    if (ear) {
      suggestions.push(
        { id: "artifact-tier", path: "release.artifact.tier", title: "Artifact tier", value: "custom", source: `${ear}/pom.xml packaging ear` },
        { id: "artifact-module", path: "release.artifact.module", title: "Artifact module", value: ear, source: `${ear}/pom.xml packaging ear` },
      );
    }
  }
  const labels: { tier: TierKey; id: string; path: string; title: string; suffix: string }[] = [
    { tier: "custom", id: "label", path: "release.labelTemplate", title: "Release label template", suffix: "" },
    { tier: "core", id: "core-env", path: "release.note.coreLabelTemplate", title: "Core build environment line", suffix: " (Core)" },
    { tier: "country", id: "country-env", path: "release.note.countryLabelTemplate", title: "Country build environment line", suffix: " (Country)" },
  ];
  for (const l of labels) {
    const t = tiers[l.tier];
    const found = t?.ok ? labelProperties(t.properties) : null;
    if (found) {
      suggestions.push({
        id: l.id,
        path: l.path,
        title: l.title,
        value: `{prop:${found.prefix}}{prop:${found.version}}${l.suffix}`,
        source: `${l.tier} pom.xml properties ${found.prefix} and ${found.version}`,
      });
    }
  }
  return { tiers, suggestions };
}
