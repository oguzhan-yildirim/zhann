import type { Target } from "../core/compile.js";

export type SuiteToolId =
  | "zhann"
  | "mcp-xray"
  | "skill-doctor"
  | "agent-blackbox"
  | "find-my-skill"
  | "mcp-switchboard";

export interface SuiteToolStatus {
  id: SuiteToolId;
  name: string;
  tagline: string;
  roleInZhann: string;
  npmPackage: string;
  repoUrl: string;
  installCommand: string;
  installed: boolean;
  version?: string;
  installSource?: "antigravity-plugin" | "mcp-config" | "current";
  pluginPath?: string;
}

export interface DiscoveredMcpServer {
  name: string;
  hosts: Target[];
  transport: "stdio" | "remote";
  commandOrUrl: string;
  source: string;
  /** Live or cached X-Ray probe metrics when available. */
  xray?: {
    probedAt: string;
    toolCount: number;
    estimatedTokens: number;
    latencyMs: number | null;
    alerts: number;
    status: "ok" | "error" | "timeout";
  };
  /** Static risk flags detected from the config entry (never reveals env values). */
  warnings: string[];
}

export interface SkillIssue {
  severity: "warning" | "error";
  code: "duplicate-name" | "missing-description" | "broken-ref" | "risky-shell" | "oversized";
  message: string;
}

export interface DiscoveredSkill {
  name: string;
  description: string;
  source: "project" | "antigravity" | "antigravity-plugin" | "claude" | "codex";
  scopeLabel: string;
  path: string;
  estimatedTokens: number;
  issues: SkillIssue[];
}

export interface HostReadiness {
  target: Target;
  name: string;
  configDetected: boolean;
  configuredServers: string[];
  requiredServers: string[];
  missingServers: string[];
  hasZhann: boolean;
}

export interface SuiteStatus {
  scannedAt: string;
  tools: SuiteToolStatus[];
  mcpServers: DiscoveredMcpServer[];
  skills: DiscoveredSkill[];
  hostReadiness: HostReadiness[];
  summary: {
    installedTools: number;
    totalTools: number;
    mcpServerCount: number;
    totalKnownMcpTokens: number;
    skillCount: number;
    skillWarnings: number;
    skillTokens: number;
    missingFlowServers: string[];
    missingFlowSkills: string[];
  };
}

export interface RemoteSkillHit {
  repo: string;
  name: string;
  description: string;
  stars: number;
  url: string;
  risk: "low" | "medium" | "high";
  riskReasons: string[];
  installHint: string;
}

export interface ReplayResult {
  runId: string;
  path: string;
  bytes: number;
  redactions: number;
  versions: number;
  html?: string;
}
