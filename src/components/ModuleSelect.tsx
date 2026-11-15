import { useEffect, useState } from "react";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { readModules } from "@/lib/pom";
import { Hint } from "@/components/Hint";

interface Props {
  /** Short title, e.g. CORE. */
  role: string;
  /** Tier folder; its root pom.xml <modules> are listed. */
  path: string;
  selected: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}

/** Compact "CORE: All" button that opens a checklist of the tier's modules (root pom <modules>). */
export function ModuleSelect({ role, path, selected, onChange, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [modules, setModules] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setModules(null);
    setError("");
    if (!path.trim()) return;
    let alive = true;
    readTextFile(`${path.replace(/[\\/]+$/, "")}\\pom.xml`).then(
      (src) => alive && setModules(readModules(src)),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [open, path]);
  const label = selected.length === 0 ? "All" : selected.length <= 2 ? selected.join(", ") : `${selected.length} modules`;
  return (
    <>
      <Hint label={selected.join(", ") || "Whole tier"}>
        <Button size="sm" variant="outline" disabled={disabled || !path.trim()} onClick={() => setOpen(true)}>
          {role}: {label} <ChevronDown />
        </Button>
      </Hint>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{role} modules</DialogTitle>
            <DialogDescription>
              Pick modules to build only those (-pl). None picked builds the whole tier. Modules from lower tiers still come from the local Maven repo.
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <span className="text-danger text-xs">Could not read pom.xml: {error}</span>
          ) : modules === null ? (
            <span className="text-muted-foreground text-xs">Reading modules...</span>
          ) : (
            <div className="grid max-h-80 grid-cols-2 gap-x-3 gap-y-1.5 overflow-auto sm:grid-cols-3">
              {modules.map((m) => (
                <label key={m} className="flex min-w-0 items-center gap-2 font-mono text-xs">
                  <input
                    type="checkbox"
                    className="accent-foreground size-3.5 shrink-0"
                    checked={selected.includes(m)}
                    onChange={(e) => onChange(e.target.checked ? modules.filter((x) => x === m || selected.includes(x)) : selected.filter((x) => x !== m))}
                  />
                  <Hint label={m}>
                    <span className="truncate">
                      {m}
                    </span>
                  </Hint>
                </label>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={selected.length === 0} onClick={() => onChange([])}>
              Clear (all)
            </Button>
            <Button onClick={() => setOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
