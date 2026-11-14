import { load, type Store } from "@tauri-apps/plugin-store";

/** Tier roles in build order. A tier must be installed before the one after it. */
export const TIER_KEYS = ["core", "country", "custom"] as const;
export type TierKey = (typeof TIER_KEYS)[number];

export interface TierConfig {
  /** Folder name under the profile root (e.g. the Maven project folder). */
  folder: string;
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
  /** Workspace root containing the tier folders. */
  root: string;
  tiers: Record<TierKey, TierConfig>;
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
  root: "D:\\PROJECTS\\OMS\\WORKSPACES\\SFC",
  tiers: {
    core: { folder: "gbl_x_ntpoms", extraArgs: "" },
    country: { folder: "sa_x_ntpoms", extraArgs: "-DforkCount=0" },
    custom: { folder: "sa_sfc_ntpoms", extraArgs: "" },
  },
};

export const DEFAULT_SETTINGS: Settings = {
  profiles: [SFC_PROFILE],
  activeProfileId: SFC_PROFILE.id,
  jdks: [DEFAULT_JDK],
  mavenHome: "C:\\Program Files\\apache-maven-3.8.4",
  continueOnFailure: false,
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

function normalizeTier(t: Partial<TierConfig> | undefined): TierConfig {
  return { folder: t?.folder ?? "", extraArgs: t?.extraArgs ?? "" };
}

export function normalizeProfile(p: Partial<Profile>): Profile {
  return {
    id: p.id || crypto.randomUUID(),
    name: p.name ?? "",
    jdkId: p.jdkId ?? "",
    root: p.root ?? "",
    tiers: {
      core: normalizeTier(p.tiers?.core),
      country: normalizeTier(p.tiers?.country),
      custom: normalizeTier(p.tiers?.custom),
    },
  };
}

function normalizeJdk(j: Partial<Jdk>): Jdk {
  return { id: j.id || crypto.randomUUID(), name: j.name ?? "", path: j.path ?? "" };
}

type StoredSettings = Partial<Settings> & { javaHome?: string };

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

/** Absolute path of a tier folder: root + folder, using the root's separator. */
export function tierPath(profile: Profile, key: TierKey): string {
  const sep = profile.root.includes("/") && !profile.root.includes("\\") ? "/" : "\\";
  return `${profile.root.replace(/[\\/]+$/, "")}${sep}${profile.tiers[key].folder}`;
}
