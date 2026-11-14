/**
 * Minimal read-only POM reader (pure logic, no DOM and no I/O). It scans the raw text so that every
 * element value comes with its 1-based line number, which a DOM parser cannot give.
 */
import type { TierKey } from "./settings";

export interface PomNode {
  /** Trimmed text of a leaf element ("" for empty elements). */
  text: string;
  /** 1-based line of the element's opening tag. */
  line: number;
}

/** Leaf elements of a POM keyed by their path, e.g. `project/parent/version` (first occurrence wins). */
export type PomElements = Map<string, PomNode>;

export function scanPom(source: string): PomElements {
  // Blank comments with spaces (newlines kept) so tags inside them are ignored and lines stay correct.
  const text = source.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\r\n]/g, " "));
  const out: PomElements = new Map();
  const stack: { name: string; line: number; contentStart: number; hasChild: boolean }[] = [];
  const tag = /<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|<[?!][^>]*>/g;
  let line = 1;
  let scanned = 0;
  const lineAt = (index: number): number => {
    for (; scanned < index; scanned++) if (text.charCodeAt(scanned) === 10) line++;
    return line;
  };
  const record = (path: string, node: PomNode) => {
    if (!out.has(path)) out.set(path, node);
  };
  for (let m = tag.exec(text); m; m = tag.exec(text)) {
    const [, closing, name, , selfClosing] = m;
    if (!name) continue; // declaration or processing instruction
    if (closing) {
      const top = stack.pop();
      if (!top) continue;
      if (!top.hasChild) {
        const path = [...stack.map((s) => s.name), top.name].join("/");
        record(path, { text: text.slice(top.contentStart, m.index).trim(), line: top.line });
      }
      continue;
    }
    const parent = stack[stack.length - 1];
    if (parent) parent.hasChild = true;
    const startLine = lineAt(m.index);
    if (selfClosing) {
      record([...stack.map((s) => s.name), name].join("/"), { text: "", line: startLine });
    } else {
      stack.push({ name, line: startLine, contentStart: m.index + m[0].length, hasChild: false });
    }
  }
  return out;
}

/** Property values from `project/properties/*`. */
export function propertiesOf(elements: PomElements): Record<string, string> {
  const props: Record<string, string> = {};
  const prefix = "project/properties/";
  for (const [path, node] of elements) {
    if (path.startsWith(prefix) && !path.slice(prefix.length).includes("/")) props[path.slice(prefix.length)] = node.text;
  }
  return props;
}

export interface Resolved {
  value: string;
  /** Property names that could not be resolved (left as `${name}` in `value`). */
  unresolved: string[];
}

/** Resolve `${prop}` references recursively. Empty properties resolve to "". Cycles stay unresolved. */
export function resolveProps(value: string, props: Record<string, string>, trail: string[] = []): Resolved {
  const unresolved: string[] = [];
  const result = value.replace(/\$\{([^}]+)\}/g, (whole, name: string) => {
    if (trail.includes(name) || !Object.prototype.hasOwnProperty.call(props, name)) {
      unresolved.push(name);
      return whole;
    }
    const inner = resolveProps(props[name], props, [...trail, name]);
    unresolved.push(...inner.unresolved);
    return inner.value;
  });
  return { value: result, unresolved: [...new Set(unresolved)] };
}

export interface VersionPaths {
  ownVersionPath: string;
  parentVersionPath: string;
  parentArtifactPath: string;
}

export interface TierPom {
  tier: TierKey;
  /** Absolute path of the root pom.xml. */
  file: string;
  groupId: string;
  artifactId: string;
  /** Own version with properties resolved ("" when not found). */
  version: string;
  /** Own version as written in the file. */
  rawVersion: string;
  versionLine: number;
  parent?: {
    groupId: string;
    artifactId: string;
    /** Parent version with properties resolved. */
    version: string;
    rawVersion: string;
    line: number;
  };
  /** Properties this tier sees: inherited from the lower tier's root POM, overlaid with its own. */
  properties: Record<string, string>;
  /** Properties that could not be resolved in the version fields. */
  unresolved: string[];
}

/** Sibling of `path` with the last segment replaced, e.g. project/parent/artifactId -> project/parent/groupId. */
function sibling(path: string, name: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? name : `${path.slice(0, i)}/${name}`;
}

/**
 * Read one tier's root POM. `inherited` are the properties of the lower tier (Maven parent chain);
 * the tier's own properties override them.
 */
export function readTierPom(
  tier: TierKey,
  file: string,
  source: string,
  paths: VersionPaths,
  inherited: Record<string, string> = {},
): TierPom {
  const el = scanPom(source);
  const properties = { ...inherited, ...propertiesOf(el) };
  const unresolved: string[] = [];
  const own = el.get(paths.ownVersionPath);
  const ownResolved = resolveProps(own?.text ?? "", properties);
  unresolved.push(...ownResolved.unresolved);
  const parentVersion = el.get(paths.parentVersionPath);
  const parentArtifact = el.get(paths.parentArtifactPath);
  let parent: TierPom["parent"];
  if (parentVersion || parentArtifact) {
    const pr = resolveProps(parentVersion?.text ?? "", properties);
    unresolved.push(...pr.unresolved);
    parent = {
      groupId: el.get(sibling(paths.parentArtifactPath, "groupId"))?.text ?? "",
      artifactId: parentArtifact?.text ?? "",
      version: pr.value,
      rawVersion: parentVersion?.text ?? "",
      line: parentVersion?.line ?? parentArtifact?.line ?? 0,
    };
  }
  return {
    tier,
    file,
    groupId: el.get("project/groupId")?.text ?? parent?.groupId ?? "",
    artifactId: el.get("project/artifactId")?.text ?? "",
    version: ownResolved.value,
    rawVersion: own?.text ?? "",
    versionLine: own?.line ?? 0,
    parent,
    properties,
    unresolved: [...new Set(unresolved)],
  };
}

/**
 * Module directory names from the root POM's own `<modules>` (not the ones inside `<profiles>`),
 * in file order. These are what `-pl !<dir>` accepts.
 */
export function readModules(source: string): string[] {
  const text = source.replace(/<!--[\s\S]*?-->/g, "").replace(/<profiles>[\s\S]*?<\/profiles>/g, "");
  const block = /<modules>([\s\S]*?)<\/modules>/.exec(text)?.[1] ?? "";
  return [...block.matchAll(/<module>\s*([^<]*?)\s*<\/module>/g)].map((m) => m[1]).filter(Boolean);
}
