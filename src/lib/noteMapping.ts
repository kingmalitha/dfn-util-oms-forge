/**
 * Release note template mapping: find the placeholders of a Word template and say, per placeholder, where its value comes from.
 * The value sources are a closed list in this file (fixed fields, lists, fixed text, ask when generating, variables, empty);
 * a mapping is plain data and is never executed. No Tauri imports, so a plain node script can run it.
 */
import type { NoteData } from "./noteDoc";
import type { NoteMapEntry, NoteMapping, NoteVariable } from "./settings";

export const DEFAULT_DATE_FORMAT = "dd/MM/yyyy";

export type FixedField = "label" | "lastLabel" | "client" | "baseline" | "branch" | "coreVersion" | "countryVersion" | "workspace" | "today";
export type ListName = "history" | "newFeatures" | "changed" | "removed" | "defects";

export const FIXED_FIELDS: { id: FixedField; label: string }[] = [
  { id: "label", label: "Release label" },
  { id: "lastLabel", label: "Previous release label" },
  { id: "client", label: "Client" },
  { id: "baseline", label: "Baseline" },
  { id: "branch", label: "Branch" },
  { id: "coreVersion", label: "Core version" },
  { id: "countryVersion", label: "Country version" },
  { id: "workspace", label: "Workspace name" },
  { id: "today", label: "Today's date" },
];

export const LISTS: { id: ListName; label: string; fields: string[] }[] = [
  { id: "history", label: "Revision history", fields: ["date", "version", "description", "author"] },
  { id: "newFeatures", label: "New features", fields: ["reference", "description", "type", "link"] },
  { id: "changed", label: "Changed features", fields: ["reference", "description", "type", "link"] },
  { id: "removed", label: "Removed features", fields: ["reference", "description", "type", "link"] },
  { id: "defects", label: "Defects fixed", fields: ["reference", "description", "type", "link"] },
];

const listDef = (id: string) => LISTS.find((l) => l.id === id);

/** Normalized template-name synonyms (see `normName`). */
const FIELD_SYN: Record<FixedField, string[]> = {
  label: ["label", "releaseno", "releasenumber", "releaselabel", "releaselabelnumber", "release", "releaseversion"],
  lastLabel: ["lastlabel", "prev", "previous", "previouslabel", "prevlabel", "previousrelease", "prevrelease", "lastrelease", "previousversion"],
  client: ["client", "customer", "brokerage"],
  baseline: ["baseline"],
  branch: ["branch"],
  coreVersion: ["coreversion", "corever", "corebuild", "coreenv"],
  countryVersion: ["countryversion", "countryver", "countrybuild", "countryenv"],
  workspace: ["workspace", "profile"],
  today: ["today", "currentdate", "date", "releasedate", "generateddate"],
};
const LIST_SYN: Record<ListName, string[]> = {
  history: ["history", "revisionhistory", "revisions", "versionhistory"],
  newFeatures: ["newfeatures", "newfeature", "features", "new"],
  changed: ["changed", "changes", "changedfeatures", "featureschanged", "chg"],
  removed: ["removed", "removedfeatures", "featuresremoved"],
  defects: ["defects", "bugs", "defectsfixed", "fixes", "bug", "bugfixes"],
};
const ITEM_SYN: Record<string, string[]> = {
  reference: ["reference", "ref", "key", "jira", "jiraid", "jirakey", "ticket", "id", "issue"],
  description: ["description", "title", "summary", "desc", "text"],
  type: ["type"],
  link: ["link", "url"],
  date: ["date"],
  version: ["version"],
  author: ["author"],
};

/** Case, underscore, dash and space insensitive form of a name. */
export const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Source ids: field:<FixedField>, list:<ListName>, item:<field of the loop's list>, text, ask, var:<name>, empty. */
export const sourceKind = (s: string): string => s.split(":")[0];
export const sourceArg = (s: string): string => s.slice(s.indexOf(":") + 1);

/** The source a name matches by itself (no explicit mapping), or null. `loopList` is the list a loop is mapped to (for inner tags). */
export function autoSource(tag: string, variables: NoteVariable[], opts: { loop?: boolean; loopList?: string } = {}): string | null {
  const n = normName(tag);
  if (!n) return null;
  if (opts.loop) {
    const l = LISTS.find((x) => LIST_SYN[x.id].includes(n));
    return l ? `list:${l.id}` : null;
  }
  if (opts.loopList) {
    const def = listDef(opts.loopList);
    const f = def?.fields.find((x) => ITEM_SYN[x]?.includes(n));
    if (f) return `item:${f}`;
  }
  const f = FIXED_FIELDS.find((x) => FIELD_SYN[x.id].includes(n));
  if (f) return `field:${f.id}`;
  const v = variables.find((x) => normName(x.name) === n);
  return v ? `var:${v.name}` : null;
}

export interface TemplateTag {
  name: string;
  /** A section ({#name}...{/name}). */
  loop: boolean;
  /** Tags used inside the section, in order. */
  inner: string[];
}

/** The placeholders of a template's text (`scanTemplate` in noteDoc.ts reads it from the .docx): single tags and sections with their inner tags (default delimiters { }). */
export function scanText(text: string): TemplateTag[] {
  const out = new Map<string, TemplateTag>();
  const get = (name: string, loop: boolean): TemplateTag => {
    const key = `${loop ? "#" : ""}${name}`;
    let t = out.get(key);
    if (!t) out.set(key, (t = { name, loop, inner: [] }));
    return t;
  };
  const stack: string[] = [];
  for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
    const c = m[1].trim();
    if (!c) continue;
    if (c[0] === "#" || c[0] === "^") {
      const name = c.slice(1).trim();
      if (!name) continue;
      get(name, true);
      stack.push(name);
    } else if (c[0] === "/") {
      stack.pop();
    } else {
      const name = c.replace(/^[@%]\s*/, "");
      if (!name || name.startsWith("=")) continue;
      const top = stack[stack.length - 1];
      if (top === undefined) get(name, false);
      else {
        const t = get(top, true);
        if (!t.inner.includes(name)) t.inner.push(name);
      }
    }
  }
  // A tag used both as a section and as a single tag is shown once, as the section.
  const loops = new Set([...out.values()].filter((t) => t.loop).map((t) => t.name));
  return [...out.values()].filter((t) => t.loop || !loops.has(t.name));
}

/** Date text from a pattern: yyyy yy MMMM MMM MM M dd d HH H mm ss (anything else is kept as is). */
export function formatDate(d: Date, format: string): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, "0");
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const map: Record<string, string> = {
    yyyy: String(d.getFullYear()),
    yy: p(d.getFullYear() % 100),
    MMMM: months[d.getMonth()],
    MMM: months[d.getMonth()].slice(0, 3),
    MM: p(d.getMonth() + 1),
    M: String(d.getMonth() + 1),
    dd: p(d.getDate()),
    d: String(d.getDate()),
    HH: p(d.getHours()),
    H: String(d.getHours()),
    mm: p(d.getMinutes()),
    ss: p(d.getSeconds()),
  };
  return (format.trim() || DEFAULT_DATE_FORMAT).replace(/yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|mm|ss/g, (t) => map[t]);
}

/** What a mapping is evaluated against. */
export interface MapContext {
  data: NoteData;
  workspace: string;
  variables: NoteVariable[];
  /** Answers to the "ask when generating" fields, by `askKey`. */
  inputs: Record<string, string>;
  now: Date;
}

/** Key of an "ask" value: the tag, or `loop/inner` for a tag inside a section. */
export const askKey = (tag: string, loop?: string): string => (loop ? `${loop}/${tag}` : tag);

export interface Resolved {
  entry?: NoteMapEntry;
  /** The source id, or null when nothing matches (the value stays empty). */
  source: string | null;
  /** The source comes from the name match, not from a stored row. */
  auto: boolean;
}

/** The effective source of a tag: its stored row, else the name match. */
export function resolveTag(tag: string, entries: NoteMapEntry[] | undefined, variables: NoteVariable[], opts: { loop?: boolean; loopList?: string } = {}): Resolved {
  const entry = entries?.find((e) => e.tag === tag);
  if (entry) return { entry, source: entry.source, auto: false };
  return { source: autoSource(tag, variables, opts), auto: true };
}

const rowsOf = (data: NoteData, list: string): Record<string, string>[] => ((data as unknown as Record<string, unknown>)[list] as Record<string, string>[] | undefined) ?? [];

function evalText(source: string | null, entry: NoteMapEntry | undefined, ctx: MapContext, key: string, row?: Record<string, string>): string {
  if (!source) return "";
  const arg = sourceArg(source);
  switch (sourceKind(source)) {
    case "field":
      if (arg === "today") return formatDate(ctx.now, entry?.format ?? "");
      if (arg === "workspace") return ctx.workspace;
      return String((ctx.data as unknown as Record<string, unknown>)[arg] ?? "");
    case "item":
      return row?.[arg] ?? "";
    case "text":
      return entry?.text ?? "";
    case "ask":
      return ctx.inputs[key] ?? entry?.default ?? "";
    case "var":
      return ctx.variables.find((v) => v.name === arg)?.value ?? "";
    case "list":
      // A list in a single tag: one "reference - description" line per row.
      return rowsOf(ctx.data, arg)
        .map((r) => [r.reference ?? r.version ?? r.date, r.description].filter((x) => x).join(" - "))
        .join("\n");
    default:
      return "";
  }
}

/**
 * The values for a template, keyed by its tag names, from the mapping (stored rows first, then the name match).
 * The plain note data stays underneath, so an unmapped template that uses the usual names renders as before.
 */
export function buildTemplateData(tags: TemplateTag[], mapping: NoteMapping | undefined, ctx: MapContext): Record<string, unknown> {
  const entries = mapping?.entries;
  const out: Record<string, unknown> = { ...ctx.data };
  for (const t of tags) {
    const r = resolveTag(t.name, entries, ctx.variables, { loop: t.loop });
    if (!t.loop) {
      if (r.source || r.entry) out[t.name] = evalText(r.source, r.entry, ctx, askKey(t.name));
      else if (!(t.name in out)) out[t.name] = "";
      continue;
    }
    if (!r.source) {
      if (!(t.name in out)) out[t.name] = [];
      continue;
    }
    if (sourceKind(r.source) === "empty") {
      out[t.name] = [];
      continue;
    }
    if (sourceKind(r.source) !== "list") {
      out[t.name] = evalText(r.source, r.entry, ctx, askKey(t.name));
      continue;
    }
    const list = sourceArg(r.source);
    out[t.name] = rowsOf(ctx.data, list).map((row) => {
      const o: Record<string, unknown> = { ...row };
      for (const inner of t.inner) {
        const ir = resolveTag(inner, r.entry?.item, ctx.variables, { loopList: list });
        if (ir.source || ir.entry) o[inner] = evalText(ir.source, ir.entry, ctx, askKey(inner, t.name), row);
        else if (!(inner in o)) o[inner] = "";
      }
      return o;
    });
  }
  return out;
}

export interface AskField {
  key: string;
  /** Shown to the user: the row's prompt, else the tag. */
  prompt: string;
  default: string;
}

/** The "ask when generating" fields of a template, in template order. */
export function askFields(tags: TemplateTag[], mapping: NoteMapping | undefined, variables: NoteVariable[]): AskField[] {
  const out: AskField[] = [];
  const add = (key: string, tag: string, e?: NoteMapEntry) => out.push({ key, prompt: e?.prompt?.trim() || tag, default: e?.default ?? "" });
  for (const t of tags) {
    const r = resolveTag(t.name, mapping?.entries, variables, { loop: t.loop });
    if (r.source === "ask") add(askKey(t.name), t.name, r.entry);
    if (!t.loop || !r.source || sourceKind(r.source) !== "list") continue;
    for (const inner of t.inner) {
      const ir = resolveTag(inner, r.entry?.item, variables, { loopList: sourceArg(r.source) });
      if (ir.source === "ask") add(askKey(inner, t.name), `${inner} (${t.name})`, ir.entry);
    }
  }
  return out;
}

/** Placeholder data for the preview: two rows per list, placeholders for the ask fields. */
export function sampleData(workspace: string): NoteData {
  const items = (type: string): NoteData["changed"] => [
    { reference: "PROJ-101", description: "Sample description one", type, link: "https://jira.example/browse/PROJ-101" },
    { reference: "PROJ-102", description: "Sample description two", type, link: "https://jira.example/browse/PROJ-102" },
  ];
  return {
    label: "1.2.3",
    lastLabel: "1.2.2",
    client: workspace || "Client",
    baseline: "-",
    branch: "release/1.2",
    coreVersion: "9.1.0 (Core)",
    countryVersion: "9.1.0 (Country)",
    history: [
      { date: "01/01/2026", version: "1.2.2", description: "", author: "Author" },
      { date: "15/01/2026", version: "1.2.3", description: "", author: "Author" },
    ],
    newFeatures: items("NEW"),
    changed: items("CHG"),
    removed: items("REMOVED"),
    defects: items("BUG"),
  };
}

/** Keep the rows of `prev` whose tag is still in the template; a row for a section keeps the inner rows that are still there. */
export function keepExisting(prev: NoteMapEntry[], tags: TemplateTag[]): NoteMapEntry[] {
  return prev
    .filter((e) => tags.some((t) => t.name === e.tag))
    .map((e) => {
      const t = tags.find((x) => x.name === e.tag);
      return e.item ? { ...e, item: e.item.filter((i) => t?.inner.includes(i.tag)) } : e;
    });
}
