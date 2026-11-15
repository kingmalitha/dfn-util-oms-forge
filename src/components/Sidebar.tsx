import { useEffect } from "react";
import { Blocks, FlaskConical, GitCommitHorizontal, Hammer, HardDrive, History, Rocket, ScrollText, Settings, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { navTile } from "@/components/navTile";

export type Page = "build" | "tests" | "history" | "release" | "notes" | "integrations" | "artifacts" | "trace" | "settings";

const TOP: { page: Page; label: string; short: string; icon: LucideIcon; key: string }[] = [
  { page: "build", label: "Build", short: "Build", icon: Hammer, key: "1" },
  { page: "tests", label: "Tests", short: "Tests", icon: FlaskConical, key: "2" },
  { page: "history", label: "History", short: "History", icon: History, key: "3" },
  { page: "release", label: "Release", short: "Release", icon: Rocket, key: "4" },
  { page: "notes", label: "Release notes", short: "Notes", icon: ScrollText, key: "5" },
  { page: "artifacts", label: "Artifacts", short: "Artifact", icon: HardDrive, key: "6" },
  { page: "integrations", label: "Apps", short: "Apps", icon: Blocks, key: "7" },
  { page: "trace", label: "Trace", short: "Trace", icon: GitCommitHorizontal, key: "8" },
];
const SETTINGS = { page: "settings" as Page, label: "Settings", short: "Settings", icon: Settings, key: "9" };
const ALL = [...TOP, SETTINGS];

interface Props {
  page: Page;
  /** `detail` deep-links into the page (the Integrations page opens that integration). */
  onPage: (p: Page, detail?: string) => void;
  /** A run is active: pulsing dot on Build. */
  running: boolean;
  /** The latest run has failed tests: red dot on Tests. */
  testFailures: boolean;
  /** A release is active (or waiting for a decision): pulsing dot on Release. */
  releasing?: boolean;
}

/** Icon-only page switcher (VS Code style). Ctrl+1..9 jump to a page. */
export function Sidebar({ page, onPage, running, testFailures, releasing }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
      const hit = ALL.find((x) => x.key === e.key);
      if (!hit) return;
      e.preventDefault();
      onPage(hit.page);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onPage]);

  const item = (x: (typeof ALL)[number]) => {
    const active = page === x.page;
    const Icon = x.icon;
    return (
          <button key={x.page}
            type="button"
            aria-label={x.label}
            aria-current={active ? "page" : undefined}
            onClick={() => onPage(x.page)}
            className={cn(
              "focus-visible:ring-ring/50 relative flex h-[58px] w-[66px] flex-col items-center justify-center gap-1 border outline-none transition-colors focus-visible:ring-2 [&_svg]:size-6",
              navTile(active),
            )}
          >
            {active && <span className="bg-foreground absolute inset-y-0 -left-px w-0.5" aria-hidden />}
            <Icon strokeWidth={1.5} />
            <span className="text-[10px] leading-none font-semibold tracking-wider uppercase">{x.short}</span>
            {x.page === "build" && running && !releasing && (
              <span className="absolute top-1 right-1 flex size-2" role="img" aria-label="Run in progress">
                <span className="bg-brand status-ping absolute inline-flex size-full rounded-full" />
                <span className="bg-brand relative inline-flex size-2 rounded-full" />
              </span>
            )}
            {x.page === "release" && releasing && (
              <span className="absolute top-1 right-1 flex size-2" role="img" aria-label="Release in progress">
                <span className="bg-brand status-ping absolute inline-flex size-full rounded-full" />
                <span className="bg-brand relative inline-flex size-2 rounded-full" />
              </span>
            )}
            {x.page === "tests" && testFailures && (
              <span className="bg-danger absolute top-1 right-1 size-2 rounded-full" role="img" aria-label="Failed tests in the latest run" />
            )}
          </button>
    );
  };

  return (
    <nav aria-label="Pages" className="bg-log flex w-20 shrink-0 flex-col items-center gap-1 border-r border-hairline py-4">
      {TOP.map(item)}
      <div className="mt-auto">{item(SETTINGS)}</div>
    </nav>
  );
}
