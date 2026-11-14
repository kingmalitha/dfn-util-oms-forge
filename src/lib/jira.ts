import { fetch } from "@tauri-apps/plugin-http";
import { JIRA_TOKEN, getSecret } from "./secrets";
import { loadSettings, type JiraConfig } from "./settings";

/**
 * JIRA Cloud lookup (REST API v3, Basic auth with email:apiToken).
 * The token is read from the OS credential store inside `request` only, at call time. It is never kept,
 * logged or put in an error message, and neither is the Authorization header.
 */

export class JiraError extends Error {}

export interface JiraIssue {
  key: string;
  /** False when the key does not exist or the account cannot see it (the text fields are then empty). */
  found: boolean;
  summary: string;
  issueType: string;
  status: string;
  /** Browse URL, e.g. https://site.atlassian.net/browse/KEY-1. */
  url: string;
}

const TIMEOUT_MS = 15_000;
const BATCH = 50;
const KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/;
const cache = new Map<string, JiraIssue>();

/** Forget the cached issues (kept in memory for the session only). */
export function clearJiraCache(): void {
  cache.clear();
}

function siteOf(cfg: JiraConfig): string {
  const base = cfg.baseUrl.trim().replace(/\/+$/, "");
  if (!base) throw new JiraError("No JIRA site is set. Enter the base URL in Apps > JIRA.");
  if (!/^https:\/\/[^/\s]+$/i.test(base)) throw new JiraError("The JIRA base URL must look like https://your-site.atlassian.net (https, no path).");
  return base;
}

function basic(email: string, token: string): string {
  const bytes = new TextEncoder().encode(`${email}:${token}`);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return `Basic ${btoa(s)}`;
}

/** One authenticated call. Returns the status and parsed JSON (null if the body is not JSON). */
async function request(cfg: JiraConfig, method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const base = siteOf(cfg);
  const email = cfg.email.trim();
  if (!email) throw new JiraError("No account email is set. Enter it in Apps > JIRA.");
  let token: string;
  try {
    token = await getSecret(JIRA_TOKEN);
  } catch {
    throw new JiraError("No JIRA API token is saved. Add one in Apps > JIRA.");
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: basic(email, token),
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl.signal,
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // not JSON: leave null
    }
    if (res.status === 401) throw new JiraError("JIRA rejected the email or API token (401). Check the email and replace the token.");
    if (res.status === 403) throw new JiraError("JIRA denied access (403). The account may lack permission, or the site blocks API tokens.");
    return { status: res.status, json };
  } catch (e) {
    if (e instanceof JiraError) throw e;
    if (ctl.signal.aborted) throw new JiraError(`JIRA did not answer within ${TIMEOUT_MS / 1000} s. Check the network, VPN or proxy.`);
    // Only the plugin's message is used; it carries no headers.
    const m = e instanceof Error ? e.message : String(e);
    throw new JiraError(`Could not reach ${new URL(base).host}: ${m}. Check the network, VPN or proxy.`);
  } finally {
    clearTimeout(timer);
  }
}

/** GET /rest/api/3/myself. Returns the display name of the account the token belongs to. */
export async function testConnection(cfg?: JiraConfig): Promise<{ displayName: string }> {
  const c = cfg ?? (await loadSettings()).jira;
  const { status, json } = await request(c, "GET", "/rest/api/3/myself");
  const name = (json as { displayName?: string } | null)?.displayName;
  if (status !== 200 || !name) throw new JiraError(`Unexpected answer from JIRA (HTTP ${status}). Is the base URL right?`);
  return { displayName: name };
}

interface RawIssue {
  key?: string;
  fields?: { summary?: string; issuetype?: { name?: string }; status?: { name?: string } };
}

/** Search one batch. Newer endpoint first; the old one when the site answers 404 or 410. Status 400 means a key is unknown. */
async function search(cfg: JiraConfig, keys: string[]): Promise<RawIssue[] | "bad"> {
  const body = { jql: `key in (${keys.join(",")})`, fields: ["summary", "issuetype", "status"], maxResults: BATCH };
  let r = await request(cfg, "POST", "/rest/api/3/search/jql", body);
  if (r.status === 404 || r.status === 410) r = await request(cfg, "POST", "/rest/api/3/search", body);
  if (r.status === 400) return "bad";
  if (r.status !== 200) throw new JiraError(`JIRA search failed (HTTP ${r.status}).`);
  return ((r.json as { issues?: RawIssue[] } | null)?.issues ?? []) as RawIssue[];
}

/** Look up keys in batches of 50. Unknown, invalid or inaccessible keys come back with `found: false`. */
export async function getIssues(keys: string[], cfg?: JiraConfig): Promise<Record<string, JiraIssue>> {
  const c = cfg ?? (await loadSettings()).jira;
  const base = siteOf(c);
  const out: Record<string, JiraIssue> = {};
  const missing = (key: string): JiraIssue => ({ key, found: false, summary: "", issueType: "", status: "", url: `${base}/browse/${key}` });
  const todo: string[] = [];
  for (const k of new Set(keys.map((x) => x.trim().toUpperCase()).filter(Boolean))) {
    const hit = cache.get(`${base}|${k}`);
    if (hit) out[k] = hit;
    else if (!KEY_RE.test(k)) out[k] = missing(k);
    else todo.push(k);
  }
  const fill = (raw: RawIssue[], asked: string[]) => {
    for (const i of raw) {
      const key = (i.key ?? "").toUpperCase();
      if (!key) continue;
      const issue: JiraIssue = {
        key,
        found: true,
        summary: i.fields?.summary ?? "",
        issueType: i.fields?.issuetype?.name ?? "",
        status: i.fields?.status?.name ?? "",
        url: `${base}/browse/${key}`,
      };
      cache.set(`${base}|${key}`, issue);
      out[key] = issue;
    }
    for (const k of asked) out[k] ??= missing(k);
  };
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const raw = await search(c, batch);
    if (raw !== "bad") {
      fill(raw, batch);
      continue;
    }
    // A key in the batch does not exist (JIRA rejects the whole query): ask one by one.
    for (const k of batch) {
      const one = await search(c, [k]);
      fill(one === "bad" ? [] : one, [k]);
    }
  }
  return out;
}
