import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { INTEGRATIONS, type IntegrationStatus } from "@/lib/integrations";
import { integrationEnabledPatch, isIntegrationEnabled, type Settings } from "@/lib/settings";
import { cn } from "@/lib/utils";

interface Props {
  settings: Settings;
  onSave: (patch: Partial<Settings>) => Promise<void>;
  /** Open this integration's detail (a palette or link request; `n` makes repeat requests distinct). */
  detailRequest?: { id: string; n: number };
}

const BADGE: Record<IntegrationStatus, { text: string; variant: "default" | "danger" | "neutral" }> = {
  connected: { text: "Connected", variant: "default" },
  "not-configured": { text: "Not configured", variant: "neutral" },
  error: { text: "Error", variant: "danger" },
  "coming-soon": { text: "Coming soon", variant: "neutral" },
  disabled: { text: "Disabled", variant: "neutral" },
};

/** Integrations page: a grid of cards (status from the registry in lib/integrations.ts); a configurable card opens its detail view. Each has an on/off switch, confirmed in a dialog. */
export function IntegrationsPage({ settings, onSave, detailRequest }: Props) {
  const [open, setOpen] = useState<string | null>(detailRequest?.id ?? null);
  const [statuses, setStatuses] = useState<Record<string, IntegrationStatus>>({});
  const [confirm, setConfirm] = useState<{ id: string; on: boolean } | null>(null);

  useEffect(() => {
    if (detailRequest) setOpen(detailRequest.id);
  }, [detailRequest]);

  // Re-read when the page returns to the grid or a setting changes (a switch, a detail edit), so a change shows at once.
  useEffect(() => {
    let alive = true;
    for (const i of INTEGRATIONS) {
      i.status(settings).then(
        (s) => alive && setStatuses((cur) => ({ ...cur, [i.id]: s })),
        () => alive && setStatuses((cur) => ({ ...cur, [i.id]: "error" })),
      );
    }
    return () => {
      alive = false;
    };
  }, [open, settings]);

  const target = confirm ? INTEGRATIONS.find((i) => i.id === confirm.id) : undefined;
  const dialog = (
    <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
      <DialogContent className="max-w-md" showClose={false}>
        <DialogHeader>
          <DialogTitle>
            {confirm?.on ? "Enable" : "Disable"} {target?.name}?
          </DialogTitle>
          {!confirm?.on && target?.disableNote && <DialogDescription>{target.disableNote}</DialogDescription>}
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            variant={confirm?.on ? "default" : "destructive"}
            onClick={() => {
              if (confirm) void onSave(integrationEnabledPatch(settings, confirm.id, confirm.on));
              setConfirm(null);
            }}
          >
            {confirm?.on ? "Enable" : "Disable"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const current = INTEGRATIONS.find((i) => i.id === open);
  if (current?.Detail) {
    const Detail = current.Detail;
    return (
      <div className="flex min-h-0 flex-col gap-4">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => setOpen(null)}>
            <ArrowLeft /> Apps
          </Button>
          <h2 className="panel-title">{current.name}</h2>
          {statuses[current.id] && (
            <Badge variant={BADGE[statuses[current.id]].variant}>{BADGE[statuses[current.id]].text}</Badge>
          )}
          <Switch
            className="ml-auto"
            aria-label={`${current.name} enabled`}
            checked={isIntegrationEnabled(settings, current.id)}
            onCheckedChange={(on) => setConfirm({ id: current.id, on })}
          />
        </div>
        <Detail settings={settings} onSave={onSave} />
        {dialog}
      </div>
    );
  }

  return (
    <section aria-label="Apps" className="bg-card flex flex-col border">
      <div className="flex items-center gap-3 border-b px-5 py-3">
        <h2 className="panel-title">Apps</h2>
        <span className="text-muted-foreground text-xs tabular-nums">{INTEGRATIONS.length} apps</span>
      </div>
      <div className="flex flex-col divide-y divide-[#1f1f1f]">
        {INTEGRATIONS.map((i) => {
          const Icon = i.icon;
          const st = i.Detail ? statuses[i.id] : "coming-soon";
          const badge = st ? BADGE[st] : undefined;
          return (
            <div key={i.id} className={cn("flex items-center gap-4 px-5 py-3", !i.Detail && "opacity-50")}>
              <button
                type="button"
                disabled={!i.Detail}
                onClick={() => setOpen(i.id)}
                className={cn(
                  "focus-visible:ring-ring/50 -my-1 flex min-w-0 flex-1 items-center gap-4 py-1 text-left outline-none focus-visible:ring-2",
                  i.Detail ? "group" : "cursor-not-allowed",
                )}
              >
                <Icon className="text-muted-foreground size-5 shrink-0" strokeWidth={1.5} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-semibold tracking-widest uppercase group-hover:underline">{i.name}</span>
                  <span className="text-muted-foreground truncate text-xs">{i.description}</span>
                </span>
              </button>
              {badge && <Badge variant={badge.variant}>{badge.text}</Badge>}
              {i.Detail ? (
                <Switch
                  aria-label={`${i.name} enabled`}
                  checked={isIntegrationEnabled(settings, i.id)}
                  onCheckedChange={(on) => setConfirm({ id: i.id, on })}
                />
              ) : (
                <span className="w-8" aria-hidden />
              )}
              <ChevronRight className={cn("text-muted-foreground size-4 shrink-0", !i.Detail && "invisible")} aria-hidden />
            </div>
          );
        })}
      </div>
      {dialog}
    </section>
  );
}
