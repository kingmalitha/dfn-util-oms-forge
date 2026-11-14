import { Command } from "@tauri-apps/plugin-shell";

/** Show a file in Explorer (its folder opens with the file selected). Only drive-letter paths are allowed by the capability. */
export async function showInExplorer(path: string): Promise<void> {
  const p = path.replace(/\//g, "\\");
  if (!/^[A-Za-z]:\\/.test(p)) throw new Error(`Cannot open ${path}: only local drive paths can be shown in Explorer`);
  // Explorer exits with 1 even when it worked, so the exit code is not checked.
  await Command.create("explorer-select", [`/select,${p}`]).execute();
}
