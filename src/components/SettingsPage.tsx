import { PanelHeader } from "@/components/PanelHeader";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { verifyJava } from "@/lib/runner";
import { clearPath, resolveRecord, setPath, type Jdk, type ProfileRecord, type Settings } from "@/lib/settings";
import { SettingsNav } from "@/components/settings/SettingsNav";
import { WorkspaceWizard } from "@/components/WorkspaceWizard";
import { audit } from "@/lib/audit";
import { DEFAULT_GROUP, SETTINGS_GROUPS, sectionDomId } from "@/components/settings/registry";
import { DEFAULTS_SCOPE, SettingsContext, type JdkCheck, type SettingsCtx } from "@/components/settings/shared";

interface Props {
  settings: Settings;
  onSave: (patch: Partial<Settings>) => Promise<void>;
  /** Group (and optionally section) to show (from the command palette); a new `n` navigates again. */
  /** A build or release is live (destructive data actions are disabled). */
  busy?: boolean;
  tabRequest?: { tab: string; section?: string; n: number };
}

// Section/scope survive leaving and re-entering the page.
let lastGroup = DEFAULT_GROUP;
let lastScope = DEFAULTS_SCOPE;
let handledRequest = 0;

/** Edits a draft copy of the settings; nothing is stored until Save. */
export function SettingsPage({ settings, onSave, tabRequest, busy = false }: Props) {
  const [group, setGroup] = useState(lastGroup);
  const [section, setSection] = useState(() => SETTINGS_GROUPS.find((g) => g.id === lastGroup)?.sections[0].id ?? "");
  // A pending scroll: a section id, or "" for the top of the group.
  const [scrollTo, setScrollTo] = useState<{ section: string; n: number } | undefined>();
  const scroller = useRef<HTMLDivElement>(null);
  const shownGroup = useRef(group);
  const [draft, setDraft] = useState<Settings>(() => structuredClone(settings));
  const [checks, setChecks] = useState<Record<string, JdkCheck>>({});
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");
  const [scopeId, setScopeId] = useState(lastScope);
  const [wizard, setWizard] = useState(false);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(settings), [draft, settings]);

  // Re-seed the draft when the stored settings change, unless the user has unsaved edits (or it was our own save).
  const prevSettings = useRef(settings);
  const justSaved = useRef(false);
  useEffect(() => {
    const prev = prevSettings.current;
    if (prev === settings) return;
    prevSettings.current = settings;
    setDraft((d) => (justSaved.current || JSON.stringify(d) === JSON.stringify(prev) ? structuredClone(settings) : d));
    justSaved.current = false;
  }, [settings]);

  const current = SETTINGS_GROUPS.find((g) => g.id === group) ?? SETTINGS_GROUPS[0];

  const goTo = useCallback((g: string, s?: string) => {
    const target = SETTINGS_GROUPS.find((x) => x.id === g);
    if (!target) return;
    const sec = target.sections.find((x) => x.id === s)?.id;
    lastGroup = target.id;
    setGroup(target.id);
    setSection(sec ?? target.sections[0].id);
    setScrollTo((p) => ({ section: sec ?? "", n: (p?.n ?? 0) + 1 }));
  }, []);

  useEffect(() => {
    if (!tabRequest || tabRequest.n === handledRequest) return;
    handledRequest = tabRequest.n;
    goTo(tabRequest.tab, tabRequest.section);
  }, [tabRequest, goTo]);

  // Scroll after the group has rendered: jump to the top of a newly shown group, smooth within the same one.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const switched = shownGroup.current !== group;
    shownGroup.current = group;
    if (switched) box.scrollTop = 0;
    if (!scrollTo?.section) return;
    document.getElementById(sectionDomId(group, scrollTo.section))?.scrollIntoView({ behavior: switched ? "auto" : "smooth", block: "start" });
  }, [group, scrollTo]);

  // Scroll spy: the section whose top has passed into the upper part of the content area is the current one.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const els = Array.from(box.querySelectorAll<HTMLElement>("[data-settings-section]"));
    const update = () => {
      const limit = box.getBoundingClientRect().top + box.clientHeight * 0.2;
      let id = els[0]?.dataset.settingsSection ?? "";
      for (const el of els) if (el.getBoundingClientRect().top <= limit) id = el.dataset.settingsSection ?? id;
      setSection(id);
    };
    const io = new IntersectionObserver(update, { root: box, rootMargin: "0px 0px -80% 0px", threshold: [0, 1] });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [group]);

  const edit = (fn: (d: Settings) => void) => {
    setDraft((d) => {
      const n = structuredClone(d);
      fn(n);
      return n;
    });
    setSaved(false);
  };
  const setJdk = (id: string, patch: Partial<Jdk>) =>
    edit((d) => void Object.assign(d.jdks.find((j) => j.id === id)!, patch));
  const setProfile = (id: string, fn: (p: ProfileRecord) => void) => edit((d) => fn(d.profiles.find((p) => p.id === id)!));

  // The scope being edited: the shared defaults, or one workspace (a deleted workspace falls back to the defaults).
  const rec = draft.profiles.find((p) => p.id === scopeId);
  const scope = rec ? rec.id : DEFAULTS_SCOPE;
  const eff = rec ? resolveRecord(draft.defaults, rec) : draft.defaults;
  const setScope = (s: string) => {
    lastScope = s;
    setScopeId(s);
  };
  const setField = (path: string, value: unknown) =>
    edit((d) => setPath(rec ? d.profiles.find((p) => p.id === rec.id)!.overrides : d.defaults, path, value));
  const resetField = (path: string) => edit((d) => rec && clearPath(d.profiles.find((p) => p.id === rec.id)!.overrides, path));
  const addWorkspace = (r: ProfileRecord) => {
    edit((d) => void d.profiles.push(r));
    setScope(r.id);
  };

  const validate = async (j: Jdk) => {
    setChecks((c) => ({ ...c, [j.id]: { busy: true } }));
    try {
      const v = await verifyJava(j.path, draft.mavenHome);
      setChecks((c) => ({ ...c, [j.id]: { version: v.version, line: v.line } }));
    } catch (e) {
      setChecks((c) => ({ ...c, [j.id]: { error: e instanceof Error ? e.message : String(e) } }));
    }
  };

  const removeJdk = (id: string) =>
    edit((d) => {
      if (d.jdks.length <= 1) return;
      d.jdks = d.jdks.filter((j) => j.id !== id);
      if (d.defaults.jdkId === id) d.defaults.jdkId = d.jdks[0].id;
      for (const p of d.profiles) if (p.overrides.jdkId === id) delete p.overrides.jdkId;
    });

  const removeProfile = (id: string) =>
    edit((d) => {
      if (d.profiles.length <= 1) return;
      d.profiles = d.profiles.filter((p) => p.id !== id);
      if (d.activeProfileId === id) d.activeProfileId = d.profiles[0].id;
    });

  const save = async () => {
    setErr("");
    try {
      const before = settings.profiles;
      await onSave({
        jdks: draft.jdks,
        defaults: draft.defaults,
        profiles: draft.profiles,
        activeProfileId: draft.activeProfileId,
        mavenHome: draft.mavenHome,
        buildBase: draft.buildBase,
        offline: draft.offline,
        buildModes: draft.buildModes,
        m2Repo: draft.m2Repo,
        m2CleanupPath: draft.m2CleanupPath,
        notifyOnFinish: draft.notifyOnFinish,
        checkUpdates: draft.checkUpdates,
        notifications: draft.notifications,
        keepRuns: draft.keepRuns,
        mavenOpts: draft.mavenOpts,
        ramGb: draft.ramGb,
        jira: draft.jira,
        git: draft.git,
        ide: draft.ide,
      });
      audit({ category: "settings", action: "save", summary: "Settings changed", result: "ok" });
      for (const p of draft.profiles) if (!before.some((b) => b.id === p.id)) audit({ category: "settings", action: "add", summary: `Workspace ${p.name || "(unnamed)"} added`, workspace: p.name, result: "ok" });
      for (const p of before) if (!draft.profiles.some((d) => d.id === p.id)) audit({ category: "settings", action: "delete", summary: `Workspace ${p.name || "(unnamed)"} deleted`, workspace: p.name, result: "ok" });
      justSaved.current = true;
      setSaved(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const ctx: SettingsCtx = {
    draft, edit, setJdk, setProfile, checks, validate, removeJdk, removeProfile,
    busy, scope, setScope, rec, eff, setField, resetField, addWorkspace, openWizard: () => setWizard(true),
  };
  const sectionLabel = current.sections.find((s) => s.id === section)?.label;

  return (
    <div className="flex min-h-0 flex-1">
      <SettingsNav groups={SETTINGS_GROUPS} activeGroup={current.id} activeSection={section} onSelect={goTo} />
      <div className="flex min-w-0 flex-1 flex-col">
        <PanelHeader
          as="h1"
          className="min-h-12 border-hairline px-6 py-2"
          titleClassName="text-muted-foreground truncate"
          title={
            <>
              <span className="text-foreground">{current.label}</span>
              {sectionLabel && <span> › {sectionLabel}</span>}
            </>
          }
          actions={
            <div className="flex items-center gap-3">
              {err && <span className="text-danger text-sm">{err}</span>}
              {saved && !dirty && <span className="text-success text-sm">Saved</span>}
              {dirty && <Badge variant="warning">Unsaved changes</Badge>}
              <Button
                variant="ghost"
                disabled={!dirty}
                onClick={() => {
                  setDraft(structuredClone(settings));
                  setSaved(false);
                }}
              >
                Revert
              </Button>
              <Button disabled={!dirty} onClick={() => void save()}>
                Save changes
              </Button>
            </div>
          }
        >
          <div className="flex items-center gap-2">
            <span className="field-label">Editing</span>
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger aria-label="Settings scope" size="sm" className="min-w-40 border border-accent bg-surface-input px-3 py-0 text-xs font-semibold tracking-wider uppercase">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={DEFAULTS_SCOPE}>Defaults</SelectItem>
                {draft.profiles.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name || "(unnamed)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </PanelHeader>
        <div ref={scroller} className="min-h-0 flex-1 overflow-auto px-6 pt-6">
          <div className="max-w-[1100px] space-y-10 pb-[60vh]">
            <SettingsContext.Provider value={ctx}>
              {current.sections.map((s) => (
                <section key={s.id} id={sectionDomId(current.id, s.id)} data-settings-section={s.id} className="scroll-mt-2">
                  {s.render(ctx)}
                </section>
              ))}
            </SettingsContext.Provider>
          </div>
        </div>
      </div>
      <WorkspaceWizard open={wizard} onOpenChange={setWizard} settings={draft} onCreate={addWorkspace} />
    </div>
  );
}
