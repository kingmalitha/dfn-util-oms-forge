import { useState } from "react";
import { Check, Copy, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Hint } from "@/components/Hint";
import { showInExplorer } from "@/lib/openFolder";
import { useCopied } from "@/lib/useCopied";
import { cn } from "@/lib/utils";

const TAIL = 22;

/** Mono path, truncated in the middle (head shrinks, tail stays), full path in a tooltip. */
export function PathText({ path, className }: { path: string; className?: string }) {
  if (!path) return <span className={cn("text-muted-foreground font-mono text-xs italic", className)}>No folder set</span>;
  const cut = path.length > TAIL ? path.length - TAIL : 0;
  const head = path.slice(0, cut);
  const tail = path.slice(cut);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("text-muted-foreground flex min-w-0 font-mono text-xs", className)}>
          <span className="truncate">{head}</span>
          <span className="shrink-0">{tail}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="font-mono break-all">{path}</TooltipContent>
    </Tooltip>
  );
}

/** Small icon button that copies text and briefly confirms. */
export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [done, flash] = useCopied();
  return (
    <Hint label={done ? "Copied" : label}>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className={cn("size-6 shrink-0", className)}
        aria-label={done ? "Copied" : label}
        disabled={!text}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(flash);
        }}
      >
        {done ? <Check className="text-success size-3.5" /> : <Copy className="size-3.5" />}
      </Button>
    </Hint>
  );
}

/** Small icon button that shows a file or folder in Explorer; a failure shows in its tooltip for a few seconds. */
export function RevealButton({ path, label = "Show in Explorer", className }: { path: string; label?: string; className?: string }) {
  const [error, setError] = useState("");
  const shown = error || label;
  return (
    <Hint label={shown}>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className={cn("size-6 shrink-0", error && "text-danger", className)}
        aria-label={shown}
        disabled={!path}
        onClick={() => {
          showInExplorer(path).catch((e) => {
            setError(e instanceof Error ? e.message : String(e));
            setTimeout(() => setError(""), 5000);
          });
        }}
      >
        <FolderOpen className="size-3.5" />
      </Button>
    </Hint>
  );
}
