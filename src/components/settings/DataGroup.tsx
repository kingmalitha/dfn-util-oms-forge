import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DATA_KINDS, clearData, dataInfo, type DataInfo, type DataKind } from "@/lib/appData";
import { auditSection } from "./AuditGroup";
import { SectionHead, useSettingsCtx, type SettingsGroupDef } from "./shared";

const CONFIRM_WORD = "confirm";

function sizeText(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function infoText(kind: DataKind, i: DataInfo | undefined): string {
  if (!i) return "...";
  if (kind === "settings") return "";
  if (kind === "secrets") return i.count ? "stored" : "not set";
  const n = kind === "runs" ? "run" : kind === "crash" ? "crash folder" : kind === "releases" ? "record" : "draft";
  return `${i.count} ${n}${i.count === 1 ? "" : "s"}, ${sizeText(i.bytes ?? 0)}`;
}

function ClearData() {
  const { busy: live } = useSettingsCtx();
  const [info, setInfo] = useState<Partial<Record<DataKind, DataInfo>>>({});
  const [sel, setSel] = useState<Set<DataKind>>(new Set());
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<string[] | null>(null);

  useEffect(() => {
    let alive = true;
    for (const { kind } of DATA_KINDS) {
      void dataInfo(kind).then(
        (i) => alive && setInfo((cur) => ({ ...cur, [kind]: i })),
        () => alive && setInfo((cur) => ({ ...cur, [kind]: { count: 0 } })),
      );
    }
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (k: DataKind, on: boolean) =>
    setSel((cur) => {
      const n = new Set(cur);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });

  const chosen = DATA_KINDS.filter((d) => sel.has(d.kind));

  const run = async () => {
    if (live) {
      setError("Stop the build/release first.");
      return;
    }
    setBusy(true);
    setError("");
    const lines: string[] = [];
    try {
      for (const d of chosen) {
        const n = await clearData(d.kind);
        lines.push(d.kind === "settings" ? "Settings reset to defaults" : `${d.label}: ${n} removed`);
      }
      setResult(lines);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      if (lines.length) setResult(lines);
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    // Reload so every page starts from what is on disk (and the reset settings take effect).
    if (result) window.location.reload();
    setOpen(false);
    setWord("");
    setError("");
  };

  return (
    <div className="bg-card space-y-4 border p-5">
      <div className="space-y-2">
        {DATA_KINDS.map((d) => (
          <label key={d.kind} className="flex items-start gap-3 text-xs">
            <input type="checkbox" className="accent-foreground mt-0.5 size-3.5" checked={sel.has(d.kind)} onChange={(e) => toggle(d.kind, e.target.checked)} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-semibold">{d.label}</span>
                <span className="text-muted-foreground tabular-nums">{infoText(d.kind, info[d.kind])}</span>
              </span>
              <span className="text-muted-foreground block">{d.desc}</span>
            </span>
          </label>
        ))}
      </div>
      <Button variant="destructive" disabled={chosen.length === 0 || live} onClick={() => setOpen(true)}>
        <Trash2 /> Clear data...
      </Button>
      {live && <p className="text-muted-foreground text-xs">Stop the build/release first.</p>}

      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <DialogContent className="max-w-lg" showClose={false}>
          <DialogHeader>
            <DialogTitle>{result ? "Data cleared" : "Clear app data"}</DialogTitle>
            <DialogDescription>
              {result ? "The app reloads when you close this." : "This cannot be undone. Only the app's own data is deleted; the OMS repositories and release destination folders are not touched."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
          {result ? (
            <ul className="space-y-1 text-xs">
              {result.map((l) => (
                <li key={l} className="text-success">
                  {l}
                </li>
              ))}
            </ul>
          ) : (
            <>
              <ul className="list-disc space-y-1 pl-5 text-xs">
                {chosen.map((d) => (
                  <li key={d.kind}>
                    {d.label} <span className="text-muted-foreground">{infoText(d.kind, info[d.kind])}</span>
                  </li>
                ))}
              </ul>
              <label className="flex flex-col gap-1.5">
                <span className="field-label">Type {CONFIRM_WORD} to continue</span>
                <Input value={word} onChange={(e) => setWord(e.target.value)} autoFocus autoComplete="off" spellCheck={false} className="font-mono text-xs" />
              </label>
            </>
          )}
          </DialogBody>
          {error && (
            <div role="alert" className="text-danger text-xs break-words">
              {error}
            </div>
          )}
          <DialogFooter>
            {result ? (
              <Button onClick={close}>Close</Button>
            ) : (
              <>
                <Button variant="outline" disabled={busy} onClick={close}>
                  Cancel
                </Button>
                <Button variant="destructive" className="bg-danger text-white hover:bg-danger/80" disabled={busy || live || word !== CONFIRM_WORD} onClick={() => void run()}>
                  {busy ? "Clearing..." : "Clear"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export const dataGroup: SettingsGroupDef = {
  id: "data",
  label: "Data",
  sections: [
    auditSection,
    {
      id: "clear",
      label: "Clear app data",
      render: () => (
        <>
          <SectionHead title="Clear app data" />
          <ClearData />
        </>
      ),
    },
  ],
};
