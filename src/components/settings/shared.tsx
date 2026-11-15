import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { FolderOpen, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { readModules } from "@/lib/pom";
import { THREADS_OPTIONS, getPath, hasOverride, tierRole, type Jdk, type ProfileDefaults, type ProfileRecord, type Settings, type Threads, type TierKey } from "@/lib/settings";
import { cn } from "@/lib/utils";

export type JdkCheck = { busy?: boolean; version?: string; line?: string; error?: string };

/** Scope id of the shared defaults; any other scope id is a workspace id. */
export const DEFAULTS_SCOPE = "defaults";

/** Everything a settings section needs from the page: the draft and the editors that change it. */
export interface SettingsCtx {
  /** A build or release is live. */
  busy: boolean;
  draft: Settings;
  edit: (fn: (d: Settings) => void) => void;
  setJdk: (id: string, patch: Partial<Jdk>) => void;
  setProfile: (id: string, fn: (p: ProfileRecord) => void) => void;
  checks: Record<string, JdkCheck>;
  validate: (j: Jdk) => Promise<void>;
  removeJdk: (id: string) => void;
  removeProfile: (id: string) => void;
  /** DEFAULTS_SCOPE or the id of the workspace being edited. */
  scope: string;
  setScope: (scope: string) => void;
  /** The workspace in scope (undefined in the defaults scope). */
  rec?: ProfileRecord;
  /** Effective values in scope: the defaults, or the defaults merged with the workspace's overrides. */
  eff: ProfileDefaults;
  /** Write a field: the default in the defaults scope, an override of the workspace otherwise. */
  setField: (path: string, value: unknown) => void;
  /** Remove the workspace's override of a field (it inherits the default again). */
  resetField: (path: string) => void;
  addWorkspace: (rec: ProfileRecord) => void;
  openWizard: () => void;
}

export const SettingsContext = createContext<SettingsCtx | null>(null);

export function useSettingsCtx(): SettingsCtx {
  const c = useContext(SettingsContext);
  if (!c) throw new Error("useSettingsCtx outside the settings page");
  return c;
}

/**
 * A scoped field at a dotted path of the profile defaults (e.g. `release.destination`). It shows the effective value and,
 * in a workspace scope, an INHERITED or OVERRIDDEN badge with a reset button; editing there creates an override.
 * In the defaults scope it edits the default directly.
 */
export function Overridable<T>({
  path,
  label,
  hint,
  className,
  children,
}: {
  path: string;
  label: string;
  hint?: ReactNode;
  className?: string;
  children: (value: T, set: (v: T) => void) => ReactNode;
}) {
  const { rec, eff, setField, resetField } = useSettingsCtx();
  const overridden = !!rec && hasOverride(rec, path);
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <div className="flex min-h-5 items-center gap-2">
        <span className="field-label">{label}</span>
        {rec && (
          <>
            <Badge variant={overridden ? "default" : "neutral"}>{overridden ? "Overridden" : "Inherited"}</Badge>
            {overridden && (
              <Hint label="Reset to the default">
                <Button type="button" size="icon-xs" variant="ghost" aria-label="Reset to the default" onClick={() => resetField(path)}>
                  <RotateCcw />
                </Button>
              </Hint>
            )}
          </>
        )}
      </div>
      {children(getPath(eff, path) as T, (v) => setField(path, v))}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </div>
  );
}

export interface SettingsSectionDef {
  id: string;
  label: string;
  render: (ctx: SettingsCtx) => ReactNode;
}

export interface SettingsGroupDef {
  id: string;
  label: string;
  sections: SettingsSectionDef[];
}

/** `recursive`: the app may also write below the folder (used for the release destination; the grant is persisted). */
async function pickFolder(current: string, recursive = false): Promise<string | null> {
  const r = await open({ directory: true, multiple: false, defaultPath: current || undefined, recursive });
  return typeof r === "string" ? r : null;
}

export function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </label>
  );
}

export function PathInput({ value, onChange, placeholder, recursive }: { value: string; onChange: (v: string) => void; placeholder?: string; recursive?: boolean }) {
  return (
    <div className="flex gap-1.5">
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="font-mono text-xs" />
      <Hint label="Choose folder">
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label="Choose folder"
          onClick={async () => {
            const p = await pickFolder(value, recursive);
            if (p) onChange(p);
          }}
        >
          <FolderOpen />
        </Button>
      </Hint>
    </div>
  );
}

/** A file path with a file picker (filtered by extension). */
export function FileInput({ value, onChange, placeholder, extensions }: { value: string; onChange: (v: string) => void; placeholder?: string; extensions: string[] }) {
  return (
    <div className="flex gap-1.5">
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="font-mono text-xs" />
      <Hint label="Choose file">
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label="Choose file"
          onClick={async () => {
            const r = await open({ directory: false, multiple: false, defaultPath: value || undefined, filters: [{ name: extensions.join(", "), extensions }] });
            if (typeof r === "string") onChange(r);
          }}
        >
          <FolderOpen />
        </Button>
      </Hint>
    </div>
  );
}

/** Multi-select of the modules in a tier's root pom.xml; entries not in the pom stay listed so they can be removed. */
export function ModulePicker({ path, selected, onChange }: { path: string; selected: string[]; onChange: (v: string[]) => void }) {
  const [modules, setModules] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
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
  }, [path]);
  if (!path.trim()) return <span className="text-muted-foreground text-xs">Set the tier folder first.</span>;
  if (error) return <span className="text-danger text-xs">Could not read pom.xml: {error}</span>;
  if (modules === null) return <span className="text-muted-foreground text-xs">Reading modules...</span>;
  const all = [...modules, ...selected.filter((m) => !modules.includes(m))];
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
      {all.map((m) => (
        <label key={m} className="flex min-w-0 items-center gap-2 font-mono text-xs">
          <input
            type="checkbox"
            className="accent-foreground size-3.5 shrink-0"
            checked={selected.includes(m)}
            onChange={(e) => onChange(e.target.checked ? [...selected, m] : selected.filter((x) => x !== m))}
          />
          <Hint label={modules.includes(m) ? m : `${m} (not in the pom's <modules>)`}>
            <span className="truncate">
              {m}
              {!modules.includes(m) && <span className="text-warning"> (not in pom)</span>}
            </span>
          </Hint>
        </label>
      ))}
    </div>
  );
}

export function SectionHead({ title, desc, action }: { title: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-x-3 gap-y-2">
      <div className="flex flex-col gap-1">
        <h2 className="panel-title">{title}</h2>
        {desc && <p className="text-muted-foreground max-w-prose text-xs">{desc}</p>}
      </div>
      {action}
    </div>
  );
}

/** MAVEN_OPTS presets sized from the typed RAM (heap about a quarter of it, within 2 to 8 GB). */
export function mavenOptsSuggestions(ramGb: number): string[] {
  const heap = ramGb > 0 ? Math.min(8, Math.max(2, Math.floor(ramGb / 4))) : 0;
  const sizes = heap > 0 ? [heap] : [2, 4];
  return sizes.map((g) => `-Xmx${g}g -XX:+UseParallelGC`);
}

export function ThreadsField({ tier }: { tier: TierKey }) {
  return (
    <Overridable<Threads> path={`tiers.${tier}.threads`} label={`${tierRole(tier)} threads (experimental)`} hint="-T; the log interleaves, and jacoco may misbehave.">
      {(value, set) => (
        <Select value={value} onValueChange={(v) => set(v as Threads)}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {THREADS_OPTIONS.map((t) => (
              <SelectItem key={t} value={t}>
                {t === "off" ? "Off" : t === "1C" ? "1 per core (1C)" : `${t} threads`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Overridable>
  );
}
