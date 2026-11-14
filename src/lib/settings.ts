import { load, type Store } from "@tauri-apps/plugin-store";

/** Tier roles in build order. A tier must be installed before the one after it. */
export const TIER_KEYS = ["core", "country", "custom"] as const;
export type TierKey = (typeof TIER_KEYS)[number];

export interface TierConfig {
  /** Absolute path of the tier's Maven project folder. */
  path: string;
  /** Optional display label; empty means "use the folder's basename". */
  label: string;
  /** Extra Maven arguments always appended for this tier (e.g. "-DforkCount=0"). */
  extraArgs: string;
}

export interface Jdk {
  id: string;
  /** Display name, e.g. "JDK 8". */
  name: string;
  /** JDK home folder (contains bin/java.exe). */
  path: string;
}

export interface Profile {
  id: string;
  name: string;
  /** Id of the JDK (from Settings.jdks) used for this profile's builds. */
  jdkId: string;
  tiers: Record<TierKey, TierConfig>;
}

export interface BuildModeConfig {
  id: string;
  /** Label shown on the run screen. */
  name: string;
  /** Extra Maven arguments for this mode, e.g. "-DskipTests". */
  args: string;
}

export interface Settings {
  profiles: Profile[];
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
}

export const DEFAULT_JDK: Jdk = {
  id: "jdk8",
  name: "JDK 8",
  path: "C:\\Users\\malithab\\scoop\\apps\\openjdk8-redhat\\current",
};

export const SFC_PROFILE: Profile = {
  id: "sfc",
  name: "SFC",
  jdkId: DEFAULT_JDK.id,
  tiers: {
    core: { path: "D:\\PROJECTS\\OMS\\WORKSPACES\\SFC\\gbl_x_ntpoms", label: "", extraArgs: "" },
    country: { path: "D:\\PROJECTS\\OMS\\WORKSPACES\\SFC\\sa_x_ntpoms", label: "", extraArgs: "-DforkCount=0" },
    custom: { path: "D:\\PROJECTS\\OMS\\WORKSPACES\\SFC\\sa_sfc_ntpoms", label: "", extraArgs: "" },
  },
};

export const DEFAULT_BUILD_MODES: BuildModeConfig[] = [
  { id: "fast", name: "Fast", args: "-DskipTests" },
  { id: "unit", name: "Unit", args: "" },
  { id: "it", name: "IT", args: "-PIntegrationTestL1" },
];

export const DEFAULT_SETTINGS: Settings = {
  profiles: [SFC_PROFILE],
  activeProfileId: SFC_PROFILE.id,
  jdks: [DEFAULT_JDK],
  mavenHome: "C:\\Program Files\\apache-maven-3.8.4",
  continueOnFailure: false,
  buildBase: "clean install",
  offline: true,
  buildModes: DEFAULT_BUILD_MODES,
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
type StoredProfile = Omit<Partial<Profile>, "tiers"> & { root?: string; tiers?: Partial<Record<TierKey, StoredTier>> };

/** Join a root and a folder name using the root's separator. */
function joinPath(root: string, folder: string): string {
  const sep = root.includes("/") && !root.includes("\\") ? "/" : "\\";
  return `${root.replace(/[\\/]+$/, "")}${sep}${folder}`;
}

function normalizeTier(t: StoredTier | undefined, root: string): TierConfig {
  // Migration: path = root + folder.
  const path = t?.path ?? (t?.folder ? (root ? joinPath(root, t.folder) : t.folder) : "");
  return { path, label: t?.label ?? "", extraArgs: t?.extraArgs ?? "" };
}

export function normalizeProfile(p: StoredProfile): Profile {
  const root = p.root ?? "";
  return {
    id: p.id || crypto.randomUUID(),
    name: p.name ?? "",
    jdkId: p.jdkId ?? "",
    tiers: {
      core: normalizeTier(p.tiers?.core, root),
      country: normalizeTier(p.tiers?.country, root),
      custom: normalizeTier(p.tiers?.custom, root),
    },
  };
}

function normalizeJdk(j: Partial<Jdk>): Jdk {
  return { id: j.id || crypto.randomUUID(), name: j.name ?? "", path: j.path ?? "" };
}

type StoredSettings = Omit<Partial<Settings>, "profiles"> & { javaHome?: string; profiles?: StoredProfile[] };

/** Fill gaps in stored data and migrate the old global `javaHome` into a JDK entry. */
export function normalizeSettings(raw: StoredSettings | undefined): Settings {
  const d = cloneDefaults();
  if (!raw) return d;
  let jdks = Array.isArray(raw.jdks) ? raw.jdks.map(normalizeJdk) : [];
  if (jdks.length === 0) {
    // Migration: old settings had a single global javaHome.
    jdks = raw.javaHome ? [{ ...DEFAULT_JDK, id: "migrated", name: "JDK", path: raw.javaHome }] : d.jdks;
  }
  const profiles = (Array.isArray(raw.profiles) && raw.profiles.length > 0 ? raw.profiles : d.profiles)
    .map(normalizeProfile)
    .map((p) => (jdks.some((j) => j.id === p.jdkId) ? p : { ...p, jdkId: jdks[0].id }));
  const activeProfileId = profiles.some((p) => p.id === raw.activeProfileId)
    ? (raw.activeProfileId as string)
    : profiles[0].id;
  return {
    profiles,
    activeProfileId,
    jdks,
    mavenHome: raw.mavenHome ?? d.mavenHome,
    continueOnFailure: raw.continueOnFailure ?? d.continueOnFailure,
    buildBase: raw.buildBase ?? d.buildBase,
    offline: raw.offline ?? d.offline,
    // Migration: seed the defaults when modes were never stored.
    buildModes: Array.isArray(raw.buildModes)
      ? raw.buildModes.map((m) => ({ id: m.id || crypto.randomUUID(), name: m.name ?? "", args: m.args ?? "" }))
      : d.buildModes,
  };
}

/** Load settings; seeds defaults on first run and persists migrated/normalized data. */
export async function loadSettings(): Promise<Settings> {
  const store = await getStore();
  const raw = await store.get<StoredSettings>(KEY);
  const settings = normalizeSettings(raw);
  if (!raw || JSON.stringify(raw) !== JSON.stringify(settings)) await saveSettings(settings);
  return settings;
}

export async function saveSettings(settings: Settings): Promise<void> {
  const store = await getStore();
  await store.set(KEY, settings);
  await store.save();
}

export function getActiveProfile(settings: Settings): Profile {
  return settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];
}

export function newProfile(name = "New profile", jdkId = ""): Profile {
  return normalizeProfile({ name, jdkId });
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
