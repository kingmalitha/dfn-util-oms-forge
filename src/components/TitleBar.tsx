import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { cn } from "@/lib/utils";

const btn = "flex h-full w-[46px] items-center justify-center text-foreground/80 transition-colors outline-none [&_svg]:size-3.5";

/** Slim custom title bar (the native one is off). The bar and its plain children are the drag region. */
export function TitleBar() {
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
    <div data-tauri-drag-region className="bg-log flex h-8 shrink-0 items-center justify-between border-b select-none">
      <div data-tauri-drag-region className="pointer-events-none flex items-center gap-2 pl-3">
        <img data-tauri-drag-region src="/oms-forge-logo.svg" alt="" className="size-4 bg-[#e5e5e5] object-contain p-px" />
        <span data-tauri-drag-region className="text-[11px] font-semibold tracking-[0.18em] uppercase">
          OMS Forge
        </span>
      </div>
      <div className="flex h-full">
        <button type="button" aria-label="Minimize" title="Minimize" className={cn(btn, "hover:bg-white/10")} onClick={() => void win.minimize()}>
          <Minus />
        </button>
        <button
          type="button"
          aria-label={maximized ? "Restore" : "Maximize"}
          title={maximized ? "Restore" : "Maximize"}
          className={cn(btn, "hover:bg-white/10")}
          onClick={() => void win.toggleMaximize()}
        >
          {maximized ? <Copy className="-scale-x-100" /> : <Square className="size-3!" />}
        </button>
        <button type="button" aria-label="Close" title="Close" className={cn(btn, "hover:bg-[#c42b1c] hover:text-white")} onClick={() => void win.close()}>
          <X />
        </button>
      </div>
    </div>
  );
}
