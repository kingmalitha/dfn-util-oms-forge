/**
 * Release note document (Word): fill the placeholder template with docxtemplater and read the revision history
 * and labels back from an earlier note. No I/O and no Tauri imports, so a plain node script can run it.
 */
import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import { scanText, type TemplateTag } from "./noteMapping";

export interface HistoryRow {
  date: string;
  version: string;
  description: string;
  author: string;
}

export interface NoteItem {
  reference: string;
  description: string;
  /** Note type (NEW, CHG, BUG, REMOVED); only used by a mapped template. */
  type?: string;
  /** JIRA browse link ("" when no JIRA base URL is set); only used by a mapped template. */
  link?: string;
}

/** Everything the template placeholders can use. */
export interface NoteData {
  label: string;
  lastLabel: string;
  client: string;
  baseline: string;
  branch: string;
  coreVersion: string;
  countryVersion: string;
  history: HistoryRow[];
  newFeatures: NoteItem[];
  changed: NoteItem[];
  removed: NoteItem[];
  defects: NoteItem[];
}

const unescapeXml = (s: string): string =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");

const textOf = (xml: string): string => unescapeXml([...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(""));

function documentXml(bytes: Uint8Array): string {
  const f = new PizZip(bytes).file("word/document.xml");
  if (!f) throw new Error("Not a Word document (word/document.xml is missing)");
  return f.asText();
}

/** All paragraph texts of the document body, in order (table cells included). */
export function paragraphTexts(bytes: Uint8Array): string[] {
  return [...documentXml(bytes).matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((m) => textOf(m[0]));
}

/** The rows (cell texts) of every table of the document. */
export function tableRows(bytes: Uint8Array): string[][][] {
  const xml = documentXml(bytes);
  return [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map((t) =>
    [...t[0].matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((r) => [...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((c) => textOf(c[0]).trim())),
  );
}

/** The revision history rows of an earlier note (the table headed Date | Version | Description | Author). */
export function readHistoryRows(bytes: Uint8Array): HistoryRow[] {
  for (const rows of tableRows(bytes)) {
    const head = (rows[0] ?? []).map((c) => c.toLowerCase());
    if (head.length < 4 || head[0] !== "date" || head[1] !== "version") continue;
    return rows
      .slice(1)
      .filter((r) => r.some((c) => c))
      .map((r) => ({ date: r[0] ?? "", version: r[1] ?? "", description: r[2] ?? "", author: r[3] ?? "" }));
  }
  throw new Error("No revision history table (Date | Version | Description | Author) found in that document");
}

/** The "Release Label Number" of an earlier note (the paragraph after that heading), or "". */
export function readReleaseLabel(bytes: Uint8Array): string {
  const paras = paragraphTexts(bytes).map((p) => p.trim());
  const i = paras.findIndex((p) => /^release label number$/i.test(p));
  if (i < 0) return "";
  return paras.slice(i + 1).find((p) => p) ?? "";
}

/** The text of the body, headers and footers (one line per paragraph), for finding the placeholders. */
export function templateText(bytes: Uint8Array): string {
  const zip = new PizZip(bytes);
  const names = Object.keys(zip.files).filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n));
  if (!names.includes("word/document.xml")) throw new Error("Not a Word document (word/document.xml is missing)");
  return names
    .map((n) => [...zip.file(n)!.asText().matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((m) => textOf(m[0])).join("\n"))
    .join("\n");
}

/** The placeholders of a template: single tags and sections with their inner tags. */
export function scanTemplate(bytes: Uint8Array): TemplateTag[] {
  return scanText(templateText(bytes));
}

/** Fill the template. Throws an Error with a readable message when a placeholder is malformed. */
export function renderNote(template: Uint8Array, data: object): Uint8Array {
  try {
    const doc = new Docxtemplater(new PizZip(template), { paragraphLoop: true, linebreaks: true });
    doc.render(data);
    return doc.getZip().generate({ type: "uint8array", compression: "DEFLATE" });
  } catch (e) {
    const errs = (e as { properties?: { errors?: { properties?: { explanation?: string } }[] } }).properties?.errors;
    if (Array.isArray(errs) && errs.length > 0) {
      throw new Error(`The release note template is invalid: ${errs.map((x) => x.properties?.explanation ?? "unknown error").join("; ")}`);
    }
    throw e instanceof Error ? e : new Error(String(e));
  }
}
