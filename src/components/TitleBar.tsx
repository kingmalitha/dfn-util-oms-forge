import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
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

  const win = getCurrentWindow();
  return (
    <div data-tauri-drag-region className="bg-log flex h-16 shrink-0 items-stretch border-b border-hairline select-none">
      <div data-tauri-drag-region className="pointer-events-none flex w-20 shrink-0 items-center justify-center border-r border-hairline">
        <Hint label="OMS Forge">
          <img data-tauri-drag-region src="/oms-forge-logo-dark.svg" alt="OMS Forge" className="size-9 object-contain" />
        </Hint>
      </div>
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-3 px-6">
        {children}
      </div>
      <div className="flex h-8 shrink-0 self-start">
        <Hint label="Minimize">
          <button type="button" aria-label="Minimize" className={cn(btn, "hover:bg-white/10")} onClick={() => void win.minimize()}>
            <Minus />
          </button>
        </Hint>
        <Hint label={maximized ? "Restore" : "Maximize"}>
          <button
            type="button"
            aria-label={maximized ? "Restore" : "Maximize"}
            className={cn(btn, "hover:bg-white/10")}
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
