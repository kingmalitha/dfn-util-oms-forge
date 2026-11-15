import { useEffect, useState } from "react";
import { Eye, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { loadTemplate, writeMappingPreview } from "@/lib/noteGen";
import { DEFAULT_DATE_FORMAT, FIXED_FIELDS, LISTS, keepExisting, resolveTag, sourceArg, sourceKind, type TemplateTag } from "@/lib/noteMapping";
import { showInExplorer } from "@/lib/openFolder";
import type { NoteMapEntry, NoteMapping, NoteVariable } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { Overridable, useSettingsCtx } from "./shared";

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const AUTO = "__auto";

const sourceLabel = (s: string, vars: NoteVariable[]): string => {
  const k = sourceKind(s);
  const a = sourceArg(s);
  if (k === "field") return FIXED_FIELDS.find((f) => f.id === a)?.label ?? s;
  if (k === "list") return LISTS.find((l) => l.id === a)?.label ?? s;
  if (k === "item") return `Row: ${a}`;
  if (k === "text") return "Fixed text";
  if (k === "ask") return "Ask when generating";
  if (k === "empty") return "Leave empty";
  if (k === "var") return vars.some((v) => v.name === a) ? `Variable: ${a}` : `Variable: ${a} (missing)`;
  return s;
};

/** One row: the placeholder, its source and the extra input of that source. */
function MapRow({
  tag,
  indent,
  loop,
  loopList,
  resolved,
  vars,
  onChange,
}: {
  tag: string;
  indent?: boolean;
  loop?: boolean;
  /** The list a section is mapped to (the row fields offered to its inner tags). */
  loopList?: string;
  resolved: ReturnType<typeof resolveTag>;
  vars: NoteVariable[];
  /** null = back to matching by name. */
  onChange: (e: NoteMapEntry | null) => void;
}) {
  const { source, entry, auto } = resolved;
  const set = (patch: Partial<NoteMapEntry>) => onChange({ ...(entry ?? { tag, source: source ?? "empty" }), ...patch, tag });
  const pick = (v: string) => (v === AUTO ? onChange(null) : set({ source: v }));
  const k = source ? sourceKind(source) : "";
  const rowFields = loopList ? (LISTS.find((l) => l.id === loopList)?.fields ?? []) : [];
  const unknownVar = source && k === "var" && !vars.some((v) => v.name === sourceArg(source));
  return (
    <div className={cn("grid grid-cols-[minmax(0,13rem)_15rem_minmax(0,1fr)_7rem] items-center gap-2", indent && "pl-6")}>
      <Hint label={tag}>
        <span className="truncate font-mono text-xs">
          {loop ? `{#${tag}}` : `{${tag}}`}
        </span>
      </Hint>
      <Select value={source ?? ""} onValueChange={pick}>
        <SelectTrigger className={cn("w-full text-xs", !source && "border-warning")} aria-label={`Source of ${tag}`}>
          <SelectValue placeholder="Unmapped: choose a source" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={AUTO}>Auto (match by name)</SelectItem>
          {unknownVar && <SelectItem value={source}>{sourceLabel(source, vars)}</SelectItem>}
          {loop ? (
            <SelectGroup>
              <SelectLabel>List</SelectLabel>
              {LISTS.map((l) => (
                <SelectItem key={l.id} value={`list:${l.id}`}>
                  {l.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ) : (
            <>
              {rowFields.length > 0 && (
                <SelectGroup>
                  <SelectLabel>Row field</SelectLabel>
                  {rowFields.map((f) => (
                    <SelectItem key={f} value={`item:${f}`}>
                      {f}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
              <SelectGroup>
                <SelectLabel>Fixed field</SelectLabel>
                {FIXED_FIELDS.map((f) => (
                  <SelectItem key={f.id} value={`field:${f.id}`}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Other</SelectLabel>
                <SelectItem value="text">Fixed text</SelectItem>
                <SelectItem value="ask">Ask when generating</SelectItem>
              </SelectGroup>
              {vars.length > 0 && (
                <SelectGroup>
                  <SelectLabel>Variable</SelectLabel>
                  {vars.map((v) => (
                    <SelectItem key={v.name} value={`var:${v.name}`}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
            </>
          )}
          <SelectItem value="empty">Leave empty</SelectItem>
        </SelectContent>
      </Select>
      <div className="min-w-0">
        {source === "text" && <Input variant="box" value={entry?.text ?? ""} onChange={(e) => set({ text: e.target.value })} placeholder="Text written into the note" aria-label={`Text for ${tag}`} />}
        {source === "field:today" && (
          <Input variant="box" value={entry?.format ?? ""} onChange={(e) => set({ format: e.target.value })} className="font-mono text-xs" placeholder={`Date format, e.g. ${DEFAULT_DATE_FORMAT}`} aria-label={`Date format for ${tag}`} />
        )}
        {source === "ask" && (
          <div className="grid grid-cols-2 gap-2">
            <Input variant="box" value={entry?.prompt ?? ""} onChange={(e) => set({ prompt: e.target.value })} placeholder={`Question (default: ${tag})`} aria-label={`Question for ${tag}`} />
            <Input variant="box" value={entry?.default ?? ""} onChange={(e) => set({ default: e.target.value })} placeholder="Default answer" aria-label={`Default answer for ${tag}`} />
          </div>
        )}
        {source && k === "item" && <span className="text-muted-foreground text-xs">Each row's {sourceArg(source)}</span>}
      </div>
      <div className="flex items-center justify-end">{!source ? <Badge variant="warning">Unmapped</Badge> : auto ? <Badge variant="neutral">Auto-matched</Badge> : <Badge>Mapped</Badge>}</div>
    </div>
  );
}

function MappingTable({ mapping, set, templatePath, vars, workspace }: { mapping: NoteMapping; set: (m: NoteMapping) => void; templatePath: string; vars: NoteVariable[]; workspace: string }) {
  const [tags, setTags] = useState<TemplateTag[] | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ busy?: boolean; path?: string; error?: string }>({});

  // Scan the template (the built-in one when no path is set) whenever it changes.
  useEffect(() => {
    let alive = true;
    setTags(null);
    setError("");
    void (async () => {
      try {
        const { scanTemplate } = await import("@/lib/noteDoc");
        const t = scanTemplate(await loadTemplate(templatePath));
        if (alive) setTags(t);
      } catch (e) {
        if (alive) setError(msg(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [templatePath]);

  // Rows are kept for the tags that still exist; the mapping is re-keyed to the current template on the next edit.
  const entries = mapping.entries;
  const write = (next: NoteMapEntry[]) => set({ templatePath, entries: tags && mapping.templatePath !== templatePath ? keepExisting(next, tags) : next });
  const setTop = (tag: string, e: NoteMapEntry | null) => write(e ? (entries.some((x) => x.tag === tag) ? entries.map((x) => (x.tag === tag ? { ...e, item: x.item } : x)) : [...entries, e]) : entries.filter((x) => x.tag !== tag));
  const setInner = (loop: string, inner: string, e: NoteMapEntry | null) => {
    const parent = entries.find((x) => x.tag === loop);
    const items = (parent?.item ?? []).filter((x) => x.tag !== inner);
    const nextItems = e ? [...items, e] : items;
    const base: NoteMapEntry = parent ?? { tag: loop, source: resolveTag(loop, undefined, vars, { loop: true }).source ?? "empty" };
    write(parent ? entries.map((x) => (x.tag === loop ? { ...x, item: nextItems } : x)) : [...entries, { ...base, item: nextItems }]);
  };
  const removeStale = (tag: string, loop?: string) =>
    write(loop ? entries.map((x) => (x.tag === loop ? { ...x, item: (x.item ?? []).filter((i) => i.tag !== tag) } : x)) : entries.filter((x) => x.tag !== tag));

  const stale: { tag: string; loop?: string }[] = [];
  if (tags) {
    for (const e of entries) {
      const t = tags.find((x) => x.name === e.tag);
      if (!t) stale.push({ tag: e.tag });
      else for (const i of e.item ?? []) if (!t.inner.includes(i.tag)) stale.push({ tag: i.tag, loop: e.tag });
    }
  }

  const runPreview = async () => {
    setPreview({ busy: true });
    try {
      const path = await writeMappingPreview({ ...mappingNote(templatePath, mapping), variables: vars }, workspace);
      setPreview({ path });
      await showInExplorer(path).catch(() => undefined);
    } catch (e) {
      setPreview({ error: msg(e) });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Hint label={templatePath}>
          <span className="text-muted-foreground min-w-0 truncate font-mono text-xs">
            Template: {templatePath.trim() || "built-in"}
          </span>
        </Hint>
        <Button size="sm" variant="outline" disabled={!tags || preview.busy} onClick={() => void runPreview()}>
          <Eye /> Preview with sample data
        </Button>
        {entries.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => set({ templatePath, entries: [] })}>
            Reset to name matching
          </Button>
        )}
        {preview.path && (
          <Hint label={preview.path}>
            <span className="text-success min-w-0 truncate text-xs">Written to {preview.path}</span>
          </Hint>
        )}
        {preview.error && <span role="alert" className="text-danger text-xs break-words">{preview.error}</span>}
      </div>
      {mapping.templatePath !== templatePath && entries.length > 0 && (
        <div className="text-warning text-xs">These rows were made for another template. Rows whose placeholder still exists apply; the rest are listed as missing.</div>
      )}
      {error && <div role="alert" className="text-danger text-xs break-words">{error}</div>}
      {!tags && !error && <div className="text-muted-foreground text-xs">Reading the template...</div>}
      {tags && tags.length === 0 && <div className="text-muted-foreground text-xs">The template has no placeholders.</div>}
      {tags && tags.length > 0 && (
        <div className="space-y-2">
          <div className="field-label grid grid-cols-[minmax(0,13rem)_15rem_minmax(0,1fr)_7rem] gap-2">
            <span>Placeholder</span>
            <span>Value from</span>
            <span>Detail</span>
            <span />
          </div>
          {tags.map((t) => {
            const r = resolveTag(t.name, entries, vars, { loop: t.loop });
            const list = r.source && sourceKind(r.source) === "list" ? sourceArg(r.source) : undefined;
            return (
              <div key={`${t.loop ? "#" : ""}${t.name}`} className="space-y-2">
                <MapRow tag={t.name} loop={t.loop} resolved={r} vars={vars} onChange={(e) => setTop(t.name, e)} />
                {t.loop &&
                  t.inner.map((inner) =>
                    list ? (
                      <MapRow
                        key={inner}
                        indent
                        tag={inner}
                        loopList={list}
                        resolved={resolveTag(inner, r.entry?.item, vars, { loopList: list })}
                        vars={vars}
                        onChange={(e) => setInner(t.name, inner, e)}
                      />
                    ) : (
                      <div key={inner} className="text-muted-foreground pl-6 font-mono text-xs">{`{${inner}}`}</div>
                    ),
                  )}
                {t.loop && !list && t.inner.length > 0 && <div className="text-muted-foreground pl-6 text-xs">Map the section to a list to map the placeholders inside it.</div>}
              </div>
            );
          })}
        </div>
      )}
      {stale.length > 0 && (
        <div className="space-y-1.5 border-t pt-3">
          {stale.map((s) => (
            <div key={`${s.loop ?? ""}/${s.tag}`} className="flex items-center gap-3 text-xs">
              <span className="font-mono">{s.loop ? `{#${s.loop}} {${s.tag}}` : `{${s.tag}}`}</span>
              <Badge variant="warning">Missing in template</Badge>
              <Hint label="Remove row">
                <Button size="icon-xs" variant="ghost" aria-label={`Remove row ${s.tag}`} onClick={() => removeStale(s.tag, s.loop)}>
                  <Trash2 />
                </Button>
              </Hint>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const mappingNote = (templatePath: string, mapping: NoteMapping) => ({
  templatePath,
  coreLabelTemplate: "",
  countryLabelTemplate: "",
  typeMap: "",
  excludedTypes: "",
  typePriority: "",
  mapping,
  variables: [] as NoteVariable[],
});

/** Settings > Release > Release note: where each placeholder of the release note template gets its value. */
export function TemplateMappingEditor() {
  const { rec, eff } = useSettingsCtx();
  const note = eff.release.note;
  return (
    <Overridable<NoteMapping>
      path="release.note.mapping"
      label="Placeholder mapping"
      hint="Placeholders you do not map are matched by name (RELEASE_NO = release label, PREV = previous label, ...). Rows are made for the template set above; a new template keeps the rows whose placeholder still exists."
    >
      {(mapping, set) => <MappingTable mapping={mapping} set={set} templatePath={note.templatePath} vars={note.variables} workspace={rec?.name ?? ""} />}
    </Overridable>
  );
}

/** Settings > Release > Release note: user-defined variables a mapping row can use. */
export function VariablesEditor() {
  return (
    <Overridable<NoteVariable[]> path="release.note.variables" label="Variables">
      {(vars, set) => (
        <div className="space-y-2">
          {vars.map((v, i) => (
            <div key={i} className="grid grid-cols-[12rem_minmax(0,1fr)_auto] items-center gap-2">
              <Input variant="box" value={v.name} onChange={(e) => set(vars.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="font-mono text-xs" placeholder="Name" aria-label="Variable name" />
              <Input variant="box" value={v.value} onChange={(e) => set(vars.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} placeholder="Value" aria-label="Variable value" />
              <Hint label="Remove variable">
                <Button size="icon" variant="ghost" aria-label="Remove variable" onClick={() => set(vars.filter((_, j) => j !== i))}>
                  <Trash2 />
                </Button>
              </Hint>
            </div>
          ))}
          {vars.some((v) => !v.name.trim()) && <div className="text-warning text-xs">A variable without a name is dropped when the settings are saved.</div>}
          <Button size="sm" variant="outline" onClick={() => set([...vars, { name: "", value: "" }])}>
            <Plus /> Add variable
          </Button>
        </div>
      )}
    </Overridable>
  );
}
