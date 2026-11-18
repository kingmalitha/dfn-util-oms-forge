import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { focusMainWindow, NOTIFY_EVENT, type NotifyKind, type NotifyPayload } from "@/lib/notifyWindow";
import { cn } from "@/lib/utils";
import { resolveTheme, useTheme } from "@/lib/theme";

const AUTO_DISMISS_MS = 8000;
const KINDS: NotifyKind[] = ["passed", "failed", "cancelled", "neutral", "attention"];

const BAR: Record<NotifyKind, string> = {
  passed: "bg-success",
  failed: "bg-danger",
  cancelled: "bg-muted-foreground",
  neutral: "bg-muted-foreground",
  attention: "bg-brand",
};

function fromUrl(): NotifyPayload {
  const q = new URLSearchParams(location.search);
  const kind = q.get("kind") as NotifyKind;
  return { body: q.get("body") ?? "", kind: KINDS.includes(kind) ? kind : "neutral" };
}

/** The themed notification popup, shown in its own small window (`?view=notify`). */
export function NotifyView() {
  const theme = useTheme();
  const [p, setP] = useState<NotifyPayload>(fromUrl);
  const [tick, setTick] = useState(0);
  const hover = useRef(false);
  const timer = useRef<number>(0);

  const close = () => void getCurrentWindow().close();
  const arm = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(close, AUTO_DISMISS_MS);
  };

  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    const un = listen<NotifyPayload>(NOTIFY_EVENT, (e) => {
      setP(e.payload);
      setTick((t) => t + 1);
      // The new content remounts the root under a stationary cursor: re-check hover instead of trusting a stale flag.
      requestAnimationFrame(() => {
        const over = !!document.querySelector(".notify-in")?.matches(":hover");
        hover.current = over;
        if (!over) arm();
      });
    });
    return () => void un.then((f) => f());
  }, []);

  useEffect(() => {
    arm();
    return () => window.clearTimeout(timer.current);
  }, []);

  const hold = () => {
    hover.current = true;
    window.clearTimeout(timer.current);
  };
  const open = () => {
    void focusMainWindow()
      .catch((e) => console.error("focus main failed", e))
      .finally(close);
  };

  return (
    <div
      key={tick}
      className="notify-in bg-background text-foreground focus-visible:ring-ring/50 relative outline-none focus-visible:ring-2 focus-visible:ring-inset flex h-screen w-screen cursor-pointer select-none items-center gap-3 overflow-hidden border py-3 pr-9 pl-5"
      onMouseEnter={hold}
      onMouseMove={() => {
        if (!hover.current) hold();
      }}
      onMouseLeave={() => {
        hover.current = false;
        arm();
      }}
      onClick={open}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) open();
      }}
    >
      <span className={cn("absolute inset-y-0 left-0 w-1", BAR[p.kind])} />
      <img src={resolveTheme(theme) === "light" ? "/oms-forge-logo.svg" : "/oms-forge-logo-dark.svg"} alt="" className="size-8 shrink-0 object-contain" />
      <div className="min-w-0">
        <div className="field-label">OMS Forge</div>
        <div className="mt-1 line-clamp-2 text-sm leading-snug break-words">{p.body}</div>
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        className="text-muted-foreground hover:text-foreground absolute top-1.5 right-1.5 flex size-6 items-center justify-center outline-none"
        onClick={(e) => {
          e.stopPropagation();
          close();
        }}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
