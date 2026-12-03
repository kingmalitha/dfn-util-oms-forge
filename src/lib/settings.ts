import { load, type Store } from "@tauri-apps/plugin-store";
import { DEFAULT_GIT_BLOCKED, GIT_ACTION_IDS, setGitBlocked } from "./gitCommands";
import { detectIdeKind } from "./ide";

/** Tier roles in build order. A tier must be installed before the one after it. */
export const TIER_KEYS = ["core", "country", "custom"] as const;
export type TierKey = (typeof TIER_KEYS)[number];

/** Maven `-T` setting: off, a fixed thread count, or one thread per core. */
export type Threads = "off" | "2" | "4" | "1C";
export const THREADS_OPTIONS: readonly Threads[] = ["off", "2", "4", "1C"];

export interface TierConfig {
  /** Absolute path of the tier's Maven project folder. */
  path: string;
  /** Optional display label; empty means "use the folder's basename". */
  label: string;
  /** Extra Maven arguments always appended for this tier (e.g. "-DforkCount=0"). */
  extraArgs: string;
  /** Base branch for ahead/behind on this tier; empty means "use the profile's baseBranch". */
  baseBranch: string;
  /** Module directories (from the root pom's <modules>) left out when "Skip packaging" is on. */
  skipModules: string[];
  /** Parallel build threads for this tier (experimental). */
  threads: Threads;
}

export interface Jdk {
  id: string;
  /** Display name, e.g. "JDK 8". */
  name: string;
  /** JDK home folder (contains bin/java.exe). */
  path: string;
}

/** Where to find versions in a tier's root pom.xml (XPath-like element paths). */
export interface VersionCheckConfig {
  enabled: boolean;
  /** The tier's own version, e.g. project/version. */
  ownVersionPath: string;
  /** The version of the parent (lower tier), e.g. project/parent/version. */
  parentVersionPath: string;
  /** Identifies the lower tier's artifact, e.g. project/parent/artifactId. */
  parentArtifactPath: string;
}

export const DEFAULT_VERSION_CHECK: VersionCheckConfig = {
  enabled: true,
  ownVersionPath: "project/version",
  parentVersionPath: "project/parent/version",
  parentArtifactPath: "project/parent/artifactId",
};

/** One release step: a tier built with one configured build mode (by id). */
export interface ReleaseStep {
  id: string;
  tier: TierKey;
  modeId: string;
}

export type EvidenceFormat = "pdf" | "docx";
export const EVIDENCE_FORMATS: readonly EvidenceFormat[] = ["pdf", "docx"];

/** MAIN releases from each tier's configured release branch; HOTFIX releases from a branch picked per tier. */
export type ReleaseType = "main" | "hotfix";

/**
 * One placeholder of a release note template and where its value comes from. `source` is one of a closed list (see lib/noteMapping.ts):
 * field:<name>, list:<name>, item:<field>, text, ask, var:<variable name>, empty. Plain data: nothing in it is ever executed.
 */
export interface NoteMapEntry {
  tag: string;
  source: string;
  /** Fixed text. */
  text?: string;
  /** Date pattern of "today" (default dd/MM/yyyy). */
  format?: string;
  /** Question shown when generating ("ask") and its default answer. */
  prompt?: string;
  default?: string;
  /** Rows of the placeholders inside a section (list sources). */
  item?: NoteMapEntry[];
}

/** The placeholder mapping of one template (`templatePath`: "" = built-in). Rows are a list so a workspace override replaces them as a whole. */
export interface NoteMapping {
  templatePath: string;
  entries: NoteMapEntry[];
}

/** A named value a mapping can use (e.g. Author, JIRA project). */
export interface NoteVariable {
  name: string;
  value: string;
}

/** Release note settings of a profile. The text lists are comma separated (edited as plain text). */
export interface ReleaseNoteConfig {
  /** A .docx template with docxtemplater placeholders; empty means the built-in template. */
  templatePath: string;
  /** Build environment line of the Core / Country tier: tokens {version} and {prop:Name} of that tier's root POM. */
  coreLabelTemplate: string;
  countryLabelTemplate: string;
  /** Commit type to note type, e.g. "FIX=BUG, BUG=BUG, NEW=NEW, CHG=CHG". Types not listed are unparsed. */
  typeMap: string;
  /** Commit types left out of the note by default. */
  excludedTypes: string;
  /** When the commits of one JIRA ID disagree on the type, the first listed wins. */
  typePriority: string;
  /** Where each placeholder of the template gets its value; no rows = match the placeholders by name. */
  mapping: NoteMapping;
  /** User-defined variables a mapping row can pick as its source. */
  variables: NoteVariable[];
}

/** Per-profile release definition (Settings, Release tab). */
export interface ReleaseConfig {
  /** Steps run in order. */
  steps: ReleaseStep[];
  /** The artifact to deliver: a file matched by `pattern` (relative to the module folder) in a tier's module. */
  artifact: { tier: TierKey; module: string; pattern: string };
  /** Destination root folder (picked with the folder dialog so the app may write there). */
  destination: string;
  /** Folder below which the files go; tokens {dest} {label} {version} {date} {profile} {prop:Name}. */
  pathTemplate: string;
  formats: EvidenceFormat[];
  /** Default release label, prefilled in the Create release view: tokens {version} {date} {profile} {prop:Name} (artifact tier's root POM). */
  labelTemplate: string;
  /** MAIN release branch per tier (a release must be built from it). */
  mainBranch: Record<TierKey, string>;
  /** Glob that filters the local branches offered for a HOTFIX release, e.g. "*-hotfix". */
  hotfixPattern: string;
  note: ReleaseNoteConfig;
}

export const DEFAULT_TYPE_MAP = "BUG=BUG, FIX=BUG, NEW=NEW, CHG=CHG";
export const DEFAULT_EXCLUDED_TYPES = "TEST, REL";
export const DEFAULT_TYPE_PRIORITY = "NEW, CHG, BUG";

export function defaultReleaseNote(): ReleaseNoteConfig {
  return {
    templatePath: "",
    coreLabelTemplate: "{version} (Core)",
    countryLabelTemplate: "{version} (Country)",
    typeMap: DEFAULT_TYPE_MAP,
    excludedTypes: DEFAULT_EXCLUDED_TYPES,
    typePriority: DEFAULT_TYPE_PRIORITY,
    mapping: { templatePath: "", entries: [] },
    variables: [],
  };
}

export const DEFAULT_RELEASE_TEMPLATE = "{dest}\\{label}\\";
/** The default before release labels existed; a stored template equal to it is migrated to the new default. */
const OLD_RELEASE_TEMPLATE = "{dest}\\{version}\\";

export function defaultReleaseSteps(): ReleaseStep[] {
  return TIER_KEYS.flatMap((tier) => ["unit", "it"].map((modeId) => ({ id: crypto.randomUUID(), tier, modeId })));
}

export function defaultRelease(): ReleaseConfig {
  return {
    steps: defaultReleaseSteps(),
    artifact: { tier: "custom", module: "CustomPackage", pattern: "target/*.ear" },
    destination: "",
    pathTemplate: DEFAULT_RELEASE_TEMPLATE,
    formats: ["pdf"],
    labelTemplate: "{version}",
    mainBranch: { core: "", country: "", custom: "" },
    hotfixPattern: "*-hotfix",
    note: defaultReleaseNote(),
  };
}

/** One place an EAR can be uploaded to: a WinSCP saved site and a folder on it (the login stays in WinSCP). */
export interface UploadTarget {
  id: string;
  name: string;
  /** Name of the saved site in WinSCP (may include its folder, e.g. "Servers/UAT"). */
  savedSite: string;
  /** Folder on the server; empty means the login folder. */
  remoteDir: string;
  /** Ticked by default in the upload dialog. */
  defaultOn: boolean;
}

export interface UploadConfig {
  targets: UploadTarget[];
}

/** WinSCP install: only the folder is stored (no credentials). */
export interface WinscpConfig {
  folder: string;
  /** Build page: upload the EAR by itself after a passed build. */
  uploadAfterBuild: boolean;
  /** When the EAR is already on a target: ask each time, overwrite or skip. */
  ifExists: WinscpIfExists;
}

export type WinscpIfExists = "ask" | "overwrite" | "skip";

export const DEFAULT_WINSCP_FOLDER = "C:\\Program Files (x86)\\WinSCP";

/**
 * The resolved ("legacy shaped") profile every consumer works with: the shared defaults with the
 * workspace's overrides applied (see `resolveProfile`). It is never stored.
 */
export interface Profile {
  id: string;
  name: string;
  /** Id of the JDK (from Settings.jdks) used for this profile's builds. */
  jdkId: string;
  versionCheck: VersionCheckConfig;
  /** Base branch that ahead/behind is measured against (origin/<baseBranch>, cached refs only). */
  baseBranch: string;
  tiers: Record<TierKey, TierConfig>;
  release: ReleaseConfig;
  uploads: UploadConfig;
}

/** The overridable part of a tier. */
export type TierDefaults = Omit<TierConfig, "path" | "label">;

/** Shared defaults: every profile-level field except the identity (name, tier folders and labels). */
export interface ProfileDefaults {
  jdkId: string;
  versionCheck: VersionCheckConfig;
  baseBranch: string;
  tiers: Record<TierKey, TierDefaults>;
  release: ReleaseConfig;
  uploads: UploadConfig;
}

/** Objects merge key by key; arrays and primitives are replaced as a whole. */
export type DeepPartial<T> = T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;
export type ProfileOverrides = DeepPartial<ProfileDefaults>;

/** A stored workspace: identity (name and the three tier folders) plus only what differs from the defaults. */
export interface ProfileRecord {
  id: string;
  name: string;
  tiers: Record<TierKey, { path: string; label: string }>;
  overrides: ProfileOverrides;
}

export interface BuildModeConfig {
  id: string;
  /** Label shown on the run screen. */
  name: string;
  /** Extra Maven arguments for this mode, e.g. "-DskipTests". */
  args: string;
  /** Run `clean` (from the base goals). Off gives an incremental build with a risk of stale classes. */
  clean: boolean;
  /**
   * Append each tier's extra args (e.g. Country's -DforkCount=0). Off for integration-test modes: in-process
   * (unforked) ITs share one JVM across modules, so state such as the H2 "created" flag leaks between them.
   */
  tierArgs: boolean;
}

/** JIRA Cloud connection. The API token is NOT here: it lives in the OS credential store (see secrets.ts). */
export interface JiraConfig {
  /** Site URL, e.g. https://your-site.atlassian.net. */
  baseUrl: string;
  /** Atlassian account email used for Basic auth together with the API token. */
  email: string;
}

export type NotifyStyle = "themed" | "windows" | "off";
export const NOTIFY_STYLES: NotifyStyle[] = ["themed", "windows", "off"];

export type IdeKind = "vscode" | "idea" | "none";
export const IDE_KINDS: IdeKind[] = ["vscode", "idea", "none"];
/** IDE used by "Open in IDE" on failed tests. It is launched by its name on PATH (the shell scope cannot take a typed path); `path` is kept for later use. */
export interface IdeConfig {
  kind: IdeKind;
  path?: string;
}

export interface Settings {
  /** Shared defaults of every workspace; a workspace overrides single fields in `profiles[].overrides`. */
  defaults: ProfileDefaults;
  profiles: ProfileRecord[];
  activeProfileId: string;
  /** Known JDKs; each profile selects one by id. */
  jdks: Jdk[];
  /** Maven home (folder containing bin/mvn.cmd). */
  mavenHome: string;
  /** Continue with later tiers after a failed tier. */
  continueOnFailure: boolean;
  /** Goals after `-B`, shared by every mode. */
  buildBase: string;
  /** Append `-o` (offline) to every build. */
  offline: boolean;
  /** Selectable build modes (the free-form "Custom" mode is always available). */
  buildModes: BuildModeConfig[];
  /** Local Maven repository; `%USERPROFILE%` is expanded at use. */
  m2Repo: string;
  /** Group path under the local repository that the Artifacts page scans and cleans (forward slashes, e.g. "com/dfn/oms"). */
  m2CleanupPath: string;
  /** Desktop notification when a run finishes while the window is not focused. */
  notifyOnFinish: boolean;
  /** Look for a new OMS Forge version once at startup. */
  checkUpdates: boolean;
  /** How notifications look: the in-app themed popup, the Windows toast, or none at all. */
  notifications: { style: NotifyStyle };
  /** Run folders kept in history; older ones are pruned at startup. */
  keepRuns: number;
  /** Value of the MAVEN_OPTS env var for builds; empty means not set. */
  mavenOpts: string;
  /** Machine RAM in GB, typed by the user (not detectable from the webview); 0 means unknown. */
  ramGb: number;
  /** JIRA site and account (no secret). */
  jira: JiraConfig;
  /** Author written into the revision history of a release note. */
  releaseAuthor: string;
  /** Git actions (ids from gitCommands.ts) that may not run. Write actions are blocked by default. */
  git: { blocked: string[]; /** Action ids known when the settings were last saved: a write action not listed here is new and starts blocked. */ seen: string[] };
  /** MCP: HTTP server in the app (localhost `port`), auto-approve for Claude's build requests, and the stdio fallback's path (empty: derived from the dev location). */
  mcp: { enabled: boolean; port: number; autoApprove: boolean; serverPath: string };
  /** IDE for "Open in IDE" (VS Code or IntelliJ, started from PATH). */
  ide: IdeConfig;
  /** Integrations switched on/off by id. A missing id means on. MCP is not here: its switch is mcp.enabled. */
  integrations: { enabled: Record<string, boolean> };
  /** WinSCP install folder (EAR upload). */
  winscp: WinscpConfig;
}

export const DEFAULT_JDK: Jdk = {
  id: "jdk8",
  name: "JDK 8",
  path: "C:\\Users\\malithab\\scoop\\apps\\openjdk8-redhat\\current",
};

/** The seeded SFC values on top of a release config (the only place brokerage names live). */
function sfcRelease(r: ReleaseConfig): ReleaseConfig {
  return {
    ...r,
    labelTemplate: "{prop:CustomOMS_V_Prefix}{prop:Custom_V}",
    mainBranch: { core: "development_sfc", country: "development_sfc", custom: "development_sfc" },
    note: {
      ...r.note,
      coreLabelTemplate: "{prop:OMS_V_Prefix}{prop:OMS_V} (Core)",
      countryLabelTemplate: "{prop:CountryOMS_V_Prefix}{prop:Country_V}_{prop:OMS_V_Suffix} (Country)",
    },
  };
}

const SFC_BASE_BRANCH = "development_sfc";
const SFC_SKIP_MODULES: Record<TierKey, string[]> = {
  core: ["OMSPkg", "PostIntegration"],
  country: ["CountryPackage"],
  custom: ["CustomPackage", "CustomIntegrationTestWeb"],
};

/** Neutral defaults for a fresh install (no brokerage values). */
export function defaultProfileDefaults(jdkId = DEFAULT_JDK.id): ProfileDefaults {
  const tier = (): TierDefaults => ({ extraArgs: "", baseBranch: "", skipModules: [], threads: "off" });
  return {
    jdkId,
    versionCheck: { ...DEFAULT_VERSION_CHECK },
    baseBranch: "",
    tiers: { core: tier(), country: tier(), custom: tier() },
    release: defaultRelease(),
    uploads: { targets: [] },
  };
}

const SFC_ROOT = "D:\\PROJECTS\\OMS\\WORKSPACES\\SFC";

/** The seeded workspace: its paths and its values that differ from the neutral defaults (the only place brokerage names live). */
export const SFC_PROFILE: ProfileRecord = {
  id: "sfc",
  name: "SFC",
  tiers: {
    core: { path: `${SFC_ROOT}\\gbl_x_ntpoms`, label: "" },
    country: { path: `${SFC_ROOT}\\sa_x_ntpoms`, label: "" },
    custom: { path: `${SFC_ROOT}\\sa_sfc_ntpoms`, label: "" },
  },
  overrides: {
    baseBranch: SFC_BASE_BRANCH,
    tiers: {
      core: { skipModules: SFC_SKIP_MODULES.core },
      country: { extraArgs: "-DforkCount=0", skipModules: SFC_SKIP_MODULES.country },
      custom: { skipModules: SFC_SKIP_MODULES.custom },
    },
    release: {
      labelTemplate: sfcRelease(defaultRelease()).labelTemplate,
      mainBranch: sfcRelease(defaultRelease()).mainBranch,
      note: {
        coreLabelTemplate: sfcRelease(defaultRelease()).note.coreLabelTemplate,
        countryLabelTemplate: sfcRelease(defaultRelease()).note.countryLabelTemplate,
      },
    },
  },
};

export const DEFAULT_BUILD_MODES: BuildModeConfig[] = [
  { id: "fast", name: "Fast", args: "-DskipTests", clean: true, tierArgs: true },
  { id: "unit", name: "Unit", args: "", clean: true, tierArgs: true },
  { id: "it", name: "IT", args: "-PIntegrationTestL1", clean: true, tierArgs: false },
];

export const DEFAULT_SETTINGS: Settings = {
  defaults: defaultProfileDefaults(),
  profiles: [SFC_PROFILE],
  activeProfileId: SFC_PROFILE.id,
  jdks: [DEFAULT_JDK],
  mavenHome: "C:\\Program Files\\apache-maven-3.8.4",
  continueOnFailure: false,
  buildBase: "clean install",
  offline: true,
  buildModes: DEFAULT_BUILD_MODES,
  m2Repo: "%USERPROFILE%\\.m2\\repository",
  // Seeded for the SFC setup (the OMS group); other brokerages overwrite it.
  m2CleanupPath: "com/dfn/oms",
  notifyOnFinish: true,
  checkUpdates: true,
  notifications: { style: "themed" },
  keepRuns: 50,
  mavenOpts: "",
  ramGb: 0,
  // A site, not a path; seeded for the SFC setup. Other users overwrite it in Settings.
  jira: { baseUrl: "https://directfn-jira.atlassian.net", email: "" },
  releaseAuthor: "",
  git: { blocked: DEFAULT_GIT_BLOCKED, seen: GIT_ACTION_IDS },
  mcp: { enabled: false, port: 47821, autoApprove: false, serverPath: "" },
  integrations: { enabled: {} },
  winscp: { folder: DEFAULT_WINSCP_FOLDER, uploadAfterBuild: false, ifExists: "ask" },
  // Replaced by detection (VS Code on PATH) the first time settings load without an ide value.
  ide: { kind: "none" },
};

const STORE_FILE = "settings.json";
const KEY = "settings";

let storePromise: Promise<Store> | null = null;

function getStore(): Promise<Store> {
  storePromise ??= load(STORE_FILE, { defaults: {}, autoSave: false });
  return storePromise;
}

function cloneDefaults(): Settings {
  return structuredClone(DEFAULT_SETTINGS);
}

/** Old stored shape: a tier `folder` name under a profile `root`. */
type StoredTier = Partial<TierConfig> & { folder?: string };
type StoredProfile = Omit<Partial<Profile>, "tiers" | "release"> & {
  root?: string;
  tiers?: Partial<Record<TierKey, StoredTier>>;
  release?: Partial<Omit<ReleaseConfig, "artifact" | "mainBranch" | "note">> & {
    artifact?: Partial<ReleaseConfig["artifact"]>;
    mainBranch?: Partial<Record<TierKey, string>>;
    note?: Partial<ReleaseNoteConfig>;
  };
};

/** Join a root and a folder name using the root's separator. */
function joinPath(root: string, folder: string): string {
  const sep = root.includes("/") && !root.includes("\\") ? "/" : "\\";
  return `${root.replace(/[\\/]+$/, "")}${sep}${folder}`;
}

function normalizeTier(t: StoredTier | undefined, root: string, seed: string[]): TierConfig {
  // Migration: path = root + folder.
  const path = t?.path ?? (t?.folder ? (root ? joinPath(root, t.folder) : t.folder) : "");
  return {
    path,
    label: t?.label ?? "",
    extraArgs: t?.extraArgs ?? "",
    baseBranch: t?.baseBranch ?? "",
    // Migration: only the seeded SFC profile gets suggested skip modules, and only when the field is missing.
    skipModules: Array.isArray(t?.skipModules) ? (t?.skipModules as unknown[]).filter((m): m is string => typeof m === "string") : seed,
    threads: THREADS_OPTIONS.includes(t?.threads as Threads) ? (t?.threads as Threads) : "off",
  };
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function normalizeMapEntries(raw: unknown, depth = 0): NoteMapEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: NoteMapEntry[] = [];
  for (const r of raw) {
    if (!isPlain(r) || typeof r.tag !== "string" || !r.tag || seen.has(r.tag)) continue;
    seen.add(r.tag);
    const e: NoteMapEntry = { tag: r.tag, source: str(r.source) ?? "empty" };
    for (const k of ["text", "format", "prompt", "default"] as const) {
      const v = str(r[k]);
      if (v !== undefined) e[k] = v;
    }
    if (depth < 1 && Array.isArray(r.item)) e.item = normalizeMapEntries(r.item, depth + 1);
    out.push(e);
  }
  return out;
}

/** Migration: settings stored before template mapping have no mapping rows and no variables. */
function normalizeMapping(raw: unknown): NoteMapping {
  const m = isPlain(raw) ? raw : {};
  return { templatePath: str(m.templatePath) ?? "", entries: normalizeMapEntries(m.entries) };
}

function normalizeVariables(raw: unknown): NoteVariable[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is NoteVariable => isPlain(v) && typeof v.name === "string" && typeof v.value === "string" && v.name.trim() !== "").map((v) => ({ name: v.name.trim(), value: v.value }));
}

/** Migration: profiles stored before releases existed get the defaults. */
function normalizeRelease(r: StoredProfile["release"], profileId?: string): ReleaseConfig {
  const d = profileId === SFC_PROFILE.id ? sfcRelease(defaultRelease()) : defaultRelease();
  const steps = Array.isArray(r?.steps)
    ? r.steps
        .filter((s) => (TIER_KEYS as readonly string[]).includes(s?.tier as string))
        .map((s) => ({ id: s.id || crypto.randomUUID(), tier: s.tier as TierKey, modeId: s.modeId ?? "" }))
    : d.steps;
  const formats = Array.isArray(r?.formats) ? EVIDENCE_FORMATS.filter((f) => r.formats!.includes(f)) : d.formats;
  const a = r?.artifact;
  return {
    steps,
    artifact: {
      tier: (TIER_KEYS as readonly string[]).includes(a?.tier as string) ? (a!.tier as TierKey) : d.artifact.tier,
      module: a?.module ?? d.artifact.module,
      pattern: a?.pattern ?? d.artifact.pattern,
    },
    destination: r?.destination ?? d.destination,
    // Migration: the old default folder template follows the new label default; a customised one is kept.
    pathTemplate: r?.pathTemplate?.trim() && r.pathTemplate !== OLD_RELEASE_TEMPLATE ? r.pathTemplate : d.pathTemplate,
    formats,
    labelTemplate: r?.labelTemplate?.trim() ? r.labelTemplate : d.labelTemplate,
    mainBranch: {
      core: r?.mainBranch?.core ?? d.mainBranch.core,
      country: r?.mainBranch?.country ?? d.mainBranch.country,
      custom: r?.mainBranch?.custom ?? d.mainBranch.custom,
    },
    hotfixPattern: r?.hotfixPattern ?? d.hotfixPattern,
    note: {
      templatePath: r?.note?.templatePath ?? d.note.templatePath,
      coreLabelTemplate: r?.note?.coreLabelTemplate?.trim() ? r.note.coreLabelTemplate : d.note.coreLabelTemplate,
      countryLabelTemplate: r?.note?.countryLabelTemplate?.trim() ? r.note.countryLabelTemplate : d.note.countryLabelTemplate,
      typeMap: r?.note?.typeMap?.trim() ? r.note.typeMap : d.note.typeMap,
      excludedTypes: r?.note?.excludedTypes ?? d.note.excludedTypes,
      typePriority: r?.note?.typePriority?.trim() ? r.note.typePriority : d.note.typePriority,
      mapping: normalizeMapping(r?.note?.mapping),
      variables: normalizeVariables(r?.note?.variables),
    },
  };
}

function normalizeUploads(u: unknown): UploadConfig {
  const list = isPlain(u) && Array.isArray(u.targets) ? (u.targets as unknown[]) : [];
  return {
    targets: list.filter(isPlain).map((t) => ({
      id: typeof t.id === "string" && t.id ? t.id : crypto.randomUUID(),
      name: typeof t.name === "string" ? t.name : "",
      savedSite: typeof t.savedSite === "string" ? t.savedSite : "",
      remoteDir: typeof t.remoteDir === "string" ? t.remoteDir : "",
      defaultOn: typeof t.defaultOn === "boolean" ? t.defaultOn : true,
    })),
  };
}

export function normalizeProfile(p: StoredProfile): Profile {
  const root = p.root ?? "";
  const seed = (k: TierKey) => (p.id === SFC_PROFILE.id ? [...SFC_SKIP_MODULES[k]] : []);
  return {
    id: p.id || crypto.randomUUID(),
    name: p.name ?? "",
    jdkId: p.jdkId ?? "",
    versionCheck: {
      enabled: p.versionCheck?.enabled ?? DEFAULT_VERSION_CHECK.enabled,
      ownVersionPath: p.versionCheck?.ownVersionPath || DEFAULT_VERSION_CHECK.ownVersionPath,
      parentVersionPath: p.versionCheck?.parentVersionPath || DEFAULT_VERSION_CHECK.parentVersionPath,
      parentArtifactPath: p.versionCheck?.parentArtifactPath || DEFAULT_VERSION_CHECK.parentArtifactPath,
    },
    // Migration: the seeded SFC profile gets its known base branch; other profiles start empty.
    baseBranch: p.baseBranch ?? (p.id === SFC_PROFILE.id ? SFC_BASE_BRANCH : ""),
    tiers: {
      core: normalizeTier(p.tiers?.core, root, seed("core")),
      country: normalizeTier(p.tiers?.country, root, seed("country")),
      custom: normalizeTier(p.tiers?.custom, root, seed("custom")),
    },
    release: normalizeRelease(p.release, p.id),
    // Migration: workspaces stored before the WinSCP upload have no targets.
    uploads: normalizeUploads(p.uploads),
  };
}

function normalizeJdk(j: Partial<Jdk>): Jdk {
  return { id: j.id || crypto.randomUUID(), name: j.name ?? "", path: j.path ?? "" };
}

type StoredSettings = Omit<Partial<Settings>, "profiles" | "defaults"> & { javaHome?: string; defaults?: unknown; profiles?: unknown[] };

function isPlain(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** `base` with `over` applied: objects merge key by key, arrays and primitives are replaced as a whole. Returns fresh data. */
export function mergeDeep<T>(base: T, over: unknown): T {
  if (over === undefined) return structuredClone(base);
  if (isPlain(base) && isPlain(over)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(base)) out[k] = mergeDeep(base[k], over[k]);
    for (const k of Object.keys(over)) if (!(k in out) && over[k] !== undefined) out[k] = structuredClone(over[k]);
    return out as T;
  }
  return structuredClone(over) as T;
}

/** Equality for override comparison: step ids are random and ignored. */
const stable = (v: unknown) => JSON.stringify(v, (k, x) => (k === "id" ? undefined : x));

/** The parts of `full` that differ from `base` (same shape, only changed leaves); undefined when nothing differs. */
function diffOverrides(base: unknown, full: unknown): unknown {
  if (isPlain(base) && isPlain(full)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(full)) {
      const d = diffOverrides(base[k], full[k]);
      if (d !== undefined) out[k] = d;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return stable(base) === stable(full) ? undefined : structuredClone(full);
}

/** The overridable fields of a resolved profile. */
function extractDefaults(p: Profile): ProfileDefaults {
  const tier = (k: TierKey): TierDefaults => {
    const { extraArgs, baseBranch, skipModules, threads } = p.tiers[k];
    return { extraArgs, baseBranch, skipModules, threads };
  };
  return {
    jdkId: p.jdkId,
    versionCheck: p.versionCheck,
    baseBranch: p.baseBranch,
    tiers: { core: tier("core"), country: tier("country"), custom: tier("custom") },
    release: p.release,
    uploads: p.uploads,
  };
}

/** Validate a stored workspace against the defaults: keep identity, re-derive the overrides from the merged, normalized result. */
function normalizeRecord(raw: unknown, defaults: ProfileDefaults): ProfileRecord {
  const p = (isPlain(raw) ? raw : {}) as { id?: string; name?: string; tiers?: Partial<Record<TierKey, { path?: string; label?: string }>>; overrides?: unknown };
  const merged = mergeDeep(defaults, isPlain(p.overrides) ? p.overrides : {});
  const full = normalizeProfile({ ...(merged as unknown as StoredProfile), id: "_" });
  const tier = (k: TierKey) => ({ path: p.tiers?.[k]?.path ?? "", label: p.tiers?.[k]?.label ?? "" });
  return {
    id: p.id || crypto.randomUUID(),
    name: p.name ?? "",
    tiers: { core: tier("core"), country: tier("country"), custom: tier("custom") },
    overrides: (diffOverrides(defaults, extractDefaults(full)) ?? {}) as ProfileOverrides,
  };
}

/** Stored blocked ids without unknown ids; a write action newer than the stored `seen` list (legacy: fetch) starts blocked. */
function normalizeGitBlocked(g: { blocked?: unknown; seen?: unknown } | undefined): string[] {
  if (!Array.isArray(g?.blocked)) return [...DEFAULT_GIT_BLOCKED];
  const blocked = (g.blocked as unknown[]).filter((id): id is string => typeof id === "string" && GIT_ACTION_IDS.includes(id));
  const seen = Array.isArray(g?.seen) ? (g.seen as unknown[]) : GIT_ACTION_IDS.filter((id) => id !== "fetch");
  for (const id of DEFAULT_GIT_BLOCKED) if (!seen.includes(id) && !blocked.includes(id)) blocked.push(id);
  return blocked;
}

/** Fill gaps in stored data and migrate the old global `javaHome` into a JDK entry. */
export function normalizeSettings(raw: StoredSettings | undefined): Settings {
  const d = cloneDefaults();
  if (!raw) return d;
  let jdks = Array.isArray(raw.jdks) ? raw.jdks.map(normalizeJdk) : [];
  if (jdks.length === 0) {
    // Migration: old settings had a single global javaHome.
    jdks = raw.javaHome ? [{ ...DEFAULT_JDK, id: "migrated", name: "JDK", path: raw.javaHome }] : d.jdks;
  }
  const stored = Array.isArray(raw.profiles) && raw.profiles.length > 0 ? raw.profiles : null;
  let defaults: ProfileDefaults;
  let profiles: ProfileRecord[];
  if (isPlain(raw.defaults)) {
    defaults = extractDefaults(normalizeProfile({ ...(raw.defaults as StoredProfile), id: "_" }));
    profiles = (stored ?? d.profiles).map((p) => normalizeRecord(p, defaults));
    // Migration: the removed Trace `traceBranchPatterns` field is dropped from the defaults and the overrides by the re-derivation above.
  } else if (stored) {
    // Migration: profiles held every field. The active (else first) profile becomes the shared defaults;
    // each profile keeps only the fields that differ from them as overrides.
    const legacy = stored.map((p) => normalizeProfile(p as StoredProfile));
    const base = legacy.find((p) => p.id === raw.activeProfileId) ?? legacy[0];
    defaults = extractDefaults(base);
    profiles = legacy.map((p) => ({
      id: p.id,
      name: p.name,
      tiers: {
        core: { path: p.tiers.core.path, label: p.tiers.core.label },
        country: { path: p.tiers.country.path, label: p.tiers.country.label },
        custom: { path: p.tiers.custom.path, label: p.tiers.custom.label },
      },
      overrides: (diffOverrides(defaults, extractDefaults(p)) ?? {}) as ProfileOverrides,
    }));
  } else {
    defaults = d.defaults;
    profiles = d.profiles;
  }
  const jdkOk = (id: unknown) => jdks.some((j) => j.id === id);
  if (!jdkOk(defaults.jdkId)) defaults.jdkId = jdks[0].id;
  for (const p of profiles) if (p.overrides.jdkId !== undefined && !jdkOk(p.overrides.jdkId)) delete p.overrides.jdkId;
  const activeProfileId = profiles.some((p) => p.id === raw.activeProfileId)
    ? (raw.activeProfileId as string)
    : profiles[0].id;
  return {
    defaults,
    profiles,
    activeProfileId,
    jdks,
    mavenHome: raw.mavenHome ?? d.mavenHome,
    continueOnFailure: raw.continueOnFailure ?? d.continueOnFailure,
    buildBase: raw.buildBase ?? d.buildBase,
    offline: raw.offline ?? d.offline,
    // Migration: seed the defaults when modes were never stored.
    buildModes: Array.isArray(raw.buildModes)
      ? raw.buildModes.map((m) => ({
          id: m.id || crypto.randomUUID(),
          name: m.name ?? "",
          args: m.args ?? "",
          clean: m.clean ?? true,
          // Migration: modes stored before tierArgs take the seeded default for their id (IT off), else on.
          tierArgs: m.tierArgs ?? DEFAULT_BUILD_MODES.find((d) => d.id === m.id)?.tierArgs ?? true,
        }))
      : d.buildModes,
    m2Repo: raw.m2Repo ?? d.m2Repo,
    // Migration: settings stored before the Artifacts rework get the seeded cleanup group path.
    m2CleanupPath: typeof raw.m2CleanupPath === "string" ? raw.m2CleanupPath : d.m2CleanupPath,
    notifyOnFinish: raw.notifyOnFinish ?? d.notifyOnFinish,
    // Migration: settings stored before auto-update check for updates at startup.
    checkUpdates: typeof raw.checkUpdates === "boolean" ? raw.checkUpdates : d.checkUpdates,
    // Migration: settings stored before the themed popup get the themed style.
    notifications: {
      style: NOTIFY_STYLES.includes(raw.notifications?.style as NotifyStyle) ? (raw.notifications!.style as NotifyStyle) : d.notifications.style,
    },
    keepRuns: Number.isInteger(raw.keepRuns) && (raw.keepRuns as number) >= 1 ? (raw.keepRuns as number) : d.keepRuns,
    mavenOpts: raw.mavenOpts ?? d.mavenOpts,
    ramGb: typeof raw.ramGb === "number" && raw.ramGb > 0 ? raw.ramGb : d.ramGb,
    // Migration: settings stored before the JIRA integration get the seeded site and an empty email.
    jira: { baseUrl: raw.jira?.baseUrl ?? d.jira.baseUrl, email: raw.jira?.email ?? d.jira.email },
    releaseAuthor: raw.releaseAuthor ?? d.releaseAuthor,
    // Migration: settings stored before the git gate block the write actions; unknown ids are dropped.
    // Write actions added since then (for example fetch) start blocked.
    git: { blocked: normalizeGitBlocked(raw.git), seen: [...GIT_ACTION_IDS] },
    // Migration: settings stored before the MCP page have no server path (derived at runtime); before the HTTP server, no enabled/port/autoApprove.
    mcp: {
      enabled: typeof raw.mcp?.enabled === "boolean" ? raw.mcp.enabled : d.mcp.enabled,
      port: Number.isInteger(raw.mcp?.port) && (raw.mcp!.port as number) >= 1024 && (raw.mcp!.port as number) <= 65535 ? (raw.mcp!.port as number) : d.mcp.port,
      autoApprove: typeof raw.mcp?.autoApprove === "boolean" ? raw.mcp.autoApprove : d.mcp.autoApprove,
      serverPath: typeof raw.mcp?.serverPath === "string" ? raw.mcp.serverPath : d.mcp.serverPath,
    },
    // Migration: settings stored before "Open in IDE" get none here; loadSettings then detects VS Code.
    ide: {
      kind: IDE_KINDS.includes(raw.ide?.kind as IdeKind) ? (raw.ide!.kind as IdeKind) : d.ide.kind,
      ...(typeof raw.ide?.path === "string" && raw.ide.path ? { path: raw.ide.path } : {}),
    },
    // Migration: settings stored before integration switches have none (all on); only boolean values are kept, and mcp lives in mcp.enabled.
    integrations: {
      enabled: Object.fromEntries(
        Object.entries(raw.integrations?.enabled ?? {}).filter(([id, v]) => id !== "mcp" && typeof v === "boolean"),
      ) as Record<string, boolean>,
    },
    // Migration: settings stored before the WinSCP upload get the usual install folder.
    // A folder without any backslash is the broken default of an early build ("C:Program Files (x86)WinSCP").
    winscp: { folder: typeof raw.winscp?.folder === "string" && raw.winscp.folder.trim() && raw.winscp.folder.includes("\\") ? raw.winscp.folder : d.winscp.folder, uploadAfterBuild: raw.winscp?.uploadAfterBuild === true,
      // Migration: settings stored before the "if the file exists" choice ask each time.
      ifExists: raw.winscp?.ifExists === "overwrite" || raw.winscp?.ifExists === "skip" ? raw.winscp.ifExists : "ask",
    },
  };
}

/** Whether an integration is switched on (MCP reads mcp.enabled; the others default to on). */
export function isIntegrationEnabled(s: Settings, id: string): boolean {
  return id === "mcp" ? s.mcp.enabled : (s.integrations.enabled[id] ?? true);
}

/** The settings patch that switches an integration on or off. */
export function integrationEnabledPatch(s: Settings, id: string, on: boolean): Partial<Settings> {
  return id === "mcp" ? { mcp: { ...s.mcp, enabled: on } } : { integrations: { enabled: { ...s.integrations.enabled, [id]: on } } };
}

/** Load settings; seeds defaults on first run and persists migrated/normalized data. */
export async function loadSettings(): Promise<Settings> {
  const store = await getStore();
  const raw = await store.get<StoredSettings>(KEY);
  const settings = normalizeSettings(raw);
  if (!raw?.ide) settings.ide = { kind: await detectIdeKind() };
  setGitBlocked(settings.git.blocked);
  if (!raw || JSON.stringify(raw) !== JSON.stringify(settings)) await saveSettings(settings);
  return settings;
}

export async function saveSettings(settings: Settings): Promise<void> {
  setGitBlocked(settings.git.blocked);
  const store = await getStore();
  await store.set(KEY, settings);
  await store.save();
}

/** Replace the stored settings with the first-run defaults. */
export async function resetSettings(): Promise<void> {
  await saveSettings(cloneDefaults());
}

/** Merge the shared defaults with one workspace: the override where set, else the default. */
export function resolveRecord(defaults: ProfileDefaults, rec: ProfileRecord): Profile {
  const m = mergeDeep(defaults, rec.overrides);
  const tier = (k: TierKey): TierConfig => ({ ...m.tiers[k], path: rec.tiers[k].path, label: rec.tiers[k].label });
  return {
    id: rec.id,
    name: rec.name,
    jdkId: m.jdkId,
    versionCheck: m.versionCheck,
    baseBranch: m.baseBranch,
    tiers: { core: tier("core"), country: tier("country"), custom: tier("custom") },
    release: m.release,
    uploads: m.uploads,
  };
}

/** The stored workspace with this id; without an id the active one (else the first). */
export function getRecord(settings: Settings, id?: string): ProfileRecord {
  return settings.profiles.find((p) => p.id === (id ?? settings.activeProfileId)) ?? settings.profiles[0];
}

/**
 * The fully merged, legacy-shaped profile of a workspace (default: the active one).
 * Every consumer reads the profile through this (or `getActiveProfile`), never `settings.profiles` directly.
 */
export function resolveProfile(settings: Settings, id?: string): Profile {
  return resolveRecord(settings.defaults, getRecord(settings, id));
}

export function getActiveProfile(settings: Settings): Profile {
  return resolveProfile(settings);
}

/** The resolved profile with this name (run and release records store the name), if it still exists. */
export function profileByName(settings: Settings, name: string): Profile | undefined {
  const rec = settings.profiles.find((p) => p.name === name);
  return rec ? resolveRecord(settings.defaults, rec) : undefined;
}

/** A new workspace: name, the three folders (an empty label shows the folder name) and only the accepted overrides. */
export function newProfile(name = "New workspace", paths: Partial<Record<TierKey, string>> = {}, overrides: ProfileOverrides = {}): ProfileRecord {
  const tier = (k: TierKey) => ({ path: paths[k] ?? "", label: "" });
  return {
    id: crypto.randomUUID(),
    name,
    tiers: { core: tier("core"), country: tier("country"), custom: tier("custom") },
    overrides: structuredClone(overrides),
  };
}

/** Value at a dotted path (e.g. `release.mainBranch.core`), undefined when missing. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split(".")) {
    if (!isPlain(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** Set the value at a dotted path, creating the objects on the way. */
export function setPath(obj: object, path: string, value: unknown): void {
  const keys = path.split(".");
  let cur = obj as Record<string, unknown>;
  for (const key of keys.slice(0, -1)) {
    if (!isPlain(cur[key])) cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = structuredClone(value);
}

/** Remove the value at a dotted path and any object left empty by it (the field then inherits again). */
export function clearPath(obj: object, path: string): void {
  const keys = path.split(".");
  const trail: Record<string, unknown>[] = [obj as Record<string, unknown>];
  for (const key of keys.slice(0, -1)) {
    const next = trail[trail.length - 1][key];
    if (!isPlain(next)) return;
    trail.push(next);
  }
  delete trail[trail.length - 1][keys[keys.length - 1]];
  for (let i = trail.length - 1; i > 0; i--) {
    if (Object.keys(trail[i]).length > 0) break;
    delete trail[i - 1][keys[i - 1]];
  }
}

/** True when the workspace overrides the field at this dotted path. */
export function hasOverride(rec: ProfileRecord, path: string): boolean {
  return getPath(rec.overrides, path) !== undefined;
}

export function newJdk(name = "New JDK"): Jdk {
  return normalizeJdk({ name });
}

/** JDK selected by a profile (falls back to the first JDK). */
export function getProfileJdk(settings: Settings, profile: Profile): Jdk | undefined {
  return settings.jdks.find((j) => j.id === profile.jdkId) ?? settings.jdks[0];
}

/** Role shown on tier cards, derived from the key (CORE, COUNTRY, CUSTOM). */
export function tierRole(key: TierKey): string {
  return key.toUpperCase();
}

/** Absolute path of a tier folder. */
export function tierPath(profile: Profile, key: TierKey): string {
  return profile.tiers[key].path;
}

/** Last path segment of a folder path. */
export function basename(p: string): string {
  return p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
}

/** Display label for a tier: the user's label, else the folder's basename, else the tier key. */
export function tierLabel(profile: Profile, key: TierKey): string {
  const t = profile.tiers[key];
  return t.label.trim() || basename(t.path) || key;
}
