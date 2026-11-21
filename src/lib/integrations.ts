import type { ComponentType } from "react";
import { Blocks, Bot, Mail, Server, type LucideIcon } from "lucide-react";
import { JiraDetail } from "@/components/integrations/JiraDetail";
import { McpDetail } from "@/components/integrations/McpDetail";
import { WinscpDetail } from "@/components/integrations/WinscpDetail";
import { getJiraTestResult } from "@/lib/jiraTestState";
import { getMcpStatus } from "@/lib/mcp/store";
import { JIRA_TOKEN, hasSecret } from "@/lib/secrets";
import { getActiveProfile, isIntegrationEnabled, type Settings } from "@/lib/settings";
import { resolveWinscp } from "@/lib/winscp";

export type IntegrationStatus = "connected" | "not-configured" | "error" | "coming-soon" | "disabled";

export interface DetailProps {
  settings: Settings;
  onSave: (patch: Partial<Settings>) => Promise<void>;
}

export interface Integration {
  id: string;
  name: string;
  icon: LucideIcon;
  /** One line, shown on the card. */
  description: string;
  /** What switching it off does, shown in the confirm dialog. */
  disableNote?: string;
  status: (settings: Settings) => Promise<IntegrationStatus>;
  /** The detail view; null means the integration is planned and its card is disabled. */
  Detail: ComponentType<DetailProps> | null;
}

const comingSoon = async (): Promise<IntegrationStatus> => "coming-soon";

/** The integrations, in display order. A new integration is one more entry here. */
export const INTEGRATIONS: Integration[] = [
  {
    id: "jira",
    name: "JIRA",
    icon: Blocks,
    description: "Ticket summaries for release notes (JIRA Cloud).",
    disableNote: "Release notes use the commit titles.",
    status: async (s) => {
      if (!isIntegrationEnabled(s, "jira")) return "disabled";
      if (getJiraTestResult() === false) return "error";
      if (!s.jira.baseUrl.trim() || !s.jira.email.trim()) return "not-configured";
      try {
        return (await hasSecret(JIRA_TOKEN)) ? "connected" : "not-configured";
      } catch {
        return "error";
      }
    },
    Detail: JiraDetail,
  },
  {
    id: "mcp",
    name: "MCP",
    icon: Bot,
    description: "Let Claude read results and start builds in OMS Forge.",
    disableNote: "The server stops and Claude can't reach OMS Forge.",
    status: async (s) => {
      if (!s.mcp.enabled) return "disabled";
      const { state } = getMcpStatus();
      return state === "error" ? "error" : state === "off" ? "not-configured" : "connected";
    },
    Detail: McpDetail,
  },
  {
    id: "winscp",
    name: "WinSCP",
    icon: Server,
    description: "Upload the built EAR to your servers.",
    disableNote: "The upload buttons are hidden.",
    status: async (s) => {
      if (!isIntegrationEnabled(s, "winscp")) return "disabled";
      if (!(await resolveWinscp(s)).ok) return "error";
      return getActiveProfile(s).uploads.targets.length > 0 ? "connected" : "not-configured";
    },
    Detail: WinscpDetail,
  },
  { id: "email", name: "Email", icon: Mail, description: "Send release notes and build results.", status: comingSoon, Detail: null },
];
