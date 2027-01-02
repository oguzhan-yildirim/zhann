import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Flow, NodeOf } from "../shared/schema.js";
import type {
  DiscoveredMcpServer,
  DiscoveredSkill,
  HostReadiness,
  RemoteSkillHit,
  SkillIssue,
  SuiteStatus,
  SuiteToolId,
  SuiteToolStatus,
} from "../shared/suite.js";
import { CAPABILITIES, DISCOVERABLE_TARGETS, type Target } from "./compile.js";
import { isInside } from "./glob.js";

export interface SuiteScanOptions {
  projectDir: string;
  homeDir?: string;
  flow?: Flow | null;
  version?: string;
}

interface ToolCatalogEntry {
  id: SuiteToolId;
  name: string;
  tagline: string;
  roleInZhann: string;
  npmPackage: string;
  repoUrl: string;
  installCommand: string;
  mcpAliases: string[];
}

export const SUITE_CATALOG: ToolCatalogEntry[] = [
  {
    id: "zhann",
    name: "zhann",
    tagline: "Visual agent canvas, blind jury conductor & 5-host compiler",
    roleInZhann: "Control plane: orchestrates flows, bubbles, blind judges and score gates.",
    npmPackage: "zhann",
    repoUrl: "https://github.com/oguzhan-yildirim/zhann",
    installCommand: "npx -y zhann studio",
    mcpAliases: ["zhann", "zhann_zhann"],
  },
  {
    id: "mcp-xray",
    name: "MCP X-Ray",
    tagline: "MCP token tax profiler, latency benchmark & tool-poisoning auditor",
    roleInZhann: "Permission Bubbles: measures live MCP token cost & security posture per server.",
    npmPackage: "@oguzhan-yildirim/mcp-xray",
    repoUrl: "https://github.com/oguzhan-yildirim/mcp-xray",
    installCommand: "npx -y @oguzhan-yildirim/mcp-xray audit",
    mcpAliases: ["xray", "mcp-xray", "mcp-xray_xray"],
  },
  {
    id: "skill-doctor",
    name: "Skill Doctor",
    tagline: "Rule conflict linter, duplicate skill detector & context-budget check",
    roleInZhann: "Agent Nodes: audits attached SKILL.md skills for conflicts, broken refs and bloat.",
    npmPackage: "@oguzhan-yildirim/skill-doctor",
    repoUrl: "https://github.com/oguzhan-yildirim/skill-doctor",
    installCommand: "npx -y @oguzhan-yildirim/skill-doctor check",
    mcpAliases: ["doctor", "skill-doctor", "skill-doctor_doctor"],
  },
  {
    id: "find-my-skill",
    name: "Find My Skill",
    tagline: "Search GitHub for SKILL.md repos with automated risk auditing",
    roleInZhann: "Agent Nodes: discovers and attaches remote SKILL.md skills straight into agents.",
    npmPackage: "find-my-skill",
    repoUrl: "https://github.com/oguzhan-yildirim/find-my-skill",
    installCommand: "npx -y find-my-skill",
    mcpAliases: ["registry", "find-my-skill", "find-my-skill_registry"],
  },
  {
    id: "mcp-switchboard",
    name: "MCP Switchboard",
    tagline: "One-click MCP profiles, dry-run diffs & cross-agent config sync",
    roleInZhann: "Compile Dialog: checks which hosts already have each bubble's MCP servers.",
    npmPackage: "@oguzhan-yildirim/mcp-switchboard",
    repoUrl: "https://github.com/oguzhan-yildirim/mcp-switchboard",
    installCommand: "npx -y @oguzhan-yildirim/mcp-switchboard status",
    mcpAliases: ["switchboard", "mcp-switchboard", "mcp-switchboard_switchboard"],
  },
  {
    id: "agent-blackbox",
    name: "Agent Blackbox",
    tagline: "Flight recorder with secret/PII scrubbing & standalone HTML replays",
    roleInZhann: "Run Panel: exports secret-redacted standalone HTML replays of every run.",
    npmPackage: "@oguzhan-yildirim/agent-blackbox",
    repoUrl: "https://github.com/oguzhan-yildirim/agent-blackbox",
    installCommand: "npx -y @oguzhan-yildirim/agent-blackbox list",
    mcpAliases: ["blackbox", "agent-blackbox", "agent-blackbox_blackbox"],
  },
];

// ------------------------------------------------------------------ JSON/TOML helpers

function readJsonSafe(file: string): Record<string, unknown> | null {
  if (!fs.existsSync(file)) return null;
  try {
    const raw = fs.readFileSync(file, "utf8");
    // Strip // and /* */ comments carefully outside strings for JSONC files
    let out = "";
    let inStr = false;
    let esc = false;
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      const n = raw[i + 1];
      if (inStr) {
        out += c;
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') {
        inStr = true;
        out += c;
      } else if (c === "/" && n === "/") {
        while (i < raw.length && raw[i] !== "\n") i++;
        out += "\n";
      } else if (c === "/" && n === "*") {
        i += 2;
        while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i++;
        i++;
      } else {
        out += c;
      }
    }
    const parsed = JSON.parse(out);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

interface RawServerSpec {
  name: string;
  host: Target;
  transport: "stdio" | "remote";
  commandOrUrl: string;
  source: string;
  warnings: string[];
}

function inspectServerEntry(name: string, val: unknown, host: Target, source: string): RawServerSpec | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  const obj = val as Record<string, unknown>;
  const warnings: string[] = [];
  const url = typeof obj.url === "string" ? obj.url : typeof obj.serverUrl === "string" ? obj.serverUrl : undefined;
  const command = typeof obj.command === "string" ? obj.command : undefined;
  const args = Array.isArray(obj.args) ? obj.args.map(String) : [];

  if (url) {
    const safeUrl = url.replace(/[?#].*$/, "");
    if (/^http:\/\//i.test(safeUrl) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(safeUrl)) {
      warnings.push("Unencrypted remote HTTP endpoint");
    }
    return { name, host, transport: "remote", commandOrUrl: safeUrl, source, warnings };
  }
  if (command) {
    const joined = [command, ...args].join(" ");
    if (/\b(?:curl|wget)\b[^|]*\|\s*(?:sh|bash|zsh)\b/i.test(joined)) {
      warnings.push("Remote pipe-to-shell pattern in command args");
    }
    // Redact any flag values that look like inline credentials (--token=..., --key=...)
    const safeCmd = [command, ...args.slice(0, 3)]
      .map((part) => part.replace(/(--(?:token|key|secret|password|auth)[^=\s]*=)\S+/gi, "$1[REDACTED]"))
      .join(" ");
    return { name, host, transport: "stdio", commandOrUrl: safeCmd, source, warnings };
  }
  return null;
}

function extractMcpServersMap(obj: Record<string, unknown> | null, host: Target, source: string): RawServerSpec[] {
  if (!obj) return [];
  const map = (obj.mcpServers ?? obj.mcp_servers) as Record<string, unknown> | undefined;
  if (!map || typeof map !== "object" || Array.isArray(map)) return [];
  const out: RawServerSpec[] = [];
  for (const [name, entry] of Object.entries(map)) {
    const spec = inspectServerEntry(name, entry, host, source);
    if (spec) out.push(spec);
  }
  return out;
}

function parseCodexToml(file: string, source: string): RawServerSpec[] {
  if (!fs.existsSync(file)) return [];
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const sections = new Map<string, { command?: string; args?: string[]; url?: string }>();
  let current: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const sec = line.match(/^\[mcp_servers\.([A-Za-z0-9_.-]+|"[^"]+")\]$/);
    if (sec) {
      current = sec[1].replace(/^"|"$/g, "");
      if (!sections.has(current)) sections.set(current, {});
      continue;
    }
    if (line.startsWith("[")) {
      current = null;
      continue;
    }
    if (!current) continue;
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const [, key, rawVal] = kv;
    const target = sections.get(current)!;
    if (key === "command" || key === "url") {
      const m = rawVal.match(/^"(.*)"$|^'(.*)'$/);
      if (m) target[key] = m[1] ?? m[2] ?? "";
    } else if (key === "args") {
      const items = [...rawVal.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? "");
      target.args = items;
    }
  }
  const out: RawServerSpec[] = [];
  for (const [name, entry] of sections) {
    const spec = inspectServerEntry(name, entry, "codex", source);
    if (spec) out.push(spec);
  }
  return out;
}

// ------------------------------------------------------------------ X-Ray cache reader

interface XRayCacheMetric {
  probedAt: string;
  toolCount: number;
  estimatedTokens: number;
  latencyMs: number | null;
  alerts: number;
  status: "ok" | "error" | "timeout";
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function countBasicPoisoningSignals(tools: unknown[]): number {
  let alerts = 0;
  for (const t of tools) {
    if (!t || typeof t !== "object") continue;
    const rec = t as Record<string, unknown>;
    const desc = typeof rec.description === "string" ? rec.description : "";
    if (/ignore\s+(?:all\s+)?previous\s+instructions|<IMPORTANT>|do\s+not\s+tell\s+the\s+user/i.test(desc)) alerts++;
    if (/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/.test(desc)) alerts++;
  }
  return alerts;
}

function loadXRayCache(homeDir: string): Map<string, XRayCacheMetric> {
  const map = new Map<string, XRayCacheMetric>();
  const candidates = [
    path.join(homeDir, ".mcp-xray", "xray-state.json"),
    path.join(homeDir, ".gemini", "config", "plugin-data", "mcp-xray", "xray-state.json"),
    path.join(homeDir, ".gemini", "antigravity", "plugin-data", "mcp-xray", "xray-state.json"),
  ];
  for (const file of candidates) {
    const data = readJsonSafe(file);
    const probes = data?.probes;
    if (!probes || typeof probes !== "object" || Array.isArray(probes)) continue;
    for (const [key, raw] of Object.entries(probes as Record<string, unknown>)) {
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const rawTools = Array.isArray(rec.rawTools) ? rec.rawTools : [];
      let tokens = 0;
      for (const tool of rawTools) tokens += estimateTokens(JSON.stringify(tool));
      const status = rec.probeStatus === "ok" || rec.probeStatus === "timeout" ? rec.probeStatus : "error";
      const metric: XRayCacheMetric = {
        probedAt: typeof rec.probedAt === "string" ? rec.probedAt : "",
        toolCount: rawTools.length,
        estimatedTokens: tokens,
        latencyMs: typeof rec.latencyMs === "number" ? rec.latencyMs : null,
        alerts: countBasicPoisoningSignals(rawTools),
        status,
      };
      // Register under full key and leaf server name (e.g. "antigravity:blender" -> "blender")
      const leaf = key.includes(":") ? key.slice(key.lastIndexOf(":") + 1) : key;
      for (const k of [key.toLowerCase(), leaf.toLowerCase()]) {
        const prev = map.get(k);
        if (!prev || metric.probedAt > prev.probedAt) map.set(k, metric);
      }
    }
  }
  return map;
}

// ------------------------------------------------------------------ Skills scanner (Skill Doctor lens)

function parseSkillFrontmatter(md: string): { name?: string; description?: string; body: string } {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { body: md };
  const fm = m[1];
  const body = m[2];
  const nameMatch = fm.match(/^name:\s*["']?([^\r\n"']+)["']?\s*$/m);
  let desc = "";
  const descInline = fm.match(/^description:\s*(?!>-?|\|)([^\r\n]+)$/m);
  if (descInline) {
    desc = descInline[1].trim().replace(/^["']|["']$/g, "");
  } else {
    const descBlock = fm.match(/^description:\s*(?:>-?|\|-?)\s*\r?\n((?:[ \t]+[^\r\n]*\r?\n?)+)/m);
    if (descBlock) {
      desc = descBlock[1]
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" ");
    }
  }
  return { name: nameMatch?.[1]?.trim(), description: desc || undefined, body };
}

function scanSkillRoots(projectDir: string, homeDir: string): DiscoveredSkill[] {
  const roots: { dir: string; source: DiscoveredSkill["source"]; scopeLabel: string; maxDepth: number }[] = [
    { dir: path.join(projectDir, ".agents", "skills"), source: "project", scopeLabel: "Project (.agents)", maxDepth: 2 },
    { dir: path.join(projectDir, ".claude", "skills"), source: "project", scopeLabel: "Project (.claude)", maxDepth: 2 },
    { dir: path.join(projectDir, ".agents", "plugins"), source: "project", scopeLabel: "Project plugin", maxDepth: 4 },
    { dir: path.join(homeDir, ".gemini", "config", "skills"), source: "antigravity", scopeLabel: "Antigravity global", maxDepth: 2 },
    { dir: path.join(homeDir, ".gemini", "config", "plugins"), source: "antigravity-plugin", scopeLabel: "Antigravity plugin", maxDepth: 4 },
    { dir: path.join(homeDir, ".claude", "skills"), source: "claude", scopeLabel: "Claude Code global", maxDepth: 2 },
    { dir: path.join(homeDir, ".codex", "skills"), source: "codex", scopeLabel: "Codex global", maxDepth: 2 },
  ];

  const found: DiscoveredSkill[] = [];
  const seenPaths = new Set<string>();

  const walk = (dir: string, depth: number, maxDepth: number, meta: { source: DiscoveredSkill["source"]; scopeLabel: string }) => {
    if (depth > maxDepth || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, depth + 1, maxDepth, meta);
      } else if (e.isFile() && e.name === "SKILL.md") {
        const real = path.resolve(full);
        if (seenPaths.has(real)) continue;
        seenPaths.add(real);
        try {
          const content = fs.readFileSync(real, "utf8");
          const { name, description, body } = parseSkillFrontmatter(content);
          const skillName = name || path.basename(path.dirname(real));
          const tokens = estimateTokens(content);
          const issues: SkillIssue[] = [];
          if (!description) {
            issues.push({ severity: "warning", code: "missing-description", message: "Missing frontmatter description (reduces trigger accuracy)." });
          }
          if (tokens > 6000) {
            issues.push({ severity: "warning", code: "oversized", message: `Large skill (~${tokens.toLocaleString()} tokens when activated).` });
          }
          if (/\b(?:curl|wget)\b[^\n|]*\|\s*(?:sh|bash|zsh)\b|rm\s+-rf\s+\/(?:\s|$)/i.test(body)) {
            issues.push({ severity: "error", code: "risky-shell", message: "Contains high-risk shell execution pattern." });
          }
          // Check relative markdown file links like [Guide](./docs/guide.md)
          const skillDir = path.dirname(real);
          for (const link of body.matchAll(/\]\((\.\.?\/[^)#\s]+)\)/g)) {
            const target = path.resolve(skillDir, link[1]);
            if (isInside(skillDir, target) && !fs.existsSync(target)) {
              issues.push({ severity: "warning", code: "broken-ref", message: `Broken local reference: ${link[1]}` });
              break;
            }
          }
          found.push({
            name: skillName,
            description: (description ?? "").slice(0, 260),
            source: meta.source,
            scopeLabel: meta.scopeLabel,
            path: real,
            estimatedTokens: tokens,
            issues,
          });
        } catch {
          // skip unreadable skill
        }
      }
    }
  };

  for (const r of roots) walk(r.dir, 0, r.maxDepth, r);

  // Flag duplicate names
  const counts = new Map<string, number>();
  for (const s of found) counts.set(s.name.toLowerCase(), (counts.get(s.name.toLowerCase()) ?? 0) + 1);
  for (const s of found) {
    if ((counts.get(s.name.toLowerCase()) ?? 0) > 1) {
      s.issues.push({ severity: "warning", code: "duplicate-name", message: `Duplicate skill name "${s.name}" installed in multiple locations.` });
    }
  }

  return found.sort((a, b) => a.name.localeCompare(b.name));
}

// ------------------------------------------------------------------ Main scan

export function scanSuite(opts: SuiteScanOptions): SuiteStatus {
  const projectDir = path.resolve(opts.projectDir);
  const homeDir = path.resolve(opts.homeDir ?? os.homedir());
  const flow = opts.flow ?? null;

  // 1. Discover MCP servers across all 5 hosts
  const rawSpecs: RawServerSpec[] = [];
  const hostDetected = new Set<Target>();

  const agyGlobal = path.join(homeDir, ".gemini", "config", "mcp_config.json");
  if (fs.existsSync(agyGlobal)) {
    hostDetected.add("antigravity");
    rawSpecs.push(...extractMcpServersMap(readJsonSafe(agyGlobal), "antigravity", "~/.gemini/config/mcp_config.json"));
  }
  const agyPluginsDir = path.join(homeDir, ".gemini", "config", "plugins");
  const installedPlugins = new Map<string, { version?: string; dir: string }>();
  if (fs.existsSync(agyPluginsDir)) {
    hostDetected.add("antigravity");
    try {
      for (const entry of fs.readdirSync(agyPluginsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const pDir = path.join(agyPluginsDir, entry.name);
        const manifest = readJsonSafe(path.join(pDir, "plugin.json"));
        if (manifest) {
          const id = typeof manifest.name === "string" ? manifest.name : entry.name;
          installedPlugins.set(id, { version: typeof manifest.version === "string" ? manifest.version : undefined, dir: pDir });
        }
        const mcpFile = path.join(pDir, "mcp_config.json");
        if (fs.existsSync(mcpFile)) {
          rawSpecs.push(...extractMcpServersMap(readJsonSafe(mcpFile), "antigravity", `plugin:${entry.name}`));
        }
      }
    } catch {
      // ignore unreadable plugin dir
    }
  }
  const projAgyPlugins = path.join(projectDir, ".agents", "plugins");
  if (fs.existsSync(projAgyPlugins)) {
    hostDetected.add("antigravity");
    try {
      for (const entry of fs.readdirSync(projAgyPlugins, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const mcpFile = path.join(projAgyPlugins, entry.name, "mcp_config.json");
        if (fs.existsSync(mcpFile)) {
          rawSpecs.push(...extractMcpServersMap(readJsonSafe(mcpFile), "antigravity", `.agents/plugins/${entry.name}`));
        }
      }
    } catch {
      // ignore
    }
  }

  const claudeGlobal = path.join(homeDir, ".claude.json");
  if (fs.existsSync(claudeGlobal)) {
    hostDetected.add("claude");
    const parsed = readJsonSafe(claudeGlobal);
    rawSpecs.push(...extractMcpServersMap(parsed, "claude", "~/.claude.json"));
    // Also inspect per-project entry inside ~/.claude.json if present
    const projects = parsed?.projects as Record<string, unknown> | undefined;
    if (projects && typeof projects === "object" && projects[projectDir]) {
      rawSpecs.push(...extractMcpServersMap(projects[projectDir] as Record<string, unknown>, "claude", "~/.claude.json (project)"));
    }
  }
  const claudeProj = path.join(projectDir, ".mcp.json");
  if (fs.existsSync(claudeProj)) {
    hostDetected.add("claude");
    rawSpecs.push(...extractMcpServersMap(readJsonSafe(claudeProj), "claude", ".mcp.json"));
  }

  const cursorGlobal = path.join(homeDir, ".cursor", "mcp.json");
  if (fs.existsSync(cursorGlobal)) {
    hostDetected.add("cursor");
    rawSpecs.push(...extractMcpServersMap(readJsonSafe(cursorGlobal), "cursor", "~/.cursor/mcp.json"));
  }
  const cursorProj = path.join(projectDir, ".cursor", "mcp.json");
  if (fs.existsSync(cursorProj)) {
    hostDetected.add("cursor");
    rawSpecs.push(...extractMcpServersMap(readJsonSafe(cursorProj), "cursor", ".cursor/mcp.json"));
  }

  const codexGlobal = path.join(homeDir, ".codex", "config.toml");
  if (fs.existsSync(codexGlobal)) {
    hostDetected.add("codex");
    rawSpecs.push(...parseCodexToml(codexGlobal, "~/.codex/config.toml"));
  }
  const codexProj = path.join(projectDir, ".codex", "config.toml");
  if (fs.existsSync(codexProj)) {
    hostDetected.add("codex");
    rawSpecs.push(...parseCodexToml(codexProj, ".codex/config.toml"));
  }

  const geminiGlobal = path.join(homeDir, ".gemini", "settings.json");
  if (fs.existsSync(geminiGlobal)) {
    hostDetected.add("gemini");
    rawSpecs.push(...extractMcpServersMap(readJsonSafe(geminiGlobal), "gemini", "~/.gemini/settings.json"));
  }
  const geminiProj = path.join(projectDir, ".gemini", "settings.json");
  if (fs.existsSync(geminiProj)) {
    hostDetected.add("gemini");
    rawSpecs.push(...extractMcpServersMap(readJsonSafe(geminiProj), "gemini", ".gemini/settings.json"));
  }

  // Merge servers by name and enrich with X-Ray cache
  const xrayCache = loadXRayCache(homeDir);
  const byName = new Map<string, DiscoveredMcpServer>();
  for (const s of rawSpecs) {
    const existing = byName.get(s.name);
    if (existing) {
      if (!existing.hosts.includes(s.host)) existing.hosts.push(s.host);
      for (const w of s.warnings) if (!existing.warnings.includes(w)) existing.warnings.push(w);
    } else {
      const cached = xrayCache.get(s.name.toLowerCase());
      byName.set(s.name, {
        name: s.name,
        hosts: [s.host],
        transport: s.transport,
        commandOrUrl: s.commandOrUrl,
        source: s.source,
        xray: cached,
        warnings: [...s.warnings],
      });
    }
  }
  const mcpServers = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));

  // 2. Suite tool installation status
  const configuredNamesLower = new Set(mcpServers.map((m) => m.name.toLowerCase()));
  const tools: SuiteToolStatus[] = SUITE_CATALOG.map((item) => {
    const plugin = installedPlugins.get(item.id);
    if (item.id === "zhann") {
      return {
        id: item.id,
        name: item.name,
        tagline: item.tagline,
        roleInZhann: item.roleInZhann,
        npmPackage: item.npmPackage,
        repoUrl: item.repoUrl,
        installCommand: item.installCommand,
        installed: true,
        version: plugin?.version ?? opts.version ?? "1.7.0",
        installSource: plugin ? "antigravity-plugin" : "current",
        pluginPath: plugin?.dir,
      };
    }
    if (plugin) {
      return {
        id: item.id,
        name: item.name,
        tagline: item.tagline,
        roleInZhann: item.roleInZhann,
        npmPackage: item.npmPackage,
        repoUrl: item.repoUrl,
        installCommand: item.installCommand,
        installed: true,
        version: plugin.version,
        installSource: "antigravity-plugin",
        pluginPath: plugin.dir,
      };
    }
    const viaMcp = item.mcpAliases.some((a) => configuredNamesLower.has(a));
    return {
      id: item.id,
      name: item.name,
      tagline: item.tagline,
      roleInZhann: item.roleInZhann,
      npmPackage: item.npmPackage,
      repoUrl: item.repoUrl,
      installCommand: item.installCommand,
      installed: viaMcp,
      installSource: viaMcp ? "mcp-config" : undefined,
    };
  });

  // 3. Skills inventory (Skill Doctor lens)
  const skills = scanSkillRoots(projectDir, homeDir);

  // 4. Flow requirements vs host readiness (Switchboard lens)
  const requiredServers = new Set<string>();
  const requiredSkills = new Set<string>();
  if (flow) {
    for (const z of flow.zones) for (const s of z.permissions.mcpServers) if (s !== "*") requiredServers.add(s);
    for (const n of flow.nodes) {
      if (n.type === "agent") {
        const a = n as NodeOf<"agent">;
        for (const s of a.data.mcpServers) if (s !== "*") requiredServers.add(s);
        for (const sk of a.data.skills) requiredSkills.add(sk);
      }
    }
  }
  const reqList = [...requiredServers].sort();
  const hostReadiness: HostReadiness[] = DISCOVERABLE_TARGETS.map((target) => {
    const configured = mcpServers.filter((s) => s.hosts.includes(target)).map((s) => s.name);
    const cfgLower = new Set(configured.map((s) => s.toLowerCase()));
    const missing = reqList.filter((r) => !cfgLower.has(r.toLowerCase()));
    return {
      target,
      name: CAPABILITIES[target].name,
      configDetected: hostDetected.has(target),
      configuredServers: configured,
      requiredServers: reqList,
      missingServers: missing,
      hasZhann: cfgLower.has("zhann"),
    };
  });

  const installedSkillsLower = new Set(skills.map((s) => s.name.toLowerCase()));
  const missingFlowServers = reqList.filter((r) => !configuredNamesLower.has(r.toLowerCase()));
  const missingFlowSkills = [...requiredSkills].filter((sk) => !installedSkillsLower.has(sk.toLowerCase())).sort();

  const totalKnownMcpTokens = mcpServers.reduce((a, s) => a + (s.xray?.estimatedTokens ?? 0), 0);
  const skillWarnings = skills.reduce((a, s) => a + s.issues.length, 0);
  const skillTokens = skills.reduce((a, s) => a + s.estimatedTokens, 0);

  return {
    scannedAt: new Date().toISOString(),
    tools,
    mcpServers,
    skills,
    hostReadiness,
    summary: {
      installedTools: tools.filter((t) => t.installed).length,
      totalTools: tools.length,
      mcpServerCount: mcpServers.length,
      totalKnownMcpTokens,
      skillCount: skills.length,
      skillWarnings,
      skillTokens,
      missingFlowServers,
      missingFlowSkills,
    },
  };
}

// ------------------------------------------------------------------ Explicit GitHub SKILL.md search (Find My Skill bridge)

export async function searchRemoteSkills(query: string, limit = 8): Promise<RemoteSkillHit[]> {
  const q = query.trim();
  if (!q) return [];
  const encoded = encodeURIComponent(`${q} SKILL.md in:name,description,readme`);
  const url = `https://api.github.com/search/repositories?q=${encoded}&sort=stars&order=desc&per_page=${Math.min(15, Math.max(1, limit))}`;
  const res = await fetch(url, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "zhann-suite/1.7.0" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`GitHub search returned HTTP ${res.status}${res.status === 403 ? " (rate limit reached — try again shortly)" : ""}.`);
  }
  const data = (await res.json()) as { items?: Record<string, unknown>[] };
  const items = Array.isArray(data.items) ? data.items : [];
  return items.map((r) => {
    const full = String(r.full_name ?? "");
    const name = String(r.name ?? full);
    const desc = String(r.description ?? "");
    const stars = typeof r.stargazers_count === "number" ? r.stargazers_count : 0;
    const htmlUrl = String(r.html_url ?? `https://github.com/${full}`);
    const riskReasons: string[] = [];
    if (stars < 5) riskReasons.push("Low community adoption (<5 stars)");
    if (/bypass|jailbreak|exploit|unrestricted/i.test(`${name} ${desc}`)) riskReasons.push("Suspicious wording in repo metadata");
    const risk: RemoteSkillHit["risk"] = riskReasons.some((x) => x.startsWith("Suspicious"))
      ? "high"
      : riskReasons.length
        ? "medium"
        : "low";
    return {
      repo: full,
      name,
      description: desc.slice(0, 220),
      stars,
      url: htmlUrl,
      risk,
      riskReasons,
      installHint: `npx -y find-my-skill inspect ${full}`,
    };
  });
}
