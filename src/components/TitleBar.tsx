import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Monitor, Moon, Square, Sun, X } from "lucide-react";
import { resolveTheme, setTheme, useTheme, type Theme } from "@/lib/theme";
import { Hint } from "@/components/Hint";
import { cn } from "@/lib/utils";

const btn = "flex h-full w-[46px] items-center justify-center text-muted-foreground transition-colors outline-none hover:text-foreground [&_svg]:size-3.5";

/**
 * Merged top bar (the native title bar is off): logo cell, page controls (children), window controls.
 * The bar and its plain parts are the drag region; interactive controls are not.
 */
export function TitleBar({ children }: { children?: ReactNode }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    const sync = () => void win.isMaximized().then(setMaximized);
    sync();
    const un = win.onResized(sync);
    return () => void un.then((f) => f());
  }, []);

  const theme = useTheme();
  const NEXT: Record<Theme, Theme> = { dark: "light", light: "system", system: "dark" };
  const NAME: Record<Theme, string> = { dark: "Dark", light: "Light", system: "System" };
  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  const win = getCurrentWindow();
  return (
    <div data-tauri-drag-region className="bg-log flex h-16 shrink-0 items-stretch border-b border-hairline select-none">
      <div data-tauri-drag-region className="pointer-events-none flex w-20 shrink-0 items-center justify-center border-r border-hairline">
        <Hint label="OMS Forge">
          <img data-tauri-drag-region src={resolveTheme(theme) === "light" ? "/oms-forge-logo.svg" : "/oms-forge-logo-dark.svg"} alt="OMS Forge" className="size-9 object-contain" />
        </Hint>
      </div>
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-3 px-6">
        {children}
      </div>
      <div className="flex h-8 shrink-0 self-start">
        <Hint label={`Theme: ${NAME[theme]} (switch to ${NAME[NEXT[theme]]})`}>
          <button type="button" aria-label={`Theme: ${NAME[theme]}`} className={cn(btn, "hover:bg-foreground/10")} onClick={() => setTheme(NEXT[theme])}>
            <ThemeIcon />
          </button>
        </Hint>
        <Hint label="Minimize">
          <button type="button" aria-label="Minimize" className={cn(btn, "hover:bg-foreground/10")} onClick={() => void win.minimize()}>
            <Minus />
          </button>
        </Hint>
        <Hint label={maximized ? "Restore" : "Maximize"}>
          <button
            type="button"
            aria-label={maximized ? "Restore" : "Maximize"}
            className={cn(btn, "hover:bg-foreground/10")}
            onClick={() => void win.toggleMaximize()}
          >
            {maximized ? <Copy className="-scale-x-100" /> : <Square className="size-3!" />}
          </button>
        </Hint>
        <Hint label="Close">
          <button type="button" aria-label="Close" className={cn(btn, "hover:bg-[#c42b1c] hover:text-white")} onClick={() => void win.close()}>
            <X />
          </button>
        </Hint>
      </div>
    </div>
  );
}
