import { Fragment, useEffect, useRef, useState } from "react";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { FlaskConical, type LucideIcon } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from "@/components/ui/command";
import { readModules } from "@/lib/pom";
import { findTestClasses, type TestTarget } from "@/lib/reports";
import type { TierKey } from "@/lib/settings";

export interface PaletteCommand {
  id: string;
  group: string;
  label: string;
  icon?: LucideIcon;
  /** Shortcut hint shown on the right, e.g. "Ctrl+1". */
  shortcut?: string;
  keywords?: string[];
  run: () => void;
}

/** Where test classes are searched (the active profile); null while a run is going. */
export interface TestSource {
  /** Cache key, e.g. the profile id plus its folders. */
  key: string;
  tiers: { tier: TierKey; role: string; path: string }[];
  onRun: (tier: TierKey, test: TestTarget) => void;
}

interface TestHit {
  tier: TierKey;
  role: string;
  module: string;
  name: string;
  source: TestTarget["source"];
}

/** Most test classes indexed per search source and most shown in the palette. */
const INDEX_CAP = 5000;
const SHOW_CAP = 15;
const MIN_QUERY = 2;

const testIndexCache = new Map<string, TestHit[]>();

/** Test classes of every module of the given tiers, read once per source (lazy, on typing). */
async function buildTestIndex(src: TestSource): Promise<TestHit[]> {
  const out: TestHit[] = [];
  for (const t of src.tiers) {
    if (!t.path.trim()) continue;
    const pom = await readTextFile(`${t.path.replace(/[\\/]+$/, "")}\\pom.xml`).catch(() => "");
    for (const module of readModules(pom)) {
      for (const name of await findTestClasses(t.path, module).catch(() => [] as string[])) {
        if (out.length >= INDEX_CAP) return out;
        out.push({ tier: t.tier, role: t.role, module, name, source: /IT$/.test(name) ? "failsafe" : "surefire" });
      }
    }
  }
  return out;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: PaletteCommand[];
  tests: TestSource | null;
}

/** Ctrl+K palette: grouped commands, plus a lazy search over the active profile's test classes. */
export function CommandPalette({ open, onOpenChange, commands, tests }: Props) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<TestHit[]>([]);
  const [loading, setLoading] = useState(false);
  // Set when a command ran, so the dialog does not pull focus back to the old element (the command may focus another).
  const ran = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      onOpenChange(!open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const q = query.trim();
  const testKey = tests?.key;
  useEffect(() => {
    if (!open || !tests || q.length < MIN_QUERY) return;
    const cached = testIndexCache.get(tests.key);
    if (cached) {
      setHits(cached);
      return;
    }
    let alive = true;
    setLoading(true);
    buildTestIndex(tests)
      .then((h) => {
        testIndexCache.set(tests.key, h);
        if (alive) setHits(h);
      })
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // `tests` is covered by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, testKey, q.length >= MIN_QUERY]);

  const choose = (fn: () => void) => {
    ran.current = true;
    onOpenChange(false);
    setTimeout(fn, 0);
  };

  const groups: string[] = [];
  for (const c of commands) if (!groups.includes(c.group)) groups.push(c.group);

  const lq = q.toLowerCase();
  const shownHits =
    tests && q.length >= MIN_QUERY ? hits.filter((h) => h.name.toLowerCase().includes(lq)).slice(0, SHOW_CAP) : [];

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={(e) => {
        if (ran.current) e.preventDefault();
        ran.current = false;
      }}
    >
      <CommandInput value={query} onValueChange={setQuery} placeholder="Search or run..." />
      <CommandList>
        <CommandEmpty>{loading ? "Searching test classes..." : "No matching command."}</CommandEmpty>
        {groups.map((g, i) => (
          <Fragment key={g}>
            {i > 0 && <CommandSeparator />}
            <CommandGroup heading={g}>
              {commands
                .filter((c) => c.group === g)
                .map((c) => {
                  const Icon = c.icon;
                  return (
                    <CommandItem key={c.id} value={`${c.group} ${c.label}`} keywords={c.keywords} onSelect={() => choose(c.run)}>
                      {Icon && <Icon />}
                      <span className="truncate">{c.label}</span>
                      {c.shortcut && <CommandShortcut>{c.shortcut}</CommandShortcut>}
                    </CommandItem>
                  );
                })}
            </CommandGroup>
          </Fragment>
        ))}
        {shownHits.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Test classes">
              {shownHits.map((h) => (
                <CommandItem
                  key={`${h.tier}:${h.module}:${h.name}`}
                  value={`Test classes ${h.name} ${h.module}`}
                  onSelect={() => choose(() => tests?.onRun(h.tier, { module: h.module, className: h.name, method: "", source: h.source }))}
                >
                  <FlaskConical />
                  <span className="truncate font-mono text-xs">{h.name}</span>
                  <CommandShortcut className="truncate">
                    {h.role} · {h.module} · {h.source === "failsafe" ? "IT" : "Unit"}
                  </CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}
