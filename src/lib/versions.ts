/** Version-chain checks between tiers (pure logic; the I/O that feeds it lives in versionCheck.ts). */
import type { TierPom } from "./pom";
import type { TierKey } from "./settings";

export type IssueKind = "source-mismatch" | "missing-m2" | "stale-install" | "unresolved" | "unreadable";

export interface VersionIssue {
  id: string;
  kind: IssueKind;
  /** "error" blocks nothing by itself, but is likely to break the build; "warning" is advisory. */
  severity: "error" | "warning";
  upper: TierKey;
  lower: TierKey;
  /** e.g. "COUNTRY → CORE". */
  link: string;
  title: string;
  expected?: string;
  found?: string;
  /** Absolute file and 1-based line the issue points at (0 = unknown). */
  file: string;
  line: number;
  /** Suggested fix, human readable. */
  fix: string;
  /** Text copied by "Copy fix". */
  copyText: string;
  /** Offer "Run from <tier>" for this tier. */
  runFrom?: TierKey;
}

/** What is known about the installed (~/.m2) parent POM a tier needs. */
export interface InstalledParent {
  /** Expected path of the parent POM in the Maven repo. */
  path: string;
  exists: boolean;
  /** Epoch ms of the installed file, when it exists. */
  mtime?: number;
}

export interface VersionInputs {
  /** Tier keys in build order. */
  order: readonly TierKey[];
  /** Display role per tier (CORE, ...). */
  roles: Record<TierKey, string>;
  /** Parsed root POMs; a tier without an entry could not be read. */
  poms: Partial<Record<TierKey, TierPom>>;
  /** Read errors per tier. */
  errors: Partial<Record<TierKey, string>>;
  /** Tiers in the run. */
  inRun: readonly TierKey[];
  /** Installed parent POM per upper tier (only needed when the lower tier is not in the run). */
  installed: Partial<Record<TierKey, InstalledParent>>;
  /** pom.xml mtime per tier (epoch ms). */
  pomMtime: Partial<Record<TierKey, number>>;
  /** Last commit time per tier (epoch ms). */
  lastCommit: Partial<Record<TierKey, number>>;
}

const base = (p: string): string => p.replace(/[\\/]+$/, "").split(/[\\/]/).slice(-2).join("/");

/** Folder + file as shown to the user, e.g. `sa_x_ntpoms/pom.xml`. */
export function shortFile(file: string): string {
  return base(file);
}

export function evaluateVersions(i: VersionInputs): VersionIssue[] {
  const issues: VersionIssue[] = [];
  const inRun = new Set(i.inRun);
  for (const t of i.order) {
    if (inRun.has(t) && i.errors[t]) {
      issues.push({
        id: `unreadable:${t}`,
        kind: "unreadable",
        severity: "warning",
        upper: t,
        lower: t,
        link: i.roles[t],
        title: `${i.roles[t]} pom.xml could not be read`,
        found: i.errors[t],
        file: "",
        line: 0,
        fix: "Check the tier folder in Settings.",
        copyText: i.errors[t] ?? "",
      });
    }
  }
  for (let n = 1; n < i.order.length; n++) {
    const upperKey = i.order[n];
    const lowerKey = i.order[n - 1];
    if (!inRun.has(upperKey)) continue; // Only links whose upper tier is built matter.
    const upper = i.poms[upperKey];
    const lower = i.poms[lowerKey];
    if (!upper?.parent) continue;
    const link = `${i.roles[upperKey]} → ${i.roles[lowerKey]}`;
    const parentVersion = upper.parent.version;
    if (parentVersion.includes("${")) {
      const names = [...parentVersion.matchAll(/\$\{([^}]+)\}/g)].map((m) => m[1]);
      issues.push({
        id: `unresolved:${upperKey}`,
        kind: "unresolved",
        severity: "warning",
        upper: upperKey,
        lower: lowerKey,
        link,
        title: `${i.roles[upperKey]} version uses properties that could not be resolved`,
        found: names.map((p) => `\${${p}}`).join(", "),
        file: upper.file,
        line: upper.parent.line,
        fix: "Check the version paths in the profile's Versions & Git settings.",
        copyText: `${upper.file}:${upper.parent.line} unresolved: ${names.join(", ")}`,
      });
      continue;
    }
    if (inRun.has(lowerKey)) {
      if (!lower || !lower.version || lower.version.includes("${")) continue;
      if (parentVersion !== lower.version) {
        const fix = `Set ${i.roles[upperKey]} parent version to ${lower.version} (${i.roles[lowerKey]}'s current version)`;
        issues.push({
          id: `source-mismatch:${upperKey}`,
          kind: "source-mismatch",
          severity: "error",
          upper: upperKey,
          lower: lowerKey,
          link,
          title: `${i.roles[upperKey]} points at a different ${i.roles[lowerKey]} version than the source`,
          expected: lower.version,
          found: parentVersion,
          file: upper.file,
          line: upper.parent.line,
          fix,
          copyText: `${upper.file}:${upper.parent.line}  parent <version> ${parentVersion} -> ${lower.version}`,
        });
      }
      continue;
    }
    // Lower tier is not in this run: its artifact must already be installed.
    const inst = i.installed[upperKey];
    if (!inst) continue;
    if (!inst.exists) {
      issues.push({
        id: `missing-m2:${upperKey}`,
        kind: "missing-m2",
        severity: "error",
        upper: upperKey,
        lower: lowerKey,
        link,
        title: `${i.roles[lowerKey]} ${parentVersion} is not installed in the Maven repo`,
        expected: inst.path,
        found: "missing",
        file: upper.file,
        line: upper.parent.line,
        fix: `Include ${i.roles[lowerKey]} in this run (Run from ${i.roles[lowerKey]}), or install ${i.roles[lowerKey]} first.`,
        copyText: `${i.roles[lowerKey]} ${parentVersion} missing in Maven repo (${inst.path}). Build ${i.roles[lowerKey]} first or include it in the run.`,
        runFrom: lowerKey,
      });
      continue;
    }
    const newest = Math.max(i.pomMtime[lowerKey] ?? 0, i.lastCommit[lowerKey] ?? 0);
    if (inst.mtime !== undefined && newest > inst.mtime && lower?.version === parentVersion) {
      issues.push({
        id: `stale-install:${upperKey}`,
        kind: "stale-install",
        severity: "warning",
        upper: upperKey,
        lower: lowerKey,
        link,
        title: `Installed ${i.roles[lowerKey]} ${parentVersion} is older than its source`,
        expected: `installed after ${new Date(newest).toLocaleString()}`,
        found: `installed ${new Date(inst.mtime).toLocaleString()}`,
        file: inst.path,
        line: 0,
        fix: `Rebuild ${i.roles[lowerKey]} (Run from ${i.roles[lowerKey]}) to pick up the latest source.`,
        copyText: `Installed ${i.roles[lowerKey]} POM ${inst.path} is older than the source (pom.xml or last commit).`,
        runFrom: lowerKey,
      });
    }
  }
  return issues;
}
