import { useEffect, useMemo, useState } from "react";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, PathInput } from "@/components/settings/shared";
import { TIER_KEYS, basename, getPath, mergeDeep, newProfile, setPath, tierRole, type ProfileOverrides, type ProfileRecord, type Settings, type TierKey } from "@/lib/settings";
import { detectWorkspace, type Detection } from "@/lib/workspaceDetect";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: Pick<Settings, "defaults" | "profiles">;
  onCreate: (rec: ProfileRecord) => void;
}

const NONE = "none";
const EMPTY: Record<TierKey, string> = { core: "", country: "", custom: "" };

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readTextFile(path);
  } catch {
    return null;
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** New workspace: name, the three folders (checked for a pom.xml), detected overrides to accept, optional copy of another workspace's overrides. */
export function WorkspaceWizard({ open, onOpenChange, settings, onCreate }: Props) {
  const [name, setName] = useState("");
  const [paths, setPaths] = useState<Record<TierKey, string>>(EMPTY);
  const [labels, setLabels] = useState<Record<TierKey, string>>(EMPTY);
  const [copyFrom, setCopyFrom] = useState(NONE);
  const [detection, setDetection] = useState<Detection | null>(null);
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open) return;
    setName("");
    setPaths(EMPTY);
    setLabels(EMPTY);
    setCopyFrom(NONE);
    setDetection(null);
    setAccepted({});
  }, [open]);

  const pathKey = JSON.stringify(paths);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    detectWorkspace(paths, readOrNull).then((d) => {
      if (!alive) return;
      setDetection(d);
      setAccepted(Object.fromEntries(d.suggestions.map((s) => [s.id, true])));
    });
    return () => {
      alive = false;
    };
    // `paths` is covered by pathKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pathKey]);

  const copied = settings.profiles.find((p) => p.id === copyFrom);
  // What the new workspace would inherit or copy, to tell which detected values are news.
  const base = useMemo(() => mergeDeep(settings.defaults, copied?.overrides ?? {}), [settings.defaults, copied]);
  const ready = !!name.trim() && TIER_KEYS.every((k) => detection?.tiers[k]?.ok);

  const create = () => {
    const overrides = structuredClone(copied?.overrides ?? {}) as ProfileOverrides;
    for (const s of detection?.suggestions ?? []) {
      if (accepted[s.id] && !same(getPath(base, s.path), s.value)) setPath(overrides, s.path, s.value);
    }
    const rec = newProfile(name.trim(), paths, overrides);
    for (const k of TIER_KEYS) {
      const l = labels[k].trim();
      rec.tiers[k].label = l === basename(paths[k]) ? "" : l;
    }
    onCreate(rec);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add workspace</DialogTitle>
          <DialogDescription>
            A name and the three tier folders. Everything else is inherited from the defaults; only the suggestions you accept below are stored as overrides.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-auto">
          <Field label="Workspace name">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          {TIER_KEYS.map((k) => {
            const probe = detection?.tiers[k];
            return (
              <div key={k} className="grid grid-cols-1 gap-3 md:grid-cols-[1.6fr_1fr]">
                <Field
                  label={`${tierRole(k)} folder`}
                  hint={!paths[k].trim() ? undefined : probe ? (probe.ok ? `pom.xml found, ${probe.modules.length} modules` : "No readable pom.xml in this folder") : "Checking..."}
                >
                  <PathInput
                    value={paths[k]}
                    onChange={(v) => {
                      setPaths((p) => ({ ...p, [k]: v }));
                      setLabels((l) => (l[k].trim() && l[k] !== basename(paths[k]) ? l : { ...l, [k]: basename(v) }));
                    }}
                    placeholder="Choose the Maven project folder"
                  />
                </Field>
                <Field label="Label">
                  <Input value={labels[k]} onChange={(e) => setLabels((l) => ({ ...l, [k]: e.target.value }))} placeholder="Folder name" />
                </Field>
              </div>
            );
          })}
          {settings.profiles.length > 0 && (
            <Field label="Copy overrides from">
              <Select value={copyFrom} onValueChange={setCopyFrom}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Nothing (inherit the defaults)</SelectItem>
                  {settings.profiles.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name || "(unnamed)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {detection && detection.suggestions.length > 0 && (
            <div className="space-y-2">
              <span className="field-label">Detected from the folders</span>
              {detection.suggestions.map((s) => {
                const isSame = same(getPath(base, s.path), s.value);
                return (
                  <label key={s.id} className="flex items-start gap-2 text-xs">
                    <input
                      type="checkbox"
                      className="accent-foreground mt-0.5 size-3.5 shrink-0"
                      disabled={isSame}
                      checked={!isSame && !!accepted[s.id]}
                      onChange={(e) => setAccepted((a) => ({ ...a, [s.id]: e.target.checked }))}
                    />
                    <span className="min-w-0">
                      <span className="text-foreground">{s.title}: </span>
                      <span className="font-mono break-all">{String(s.value)}</span>
                      <span className="text-muted-foreground block">{isSame ? "Same as the default, nothing to override. " : ""}From {s.source}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!ready} onClick={create}>
            Create workspace
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
