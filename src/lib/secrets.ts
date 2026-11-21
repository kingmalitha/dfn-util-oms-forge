import { invoke } from "@tauri-apps/api/core";
import { audit } from "./audit";

/**
 * Secrets live in the OS credential store (Windows Credential Manager), through the small Rust commands in
 * src-tauri/src/lib.rs. They never go in settings.json, run folders or logs.
 * The UI may only set, delete or test for a secret: `getSecret` is for the code that makes an authenticated
 * request (src/lib/jira.ts), and its result must never be put in React state or logged.
 */
/** Record a secret change in the audit log (the name only, never the value). */
async function audited(action: "set" | "remove", name: string, p: Promise<void>): Promise<void> {
  try {
    await p;
    audit({ category: "secrets", action, summary: `Secret ${name} ${action === "set" ? "stored" : "removed"}`, target: name, result: "ok" });
  } catch (e) {
    audit({ category: "secrets", action, summary: `Secret ${name} could not be ${action === "set" ? "stored" : "removed"}`, target: name, result: "failed" });
    throw e;
  }
}

export const setSecret = (name: string, value: string): Promise<void> => audited("set", name, invoke("set_secret", { name, value }));
export const hasSecret = (name: string): Promise<boolean> => invoke("has_secret", { name });
export const deleteSecret = (name: string): Promise<void> => audited("remove", name, invoke("delete_secret", { name }));
export const getSecret = (name: string): Promise<string> => invoke("get_secret", { name });

/** Credential-store name of the JIRA API token. */
export const JIRA_TOKEN = "jira-api-token";
/** Credential-store name of the MCP bearer token (read by the Rust server and, to build the registration command, by the MCP page). */
export const MCP_TOKEN = "mcp-token";
