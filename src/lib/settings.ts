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

export interface Profile {
  id: string;
  name: string;
  /** Workspace root containing the tier folders. */
  root: string;
  tiers: Record<TierKey, TierConfig>;
}

export interface Settings {
  profiles: Profile[];
  activeProfileId: string;
  /** JDK home used for JAVA_HOME and PATH at run time. */
  javaHome: string;
  /** Maven home (folder containing bin/mvn.cmd). */
  mavenHome: string;
  /** Continue with later tiers after a failed tier. */
  continueOnFailure: boolean;
}

export const SFC_PROFILE: Profile = {
  id: "sfc",
  name: "SFC",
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
  javaHome: "C:\\Users\\malithab\\scoop\\apps\\openjdk8-redhat\\current",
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
    root: p.root ?? "",
    tiers: {
      core: normalizeTier(p.tiers?.core),
      country: normalizeTier(p.tiers?.country),
      custom: normalizeTier(p.tiers?.custom),
    },
  };
}

/** Fill gaps in stored data so older or hand-edited files still load. */
export function normalizeSettings(raw: Partial<Settings> | undefined): Settings {
  const d = cloneDefaults();
  if (!raw) return d;
  const profiles = Array.isArray(raw.profiles) && raw.profiles.length > 0
    ? raw.profiles.map(normalizeProfile)
    : d.profiles;
  const activeProfileId = profiles.some((p) => p.id === raw.activeProfileId)
    ? (raw.activeProfileId as string)
    : profiles[0].id;
  return {
    profiles,
    activeProfileId,
    javaHome: raw.javaHome ?? d.javaHome,
    mavenHome: raw.mavenHome ?? d.mavenHome,
    continueOnFailure: raw.continueOnFailure ?? d.continueOnFailure,
  };
}

/** Load settings; seeds and persists defaults (SFC profile) on first run. */
export async function loadSettings(): Promise<Settings> {
  const store = await getStore();
  const raw = await store.get<Partial<Settings>>(KEY);
  const settings = normalizeSettings(raw);
  if (!raw) await saveSettings(settings);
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

export function newProfile(name = "New profile"): Profile {
  return normalizeProfile({ name });
}

/** Absolute path of a tier folder: root + folder, using the root's separator. */
export function tierPath(profile: Profile, key: TierKey): string {
  const sep = profile.root.includes("/") && !profile.root.includes("\\") ? "/" : "\\";
  return `${profile.root.replace(/[\\/]+$/, "")}${sep}${profile.tiers[key].folder}`;
}
