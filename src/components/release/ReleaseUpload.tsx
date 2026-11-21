import { useRef } from "react";
import { Hint } from "@/components/Hint";
import { UploadEarButton } from "@/components/UploadEarButton";
import { refreshEvidence } from "@/lib/evidence";
import { join } from "@tauri-apps/api/path";
import { exists, readTextFile, stat } from "@tauri-apps/plugin-fs";
import { getActiveProfile, isIntegrationEnabled, profileByName, type Settings } from "@/lib/settings";
import { isFinished, saveRelease, type ReleaseRecord } from "@/lib/release";
import type { ReleaseApi } from "@/lib/useRelease";
import type { UploadResult } from "@/lib/winscp";

const COLOR = { uploaded: "text-success", failed: "text-danger", skipped: "text-muted-foreground", cancelled: "text-warning" } as const;

/**
 * The optional upload after delivery. An upload never changes the release outcome; its results are saved in release.json
 * and written into the evidence documents (without an upload they say "Not uploaded").
 */
export function ReleaseUpload({ rel, record, settings }: { rel: ReleaseApi; record: ReleaseRecord; settings: Settings }) {
  const shown = useRef(rel.record);
  shown.current = rel.record;
  if (!record.artifact || !isFinished(record.status) || !isIntegrationEnabled(settings, "winscp")) return null;
  const artifact = record.artifact;
  const profile = profileByName(settings, record.profile) ?? getActiveProfile(settings);
  const uploads = record.uploads ?? [];

  const resolve = async () => {
    // The delivered copy is the exact file that was hashed; fall back to the built file.
    const delivered = record.deliveredTo ? `${record.deliveredTo}\\${artifact.deliveredName}` : "";
    const path = delivered && (await exists(delivered).catch(() => false)) ? delivered : artifact.path;
    const st = await stat(path).catch(() => null);
    if (!st) return { error: "The EAR of this release is no longer on disk." };
    return { file: { path, name: artifact.name, size: st.size, mtime: st.mtime?.getTime() } };
  };
  const save = async (results: UploadResult[]) => {
    // The upload may finish long after this render: merge into the latest saved record, not the captured one.
    let latest: Partial<ReleaseRecord> = {};
    try {
      latest = JSON.parse(await readTextFile(await join(record.dir, "release.json"))) as ReleaseRecord;
    } catch {
      // Unreadable: fall back to the record at hand.
    }
    const prior = latest.uploads ?? uploads;
    // Keep earlier results of targets this round did not touch.
    const next: ReleaseRecord = { ...record, ...latest, id: record.id, dir: record.dir, uploads: [...prior.filter((u) => !results.some((r) => r.targetId === u.targetId)), ...results] };
    // Only touch the on-screen record when it is this release.
    if (shown.current?.id === record.id) await rel.update(next);
    else await saveRelease(next);
    await refreshEvidence(next, settings);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="field-label">Upload</span>
        <Hint label="The release stays released whatever the upload does.">
          <span className="text-muted-foreground text-[10px] tracking-widest uppercase">Optional</span>
        </Hint>
        <UploadEarButton settings={settings} profile={profile} resolve={resolve} onResults={(r) => void save(r)} />
      </div>
      {uploads.length === 0 ? (
        <div className="text-muted-foreground text-xs">Not uploaded</div>
      ) : (
        uploads.map((u) => (
          <div key={u.targetId} className="flex flex-wrap items-center gap-x-3 text-xs">
            <span className="w-24 shrink-0 truncate font-semibold tracking-wider uppercase">{u.name || u.site}</span>
            <span className={`${COLOR[u.status]} text-[10px] font-semibold tracking-widest uppercase`}>{u.status}</span>
            <span className="text-muted-foreground tabular-nums">{new Date(u.at).toLocaleString()}</span>
            {u.message && <span className="text-muted-foreground min-w-0 break-words">{u.message}</span>}
          </div>
        ))
      )}
    </div>
  );
}
