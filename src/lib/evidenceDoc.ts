/** Release evidence documents (PDF with jspdf, Word with docx). Pure: data in, bytes out; no Tauri or file access. */
import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, ShadingType } from "docx";
import { jsPDF } from "jspdf";
import type { ResultBlock } from "./resultBlock";

export type ReleaseOutcome = "RELEASED" | "RELEASED WITH FAILURES" | "NOT RELEASED";

export interface EvidenceStep {
  n: number;
  role: string;
  mode: string;
  status: string;
  duration: string;
  tests?: { run: number; failures: number; errors: number; skipped: number };
  command: string;
  /** Result parts of the step's tier log. */
  block?: ResultBlock;
}

export interface EvidenceTier {
  role: string;
  label: string;
  branch: string;
  head: string;
  dirty: string;
  version: string;
  parent: string;
}

export interface EvidenceData {
  title: string;
  outcome: ReleaseOutcome;
  /** Why the release is not clean: "Continue anyway at CORE Unit: <reason>" etc. */
  reasons: string[];
  failedSteps: string[];
  /** Label/value pairs: version, date, user, profile, JDK, Maven settings. */
  info: [string, string][];
  tiers: EvidenceTier[];
  steps: EvidenceStep[];
  artifact?: { name: string; size: string; sha256: string; path: string };
  /** Optional upload section: one row per target; empty means "Not uploaded". */
  uploads?: [string, string][];
  generatedAt: string;
}

/** Plain text of one step's result block, for both renderers: [heading, mono lines][]. */
export function blockSections(s: EvidenceStep): { heading: string; lines: string[] }[] {
  const b = s.block;
  if (!b) return [{ heading: "Result", lines: ["No log was available for this step."] }];
  const out: { heading: string; lines: string[] }[] = [];
  const total = b.tests.length;
  b.tests.forEach((t, i) => {
    out.push({ heading: `Test results ${total > 1 ? `${i + 1}/${total} ` : ""}(${t.plugin}${t.module ? `, ${t.module}` : ""})`, lines: t.lines });
  });
  if (total === 0) out.push({ heading: "Test results", lines: ["No test results section in the log."] });
  const tail = b.reactor.length > 0 ? b.reactor : [`BUILD ${b.build ?? "(no result in the log)"}`, ...(b.totalTime ? [`Total time: ${b.totalTime}`] : [])];
  out.push({ heading: `Build result: ${b.build ?? "unknown"}${b.totalTime ? ` | Total time: ${b.totalTime}` : ""}`, lines: tail });
  return out;
}

export function testsText(t?: EvidenceStep["tests"]): string[] {
  return t ? [String(t.run), String(t.failures), String(t.errors), String(t.skipped)] : ["-", "-", "-", "-"];
}

const STEP_HEAD = ["#", "Tier", "Mode", "Status", "Duration", "Tests", "Failed", "Errors", "Skipped"];
const stepRow = (s: EvidenceStep): string[] => [String(s.n), s.role, s.mode, s.status.toUpperCase(), s.duration, ...testsText(s.tests)];
const TIER_HEAD = ["Tier", "Folder", "Branch", "HEAD", "Local changes", "Version", "Parent version"];
const tierRow = (t: EvidenceTier): string[] => [t.role, t.label, t.branch || "-", t.head || "-", t.dirty, t.version || "-", t.parent || "-"];

// ---- PDF -------------------------------------------------------------------------------------

type Rgb = [number, number, number];
const GREEN: Rgb = [31, 138, 76];
const RED: Rgb = [190, 40, 40];
const AMBER: Rgb = [176, 112, 0];
const GREY: Rgb = [90, 90, 90];
const BLACK: Rgb = [0, 0, 0];

const outcomeColor = (o: ReleaseOutcome): Rgb => (o === "RELEASED" ? GREEN : o === "NOT RELEASED" ? RED : AMBER);
const statusColor = (s: string): Rgb => (s === "passed" ? GREEN : s === "failed" ? RED : s === "cancelled" ? AMBER : GREY);

/** The built-in PDF fonts only cover Latin-1; anything else is shown as "?". */
const latin = (s: string): string => s.replace(/\t/g, "    ").replace(/[^\x20-\x7E -ÿ]/g, "?");

class PdfWriter {
  doc = new jsPDF({ unit: "pt", format: "a4" });
  private margin = 40;
  private pageW = this.doc.internal.pageSize.getWidth();
  private pageH = this.doc.internal.pageSize.getHeight();
  y = this.margin;

  private get width(): number {
    return this.pageW - this.margin * 2;
  }

  private ensure(h: number): void {
    if (this.y + h > this.pageH - this.margin) {
      this.doc.addPage();
      this.y = this.margin;
    }
  }

  private color(c: Rgb): void {
    this.doc.setTextColor(c[0], c[1], c[2]);
  }

  text(s: string, size = 10, opts: { bold?: boolean; color?: Rgb; gap?: number } = {}): void {
    const d = this.doc;
    d.setFont("helvetica", opts.bold ? "bold" : "normal");
    d.setFontSize(size);
    this.color(opts.color ?? BLACK);
    for (const line of d.splitTextToSize(latin(s), this.width) as string[]) {
      this.ensure(size * 1.3);
      d.text(line, this.margin, this.y + size);
      this.y += size * 1.3;
    }
    this.y += opts.gap ?? 2;
  }

  heading(s: string): void {
    this.y += 8;
    this.ensure(40);
    this.text(s, 13, { bold: true, gap: 4 });
    this.doc.setDrawColor(180, 180, 180);
    this.doc.line(this.margin, this.y - 2, this.margin + this.width, this.y - 2);
    this.y += 4;
  }

  kv(rows: [string, string][]): void {
    const d = this.doc;
    for (const [k, v] of rows) {
      d.setFontSize(9);
      d.setFont("helvetica", "bold");
      const lines = d.splitTextToSize(latin(v || "-"), this.width - 110) as string[];
      this.ensure(lines.length * 12 + 2);
      this.color(GREY);
      d.text(latin(k), this.margin, this.y + 9);
      d.setFont("helvetica", "normal");
      this.color(BLACK);
      lines.forEach((l, i) => d.text(l, this.margin + 110, this.y + 9 + i * 12));
      this.y += lines.length * 12 + 2;
    }
  }

  table(head: string[], rows: string[][], widths: number[], statusCol = -1): void {
    const d = this.doc;
    const total = widths.reduce((a, b) => a + b, 0);
    const w = widths.map((x) => (x / total) * this.width);
    const cell = (s: string, width: number): string => {
      let t = latin(s);
      while (t.length > 1 && d.getTextWidth(t) > width - 6) t = t.slice(0, -2) + "~";
      return t;
    };
    const drawRow = (cells: string[], bold: boolean, fill: boolean) => {
      this.ensure(16);
      if (fill) {
        d.setFillColor(235, 235, 235);
        d.rect(this.margin, this.y, this.width, 15, "F");
      }
      d.setFont("helvetica", bold ? "bold" : "normal");
      d.setFontSize(8);
      let x = this.margin;
      cells.forEach((c, i) => {
        this.color(!bold && i === statusCol ? statusColor(c.toLowerCase()) : BLACK);
        d.text(cell(c, w[i]), x + 3, this.y + 10.5);
        x += w[i];
      });
      this.y += 15;
    };
    drawRow(head, true, true);
    for (const r of rows) drawRow(r, false, false);
    this.y += 4;
  }

  mono(lines: string[]): void {
    const d = this.doc;
    const size = 7;
    d.setFont("courier", "normal");
    d.setFontSize(size);
    const maxChars = Math.floor((this.width - 8) / d.getTextWidth("M"));
    const rows: string[] = [];
    for (const raw of lines) {
      const l = latin(raw);
      if (l.length <= maxChars) rows.push(l);
      else for (let i = 0; i < l.length; i += maxChars - 2) rows.push((i ? "  " : "") + l.slice(i, i + maxChars - 2));
    }
    const lh = size * 1.25;
    let i = 0;
    while (i < rows.length) {
      this.ensure(lh * 3 + 6);
      const fit = Math.max(1, Math.min(rows.length - i, Math.floor((this.pageH - this.margin - this.y - 6) / lh)));
      d.setFillColor(244, 244, 244);
      d.rect(this.margin, this.y, this.width, fit * lh + 6, "F");
      d.setFont("courier", "normal");
      d.setFontSize(size);
      this.color(BLACK);
      for (let k = 0; k < fit; k++) d.text(rows[i + k], this.margin + 4, this.y + 3 + size + k * lh);
      this.y += fit * lh + 6;
      i += fit;
    }
    this.y += 4;
  }

  finish(footer: string): Uint8Array {
    const n = this.doc.getNumberOfPages();
    for (let p = 1; p <= n; p++) {
      this.doc.setPage(p);
      this.doc.setFont("helvetica", "normal");
      this.doc.setFontSize(8);
      this.color(GREY);
      this.doc.text(latin(`${footer}  |  Page ${p} of ${n}`), this.margin, this.pageH - 20);
    }
    return new Uint8Array(this.doc.output("arraybuffer"));
  }
}

export function renderPdf(e: EvidenceData): Uint8Array {
  const w = new PdfWriter();
  w.text(e.title, 18, { bold: true, gap: 4 });
  w.text(e.outcome, 15, { bold: true, color: outcomeColor(e.outcome), gap: 4 });
  if (e.reasons.length > 0 || e.failedSteps.length > 0) {
    if (e.reasons.length) w.text("Reason", 10, { bold: true });
    for (const r of e.reasons) w.text(`- ${r}`, 9);
    if (e.failedSteps.length) w.text(`Failed steps: ${e.failedSteps.join(", ")}`, 9, { bold: true, color: RED });
  }
  w.heading("Release");
  w.kv(e.info);
  w.heading("Tiers");
  w.table(TIER_HEAD, e.tiers.map(tierRow), [1.1, 2.2, 2.2, 1.2, 1.5, 2.2, 2.2]);
  w.heading("Steps");
  w.table(STEP_HEAD, e.steps.map(stepRow), [0.5, 1.2, 1.2, 1.4, 1.3, 1, 1, 1, 1], 3);
  w.heading("Maven commands");
  for (const s of e.steps) w.mono([`${s.n}. ${s.role} ${s.mode}: ${s.command || "(not run)"}`]);
  if (e.artifact) {
    w.heading("Artifact");
    w.kv([
      ["Name", e.artifact.name],
      ["Size", e.artifact.size],
      ["SHA-256", e.artifact.sha256],
      ["Delivered to", e.artifact.path],
    ]);
  }
  if (e.artifact && e.uploads) {
    w.heading("Upload");
    if (e.uploads.length === 0) w.text("Not uploaded", 10);
    else w.kv(e.uploads);
  }
  w.heading("Result blocks");
  for (const s of e.steps) {
    w.text(`${s.n}. ${s.role} ${s.mode} - ${s.status.toUpperCase()} - ${s.duration}`, 10, { bold: true, color: statusColor(s.status), gap: 3 });
    for (const sec of blockSections(s)) {
      w.text(sec.heading, 8.5, { bold: true, color: GREY, gap: 1 });
      w.mono(sec.lines);
    }
  }
  return w.finish(`${e.title} | generated ${e.generatedAt}`);
}

// ---- DOCX ------------------------------------------------------------------------------------

const hex = (c: Rgb): string => c.map((n) => n.toString(16).padStart(2, "0")).join("");
const MONO = "Consolas";

const para = (text: string, o: { size?: number; bold?: boolean; color?: Rgb; after?: number } = {}): Paragraph =>
  new Paragraph({
    spacing: { after: o.after ?? 80 },
    children: [new TextRun({ text, bold: o.bold, size: (o.size ?? 10) * 2, color: o.color ? hex(o.color) : undefined })],
  });

const monoBlock = (lines: string[]): Paragraph[] =>
  lines.map(
    (l, i) =>
      new Paragraph({
        spacing: { after: i === lines.length - 1 ? 120 : 0, line: 220 },
        shading: { type: ShadingType.CLEAR, fill: "F4F4F4", color: "auto" },
        children: [new TextRun({ text: l.replace(/\t/g, "    "), font: MONO, size: 15 })],
      }),
  );

function docxTable(head: string[], rows: string[][], statusCol = -1): Table {
  const cell = (text: string, header: boolean, col: number) =>
    new TableCell({
      shading: header ? { type: ShadingType.CLEAR, fill: "EBEBEB", color: "auto" } : undefined,
      children: [
        new Paragraph({
          children: [
            new TextRun({
              text,
              bold: header,
              size: 16,
              color: !header && col === statusCol ? hex(statusColor(text.toLowerCase())) : undefined,
            }),
          ],
        }),
      ],
    });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ tableHeader: true, children: head.map((h, i) => cell(h, true, i)) }),
      ...rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c, false, i)) })),
    ],
  });
}

export async function renderDocx(e: EvidenceData): Promise<Uint8Array> {
  const h = (text: string) => new Paragraph({ spacing: { before: 240, after: 100 }, children: [new TextRun({ text, bold: true, size: 26 })] });
  const kv = e.info.map(
    ([k, v]) =>
      new Paragraph({
        spacing: { after: 40 },
        children: [new TextRun({ text: `${k}: `, bold: true, size: 20, color: hex(GREY) }), new TextRun({ text: v || "-", size: 20 })],
      }),
  );
  const children: (Paragraph | Table)[] = [
    para(e.title, { size: 18, bold: true, after: 60 }),
    para(e.outcome, { size: 15, bold: true, color: outcomeColor(e.outcome) }),
  ];
  if (e.reasons.length) children.push(para("Reason", { bold: true, after: 20 }));
  for (const r of e.reasons) children.push(para(`- ${r}`, { size: 9, after: 20 }));
  if (e.failedSteps.length) children.push(para(`Failed steps: ${e.failedSteps.join(", ")}`, { size: 9, bold: true, color: RED }));
  children.push(h("Release"), ...kv, h("Tiers"), docxTable(TIER_HEAD, e.tiers.map(tierRow)));
  children.push(h("Steps"), docxTable(STEP_HEAD, e.steps.map(stepRow), 3));
  children.push(h("Maven commands"));
  for (const s of e.steps) children.push(...monoBlock([`${s.n}. ${s.role} ${s.mode}: ${s.command || "(not run)"}`]));
  if (e.artifact) {
    children.push(
      h("Artifact"),
      ...(
        [
          ["Name", e.artifact.name],
          ["Size", e.artifact.size],
          ["SHA-256", e.artifact.sha256],
          ["Delivered to", e.artifact.path],
        ] as [string, string][]
      ).map(
        ([k, v]) =>
          new Paragraph({
            spacing: { after: 40 },
            children: [new TextRun({ text: `${k}: `, bold: true, size: 20, color: hex(GREY) }), new TextRun({ text: v, size: 20 })],
          }),
      ),
    );
  }
  if (e.artifact && e.uploads) {
    children.push(h("Upload"));
    if (e.uploads.length === 0) children.push(para("Not uploaded", { after: 40 }));
    for (const [k, v] of e.uploads) {
      children.push(
        new Paragraph({
          spacing: { after: 40 },
          children: [new TextRun({ text: `${k}: `, bold: true, size: 20, color: hex(GREY) }), new TextRun({ text: v, size: 20 })],
        }),
      );
    }
  }
  children.push(h("Result blocks"));
  for (const s of e.steps) {
    children.push(para(`${s.n}. ${s.role} ${s.mode} - ${s.status.toUpperCase()} - ${s.duration}`, { size: 11, bold: true, color: statusColor(s.status), after: 60 }));
    for (const sec of blockSections(s)) {
      children.push(para(sec.heading, { size: 9, bold: true, color: GREY, after: 30 }), ...monoBlock(sec.lines));
    }
  }
  const doc = new Document({
    creator: "OMS Forge",
    title: e.title,
    sections: [{ children }],
  });
  return new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer());
}
