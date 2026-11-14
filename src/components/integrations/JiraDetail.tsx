import { useState } from "react";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { JiraSection } from "@/components/settings/IntegrationsGroup";
import type { DetailProps } from "@/lib/integrations";
import { setJiraTestResult } from "@/lib/jiraTestState";
import type { Settings } from "@/lib/settings";

/** The JIRA settings section on its own: edits a local draft of the settings, written with Save (the token is saved at once). */
export function JiraDetail({ settings, onSave }: DetailProps) {
  const [draft, setDraft] = useState<Settings>(() => structuredClone(settings));
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(draft.jira) !== JSON.stringify(settings.jira);

  const edit = (fn: (d: Settings) => void) =>
    setDraft((cur) => {
      const next = structuredClone(cur);
      fn(next);
      return next;
    });
  const save = async () => {
    setBusy(true);
    try {
      await onSave({ jira: draft.jira });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <JiraSection draft={{ ...draft, integrations: settings.integrations }} edit={edit} onTested={setJiraTestResult} />
      <div className="flex items-center gap-3">
        <Button disabled={!dirty || busy} onClick={() => void save()}>
          <Save /> Save changes
        </Button>
        {dirty && <span className="text-muted-foreground text-xs">Unsaved changes.</span>}
      </div>
    </div>
  );
}
