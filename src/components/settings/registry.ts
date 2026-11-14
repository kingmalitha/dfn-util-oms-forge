import { generalGroup, commandsGroup, jdksGroup, mavenGroup } from "./ToolsGroups";
import { performanceGroup } from "./PerformanceGroup";
import { profilesGroup } from "./ProfilesGroup";
import { releaseGroup } from "./ReleaseGroup";
import { gitGroup } from "./GitGroup";
import { dataGroup } from "./DataGroup";
import type { SettingsGroupDef } from "./shared";

/**
 * The settings tree, in display order. A group shows as a header in the nav, each section as a sub-item.
 * Adding a group (for example a future "Integrations" with a JIRA section) is one more entry here;
 * a group with no sections is never shown.
 */
export const SETTINGS_GROUPS: SettingsGroupDef[] = [
  profilesGroup,
  jdksGroup,
  mavenGroup,
  performanceGroup,
  commandsGroup,
  releaseGroup,
  gitGroup,
  generalGroup,
  dataGroup,
].filter((g) => g.sections.length > 0);

export const DEFAULT_GROUP = SETTINGS_GROUPS[0].id;

/** DOM id of a section, shared by the nav (scroll target) and the page (scroll spy). */
export const sectionDomId = (group: string, section: string) => `settings-${group}-${section}`;
