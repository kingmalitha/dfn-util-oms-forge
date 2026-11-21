import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Hint } from "@/components/Hint";
import { RevealButton } from "@/components/PathText";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TablePager, usePaged } from "@/components/ui/table-pager";
import { AUDIT_CATEGORIES, auditDir, auditMonths, loadAudit, type AuditCategory, type AuditEntry, type AuditResult } from "@/lib/audit";
import { cn } from "@/lib/utils";
import { SectionHead, type SettingsSectionDef } from "./shared";

const RESULT_TONE: Record<AuditResult, string> = {
  ok: "text-success",
  failed: "text-danger",
  cancelled: "text-warning",
  denied: "text-warning",
};
const RESULT_LABEL: Record<AuditResult, string> = { ok: "OK", failed: "Failed", cancelled: "Cancelled", denied: "Denied" };
const ALL = "all";
const catLabel = (id: string) => AUDIT_CATEGORIES.find((c) => c.id === id)?.label ?? id;

function AuditView() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [months, setMonths] = useState<string[]>([]);
  const [month, setMonth] = useState(ALL);
  const [cats, setCats] = useState<Set<AuditCategory>>(new Set());
  const [result, setResult] = useState(ALL);
  const [query, setQuery] = useState("");
  const [dir, setDir] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setMonths(await auditMonths());
      setEntries(await loadAudit(month === ALL ? {} : { months: [month] }));
    } catch (e) {
      setEntries([]);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void auditDir().then(setDir, () => undefined);
  }, []);

  const toggle = (c: AuditCategory) =>
    setCats((cur) => {
      const n = new Set(cur);
      if (!n.delete(c)) n.add(c);
      return n;
    });

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries ?? []).filter(
      (e) =>
        (cats.size === 0 || cats.has(e.category)) &&
        (result === ALL || e.result === result) &&
        (!q || [e.summary, e.workspace, e.target, e.detail, e.action].some((t) => t?.toLowerCase().includes(q))),
    );
  }, [entries, cats, result, query]);
  const paged = usePaged(shown, `${month}|${[...cats].join()}|${result}|${query}`, 20);

  return (
    <div className="bg-card border">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by category">
          {AUDIT_CATEGORIES.map((c) => (
            <Button key={c.id} size="sm" variant={cats.has(c.id) ? "secondary" : "outline"} aria-pressed={cats.has(c.id)} onClick={() => toggle(c.id)}>
              {c.label}
            </Button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search the audit log" className="h-8 w-40 text-xs" />
          <Select value={result} onValueChange={setResult}>
            <SelectTrigger size="sm" className="w-28" aria-label="Result">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All results</SelectItem>
              {(Object.keys(RESULT_LABEL) as AuditResult[]).map((r) => (
                <SelectItem key={r} value={r}>
                  {RESULT_LABEL[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={month} onValueChange={setMonth}>
            <SelectTrigger size="sm" className="w-28" aria-label="Month">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All months</SelectItem>
              {months.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Hint label="Reload">
            <Button size="icon" variant="ghost" className="size-7" aria-label="Reload" onClick={() => void load()}>
              <RefreshCw className="size-3.5" />
            </Button>
          </Hint>
          <RevealButton path={dir} label="Show audit folder in Explorer" />
        </div>
      </div>
      {error && (
        <div role="alert" className="text-danger px-3 py-2 text-xs">
          {error}
        </div>
      )}
      {entries && shown.length === 0 ? (
        <p className="text-muted-foreground px-3 py-6 text-center text-xs">{entries.length === 0 ? "Nothing has been logged yet." : "No entries match the filters."}</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="field-label border-b text-left">
              <th className="px-3 py-1.5 font-normal">Time</th>
              <th className="px-3 py-1.5 font-normal">Category</th>
              <th className="px-3 py-1.5 font-normal">Summary</th>
              <th className="px-3 py-1.5 font-normal">Workspace</th>
              <th className="px-3 py-1.5 font-normal">Result</th>
            </tr>
          </thead>
          <tbody>
            {paged.slice.map((e, i) => {
              const detail = [e.target, e.detail].filter(Boolean).join("\n");
              return (
                <tr key={`${e.at}-${i}`} className="border-b last:border-b-0 align-top">
                  <td className="text-muted-foreground px-3 py-1.5 whitespace-nowrap tabular-nums">{new Date(e.at).toLocaleString()}</td>
                  <td className="px-3 py-1.5">
                    <Badge variant="neutral" className="uppercase">
                      {catLabel(e.category)}
                    </Badge>
                  </td>
                  <td className="px-3 py-1.5">
                    {detail ? (
                      <Hint label={detail}>
                        <span tabIndex={0} className="focus-visible:ring-ring/50 cursor-default outline-none focus-visible:ring-2">{e.summary}</span>
                      </Hint>
                    ) : (
                      e.summary
                    )}
                  </td>
                  <td className="text-muted-foreground px-3 py-1.5">{e.workspace ?? ""}</td>
                  <td className={cn("px-3 py-1.5 font-semibold whitespace-nowrap uppercase tracking-widest text-[10px]", RESULT_TONE[e.result] ?? "text-muted-foreground")}>
                    {RESULT_LABEL[e.result] ?? e.result}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <TablePager page={paged.page} pages={paged.pages} total={paged.total} size={paged.size} onPage={paged.setPage} />
    </div>
  );
}

export const auditSection: SettingsSectionDef = {
  id: "audit",
  label: "Audit log",
  render: () => (
    <>
      <SectionHead title="Audit log" desc="What was run or changed from here. It is never deleted." />
      <AuditView />
    </>
  ),
};
