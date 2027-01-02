import type { Flow, FlowNode, NodeOf, Permissions } from "../shared/schema.js";
import { effectivePermissions, zoneOf } from "./validate.js";
import { briefOf } from "./prompts.js";

export const TARGETS = ["claude", "codex", "cursor", "antigravity", "gemini", "cline", "copilot", "aider"] as const;
export type Target = (typeof TARGETS)[number];

// Neither Cline's exported snippet nor Aider's conventions indicate MCP registration.
export const DISCOVERABLE_TARGETS = TARGETS.filter((target) => target !== "cline" && target !== "aider");

export type WriteMode = "replace" | "merge-json" | "merge-markers";

export interface CompiledFile {
  path: string; // posix, relative to project dir
  content: string;
  mode: WriteMode;
  /** Marker id for merge-markers mode. */
  marker?: string;
  description: string;
}

export interface CompileResult {
  target: Target;
  targetName: string;
  files: CompiledFile[];
  notes: string[];
}

export interface CompileOptions {
  /** How hosts should launch the zhann MCP server. */
  server?: { command: string; args: string[] };
}

export const DEFAULT_SERVER = { command: "npx", args: ["-y", "zhann", "--stdio"] };

export interface Capability {
  target: Target;
  name: string;
  subagents: "native" | "runner";
  agentTools: "native" | "prompt";
  permissions: "native" | "sandbox" | "prompt";
  canvas: "inline" | "studio";
  summary: string;
}

export const CAPABILITIES: Record<Target, Capability> = {
  claude: {
    target: "claude",
    name: "Claude Code",
    subagents: "native",
    agentTools: "native",
    permissions: "native",
    canvas: "studio",
    summary: "Agents and judges become .claude/agents sub-agents with their own tool lists; zones become allow/deny rules.",
  },
  antigravity: {
    target: "antigravity",
    name: "Antigravity",
    subagents: "native",
    agentTools: "native",
    permissions: "prompt",
    canvas: "inline",
    summary: "Ships as a workspace plugin: the zhann MCP server plus one skill per flow. Judges are defined as read-only sub-agents. The canvas opens in the side pane.",
  },
  codex: {
    target: "codex",
    name: "Codex",
    subagents: "runner",
    agentTools: "prompt",
    permissions: "sandbox",
    canvas: "studio",
    summary: "The playbook goes into AGENTS.md. Zones map onto Codex's sandbox mode. Blind judges run in a separate process through ZHANN_JUDGE_CMD.",
  },
  cursor: {
    target: "cursor",
    name: "Cursor",
    subagents: "runner",
    agentTools: "prompt",
    permissions: "prompt",
    canvas: "studio",
    summary: "The playbook becomes a Cursor rule; the conductor is registered in .cursor/mcp.json. Blind judges run through ZHANN_JUDGE_CMD.",
  },
  cline: {
    target: "cline",
    name: "Cline / Roo Code",
    subagents: "runner",
    agentTools: "prompt",
    permissions: "prompt",
    canvas: "studio",
    summary: "Cline loads the playbook from .clinerules/. Register the MCP snippet manually and set ZHANN_JUDGE_CMD for blind judges.",
  },
  aider: {
    target: "aider",
    name: "Aider",
    subagents: "runner",
    agentTools: "prompt",
    permissions: "prompt",
    canvas: "studio",
    summary: "Load the flow playbook from CONVENTIONS.md. Blind judges run in separate processes through ZHANN_JUDGE_CMD.",
  },
  copilot: {
    target: "copilot",
    name: "GitHub Copilot",
    subagents: "runner",
    agentTools: "prompt",
    permissions: "prompt",
    canvas: "studio",
    summary: "The playbook goes into .github/instructions/ and the conductor is registered in .vscode/mcp.json. Set ZHANN_JUDGE_CMD for blind judges.",
  },
  gemini: {
    target: "gemini",
    name: "Gemini CLI",
    subagents: "runner",
    agentTools: "prompt",
    permissions: "prompt",
    canvas: "studio",
    summary: "The playbook goes into GEMINI.md plus a /zhann custom command; the conductor is registered in .gemini/settings.json.",
  },
};

// ---------------------------------------------------------------- shared text

export function agentName(flow: Flow, node: FlowNode): string {
  return `${flow.id}-${node.id}`.slice(0, 64);
}

function agents(flow: Flow): NodeOf<"agent">[] {
  return flow.nodes.filter((n): n is NodeOf<"agent"> => n.type === "agent");
}

function judges(flow: Flow): NodeOf<"judge">[] {
  return flow.nodes.filter((n): n is NodeOf<"judge"> => n.type === "judge");
}

function gateFor(flow: Flow, judgeId: string): NodeOf<"gate"> | undefined {
  const e = flow.edges.find((x) => x.source === judgeId && flow.nodes.find((n) => n.id === x.target)?.type === "gate");
  return e ? (flow.nodes.find((n) => n.id === e.target) as NodeOf<"gate">) : undefined;
}

export function describePermissions(p: Permissions): string[] {
  const out: string[] = [];
  out.push(p.write.length ? `May write: ${p.write.map((w) => `\`${w}\``).join(", ")}` : "May not write files.");
  if (p.shell === "none") out.push("No shell commands.");
  else if (p.shell === "allowlist") out.push(`Shell, only: ${p.shellAllow.map((s) => `\`${s}\``).join(", ") || "(none listed)"}`);
  else out.push("Any shell command.");
  if (p.network === "none") out.push("No network access.");
  else if (p.network === "allowlist") out.push(`Network, only: ${p.networkAllow.join(", ") || "(none listed)"}`);
  else out.push("Open network access.");
  out.push(p.git === "none" ? "No git writes." : p.git === "commit" ? "May commit, may not push." : "May commit and push.");
  if (p.mcpServers.length) out.push(`MCP servers: ${p.mcpServers.join(", ")}`);
  return out;
}

export function agentSystemPrompt(flow: Flow, node: NodeOf<"agent">): string {
  const zone = zoneOf(flow, node);
  const perms = effectivePermissions(flow, node);
  const lines = [
    `You are the ${node.data.role} in the zhann flow "${flow.name}".`,
    "",
    node.data.instructions.trim() || "Do the work described in the brief.",
    ...(node.data.skills.length
      ? [
          "",
          "## Attached skills",
          "Read and follow these installed `SKILL.md` skills before starting:",
          ...node.data.skills.map((s) => `- \`${s}\``),
        ]
      : []),
    "",
    `## Your permission bubble${zone ? `: ${zone.label}` : ""}`,
    ...describePermissions(perms).map((l) => `- ${l}`),
    "- Never edit anything under `.zhann/`.",
    "",
    "## How you are reviewed",
    "Your output is judged by reviewers who never see this conversation. They only see the evidence files. If something matters, it has to be visible in the evidence.",
    "When you receive a fix list, work through it in order. If you are told about a regression, start again from the version named, not from your latest attempt.",
  ];
  return lines.join("\n");
}

export function judgeSystemPrompt(flow: Flow, node: NodeOf<"judge">): string {
  return [
    `You are ${node.data.persona}.`,
    "",
    `You are a blind judge in the zhann flow "${flow.name}". You did not make this work and you know nothing about how it was made.`,
    "You will be given one prompt with the target, the evidence files, the rubric and the output format. Open every evidence file before scoring.",
    "Never inflate a score. Never describe something you did not see. Reply with the JSON the prompt asks for and nothing else.",
  ].join("\n");
}

export function playbook(flow: Flow, target: Target): string {
  const brief = briefOf(flow);
  const cap = CAPABILITIES[target];
  const L: string[] = [];
  L.push(`# zhann flow: ${flow.name}`);
  L.push("");
  if (flow.description) L.push(flow.description, "");
  L.push(
    "This flow is run by the **zhann MCP conductor**. The conductor holds the state, the evidence hashes, the scores and the gates. You do the step it hands you. You never decide on your own that a step passed."
  );
  L.push("");
  if (brief?.data.goal) {
    L.push("## Goal", brief.data.goal, "");
  }
  L.push("## Loop");
  L.push(`1. Call \`zhann_start_run\` with \`flowId: "${flow.id}"\`. To resume, call \`zhann_next_step\` with the run id.`);
  L.push("2. Act on the packet you get back:");
  if (cap.subagents === "native") {
    L.push(
      target === "claude"
        ? "   - **work**: hand it to the sub-agent named in the packet's node (`" + flow.id + "-<nodeId>`). When the evidence exists, call `zhann_submit_work`."
        : "   - **work**: delegate to a sub-agent defined for that node (see Agents below). When the evidence exists, call `zhann_submit_work`."
    );
    L.push(
      "   - **judge**: start `panel` fresh sub-agents, each given exactly the packet's `prompt` and nothing else. Call `zhann_submit_verdict` once per judge with the packet's `versionHash`."
    );
  } else {
    L.push("   - **work**: adopt the role in the packet, stay inside its permission bubble, produce the evidence, call `zhann_submit_work`.");
    L.push(
      "   - **judge**: call `zhann_run_judges`. It runs each judge in a separate process (ZHANN_JUDGE_CMD), so they never see this conversation. Do not judge the work yourself."
    );
  }
  L.push("   - **human**: stop and tell the user. Only a person can decide, in zhann Studio or with `zhann approve` / `zhann revise`.");
  L.push("   - **done**: report the outcome and the best version.");
  L.push("3. Every submit returns the next packet. Continue until it is `done` or `human`.");
  L.push("");
  L.push("## Rules");
  L.push("- Never edit `.zhann/`. Never paraphrase or extend the judge prompt. Never tell a judge about earlier attempts or scores.");
  L.push("- A rejected submit means the evidence is missing, unchanged or stale. Fix that; do not argue with the gate.");
  L.push("");

  const ag = agents(flow);
  if (ag.length) {
    L.push("## Agents");
    for (const a of ag) {
      const zone = zoneOf(flow, a);
      L.push(`### ${a.label || a.id} · ${a.data.role}`);
      L.push(`Node \`${a.id}\`${zone ? `, bubble **${zone.label}**` : ""}${cap.subagents === "native" ? `, sub-agent \`${agentName(flow, a)}\`` : ""}.`);
      for (const p of describePermissions(effectivePermissions(flow, a))) L.push(`- ${p}`);
      if (a.data.instructions.trim()) L.push("", a.data.instructions.trim());
      L.push("");
    }
  }
  const js = judges(flow);
  if (js.length) {
    L.push("## Judges");
    for (const j of js) {
      const g = gateFor(flow, j.id);
      L.push(`### ${j.label || j.id}`);
      L.push(
        `Node \`${j.id}\`: ${j.data.panel} blind judge${j.data.panel > 1 ? "s" : ""}, ${j.data.aggregate} score${g ? `, pass at **${g.data.threshold}/10**, at most ${g.data.maxIterations} iterations` : ""}. Read-only.`
      );
      L.push("");
      L.push("| Criterion | Weight |");
      L.push("| --- | --- |");
      for (const c of j.data.rubric) L.push(`| ${c.label} | ${c.weight} |`);
      L.push("");
    }
  }
  return L.join("\n");
}

function mcpEntry(opts: CompileOptions) {
  const s = opts.server ?? DEFAULT_SERVER;
  return { command: s.command, args: s.args };
}

function claudeTools(node: NodeOf<"agent">): string | null {
  if (node.data.mcpServers.length) return null; // inherit everything so MCP tools stay reachable
  const t = new Set<string>();
  const caps = node.data.capabilities;
  if (caps.includes("read")) ["Read", "Glob", "Grep"].forEach((x) => t.add(x));
  if (caps.includes("write")) ["Edit", "Write"].forEach((x) => t.add(x));
  if (caps.includes("shell")) t.add("Bash");
  if (caps.includes("web")) ["WebFetch", "WebSearch"].forEach((x) => t.add(x));
  return [...t].join(", ");
}

function claudeModel(m: string): string {
  return m === "fast" ? "haiku" : m === "strong" ? "opus" : "inherit";
}

function yamlString(s: string): string {
  return JSON.stringify(s);
}

// ---------------------------------------------------------------- targets

function compileClaude(flow: Flow, opts: CompileOptions): CompileResult {
  const files: CompiledFile[] = [];
  for (const a of agents(flow)) {
    const tools = claudeTools(a);
    const fm = [
      "---",
      `name: ${agentName(flow, a)}`,
      `description: ${yamlString(`zhann · ${flow.name}: ${a.data.role}. Use when the zhann conductor hands out a work step for node "${a.id}".`)}`,
      ...(tools ? [`tools: ${tools}`] : []),
      `model: ${claudeModel(a.data.model)}`,
      "---",
    ];
    files.push({
      path: `.claude/agents/${agentName(flow, a)}.md`,
      content: `${fm.join("\n")}\n\n${agentSystemPrompt(flow, a)}\n`,
      mode: "replace",
      description: `Sub-agent for ${a.label || a.id}`,
    });
  }
  for (const j of judges(flow)) {
    const fm = [
      "---",
      `name: ${agentName(flow, j)}`,
      `description: ${yamlString(`zhann · ${flow.name}: blind judge. Use only for zhann judge packets for node "${j.id}". Give it the packet prompt and nothing else.`)}`,
      "tools: Read, Glob, Grep",
      "model: inherit",
      "---",
    ];
    files.push({
      path: `.claude/agents/${agentName(flow, j)}.md`,
      content: `${fm.join("\n")}\n\n${judgeSystemPrompt(flow, j)}\n`,
      mode: "replace",
      description: `Read-only blind judge for ${j.label || j.id}`,
    });
  }
  files.push({
    path: `.claude/commands/zhann-${flow.id}.md`,
    content: `---\ndescription: ${yamlString(`Run the zhann flow "${flow.name}"`)}\nargument-hint: [run input or run id]\n---\n\n${playbook(flow, "claude")}\nRun input from the user: $ARGUMENTS\n`,
    mode: "replace",
    description: `/zhann-${flow.id} slash command`,
  });

  // Project-wide permission rules derived from every bubble.
  const allow = new Set<string>(["mcp__zhann"]);
  const deny = new Set<string>(["Read(./.env)", "Read(./.env.*)", "Edit(./.zhann/**)", "Write(./.zhann/**)"]);
  let anyPush = false;
  for (const z of flow.zones) {
    const p = z.permissions;
    for (const w of p.write) {
      allow.add(`Edit(./${w})`);
      allow.add(`Write(./${w})`);
    }
    if (p.shell === "allowlist") for (const s of p.shellAllow) allow.add(`Bash(${s}:*)`);
    if (p.network === "allowlist") for (const h of p.networkAllow) allow.add(`WebFetch(domain:${h})`);
    for (const m of p.mcpServers) if (m !== "*") allow.add(`mcp__${m}`);
    if (p.git === "push") anyPush = true;
  }
  if (!anyPush) deny.add("Bash(git push:*)");
  files.push({
    path: ".claude/settings.json",
    content: `${JSON.stringify({ permissions: { allow: [...allow], deny: [...deny] } }, null, 2)}\n`,
    mode: "merge-json",
    description: "Allow/deny rules merged into your project settings",
  });
  files.push({
    path: ".mcp.json",
    content: `${JSON.stringify({ mcpServers: { zhann: mcpEntry(opts) } }, null, 2)}\n`,
    mode: "merge-json",
    description: "Registers the zhann conductor for this project",
  });
  return {
    target: "claude",
    targetName: CAPABILITIES.claude.name,
    files,
    notes: [
      `Start it with /zhann-${flow.id}.`,
      "Claude Code permission rules are project-wide. Per-agent limits come from each sub-agent's tools list; agents that use MCP servers inherit all tools.",
    ],
  };
}

function compileCodex(flow: Flow, opts: CompileOptions): CompileResult {
  const s = opts.server ?? DEFAULT_SERVER;
  const privileged = flow.zones.some((z) => z.permissions.network !== "none" || z.permissions.shell === "any");
  const anyWrite = flow.zones.some((z) => z.permissions.write.length > 0);
  const sandbox = privileged || anyWrite ? "workspace-write" : "read-only";
  const toml = [
    "# Add to ~/.codex/config.toml (or your project's .codex/config.toml).",
    `# Generated by zhann for the flow "${flow.name}".`,
    "",
    "[mcp_servers.zhann]",
    `command = ${JSON.stringify(s.command)}`,
    `args = [${s.args.map((a) => JSON.stringify(a)).join(", ")}]`,
    "# Blind judges run as separate processes so they never see your session.",
    '# Example: env = { ZHANN_JUDGE_CMD = "codex exec --sandbox read-only -" }',
    "",
    `# Strictest sandbox that still lets every bubble in this flow work:`,
    `sandbox_mode = ${JSON.stringify(sandbox)}`,
    'approval_policy = "on-request"',
    "",
  ].join("\n");
  return {
    target: "codex",
    targetName: CAPABILITIES.codex.name,
    files: [
      {
        path: "AGENTS.md",
        content: playbook(flow, "codex"),
        mode: "merge-markers",
        marker: `flow:${flow.id}`,
        description: "Playbook section in AGENTS.md",
      },
      {
        path: `.zhann/out/codex/config.toml`,
        content: toml,
        mode: "replace",
        description: "MCP server and sandbox settings to paste into your Codex config",
      },
      {
        path: `.zhann/out/codex/prompts/zhann-${flow.id}.md`,
        content: `${playbook(flow, "codex")}\nRun input: $ARGUMENTS\n`,
        mode: "replace",
        description: "Custom prompt; copy to ~/.codex/prompts/ for a /zhann command",
      },
    ],
    notes: [
      "Codex reads AGENTS.md automatically.",
      `Paste .zhann/out/codex/config.toml into your Codex config. Recommended sandbox for this flow: ${sandbox}.`,
      "Set ZHANN_JUDGE_CMD so judges run in their own process; otherwise they would share your session's context.",
    ],
  };
}

function compileCline(flow: Flow, opts: CompileOptions): CompileResult {
  const rule = `zhann-${flow.id}.md`;
  return {
    target: "cline",
    targetName: CAPABILITIES.cline.name,
    files: [
      {
        path: `.clinerules/${rule}`,
        content: [
          `Apply this playbook only when asked to run, resume or check the zhann flow "${flow.id}".`,
          "Keep conversation history, worker notes and previous scores out of every judge request.",
          playbook(flow, "cline"),
        ].join("\n\n"),
        mode: "merge-markers",
        marker: `flow:${flow.id}`,
        description: "Cline workspace rule with the flow playbook",
      },
      {
        path: ".zhann/out/cline/mcp.json",
        content: `${JSON.stringify({ mcpServers: { zhann: mcpEntry(opts) } }, null, 2)}\n`,
        mode: "merge-json",
        description: "MCP settings snippet for manual registration",
      },
    ],
    notes: [
      "Copy the zhann entry from .zhann/out/cline/mcp.json into mcpServers in your extension's MCP settings.",
      "Set ZHANN_JUDGE_CMD in the zhann server environment to run each judge in a fresh process.",
      `For Roo Code, copy .clinerules/${rule} to .roo/rules/${rule}.`,
    ],
  };
}

function compileAider(flow: Flow): CompileResult {
  return {
    target: "aider",
    targetName: CAPABILITIES.aider.name,
    files: [
      {
        path: "CONVENTIONS.md",
        content: playbook(flow, "aider"),
        mode: "merge-markers",
        marker: `flow:${flow.id}`,
        description: "Playbook section in CONVENTIONS.md",
      },
    ],
    notes: [
      "Load the playbook with `aider --read CONVENTIONS.md`.",
      "Set ZHANN_JUDGE_CMD in the zhann server environment so each blind judge runs in a fresh process outside the Aider conversation.",
    ],
  };
}

function compileCopilot(flow: Flow, opts: CompileOptions): CompileResult {
  const instructionsPath = `.github/instructions/zhann-${flow.id}.instructions.md`;
  return {
    target: "copilot",
    targetName: CAPABILITIES.copilot.name,
    files: [
      {
        path: instructionsPath,
        content: [
          `---\napplyTo: "**"\ndescription: ${yamlString(`zhann flow "${flow.name}". Use when asked to run, continue or check this flow.`)}\n---`,
          `Apply this playbook only when asked to run, resume or check the zhann flow "${flow.id}".`,
          "Keep conversation history, worker notes and previous scores out of every judge request.",
          playbook(flow, "copilot"),
        ].join("\n\n"),
        mode: "merge-markers",
        marker: `flow:${flow.id}`,
        description: "GitHub Copilot custom instructions with the flow playbook",
      },
      {
        path: ".vscode/mcp.json",
        content: `${JSON.stringify({ servers: { zhann: { type: "stdio", ...mcpEntry(opts) } } }, null, 2)}\n`,
        mode: "merge-json",
        description: "Registers the zhann conductor in VS Code MCP config",
      },
    ],
    notes: [
      "VS Code loads custom instructions from .github/instructions/ and MCP servers from .vscode/mcp.json.",
      "Set ZHANN_JUDGE_CMD in the zhann server environment to run each judge in a fresh process.",
    ],
  };
}

function compileCursor(flow: Flow, opts: CompileOptions): CompileResult {
  return {
    target: "cursor",
    targetName: CAPABILITIES.cursor.name,
    files: [
      {
        path: `.cursor/rules/zhann-${flow.id}.mdc`,
        content: `---\ndescription: ${yamlString(`zhann flow "${flow.name}". Use when asked to run, continue or check this flow.`)}\nalwaysApply: false\n---\n\n${playbook(flow, "cursor")}\n`,
        mode: "replace",
        description: "Agent-requested Cursor rule with the playbook",
      },
      {
        path: ".cursor/mcp.json",
        content: `${JSON.stringify({ mcpServers: { zhann: mcpEntry(opts) } }, null, 2)}\n`,
        mode: "merge-json",
        description: "Registers the zhann conductor for this project",
      },
    ],
    notes: ["Ask Cursor's agent to run the flow by name; the rule loads on demand.", "Set ZHANN_JUDGE_CMD in the MCP server env for genuinely blind judges."],
  };
}

function compileAntigravity(flow: Flow, opts: CompileOptions): CompileResult {
  const L: string[] = [];
  L.push("---");
  L.push(`name: zhann-${flow.id}`);
  L.push(`description: ${yamlString(`Run the zhann flow "${flow.name}": ${flow.description || "agents, blind judges and score gates"}`.slice(0, 900))}`);
  L.push("---");
  L.push("");
  L.push(playbook(flow, "antigravity"));
  L.push("## Sub-agents to define");
  L.push("Define each once per conversation with `define_subagent`, then reuse it.");
  L.push("");
  for (const a of agents(flow)) {
    const p = effectivePermissions(flow, a);
    L.push(`### \`${agentName(flow, a)}\``);
    L.push(`- EnableWriteTools: ${p.write.length > 0 || p.shell !== "none"}`);
    L.push(`- EnableMCPTools: ${a.data.mcpServers.length > 0}`);
    L.push("- SystemPrompt:");
    L.push("");
    L.push("```text", agentSystemPrompt(flow, a), "```", "");
  }
  for (const j of judges(flow)) {
    L.push(`### \`${agentName(flow, j)}\` (blind judge)`);
    L.push("- EnableWriteTools: false");
    L.push("- EnableMCPTools: false");
    L.push("- EnableSubagentTools: false");
    L.push("- SystemPrompt:");
    L.push("");
    L.push("```text", judgeSystemPrompt(flow, j), "```", "");
    L.push(`Invoke it ${j.data.panel} time(s) per judge packet, each a separate invocation, passing only the packet's \`prompt\`.`, "");
  }
  return {
    target: "antigravity",
    targetName: CAPABILITIES.antigravity.name,
    files: [
      {
        path: ".agents/plugins/zhann/plugin.json",
        content: `${JSON.stringify(
          {
            name: "zhann",
            displayName: "zhann",
            description: "Visual agent workflows with blind judges, score gates and permission bubbles.",
            author: { name: "Oğuzhan Yıldırım", url: "https://github.com/oguzhan-yildirim" },
            homepage: "https://github.com/oguzhan-yildirim/zhann",
          },
          null,
          2
        )}\n`,
        mode: "merge-json",
        description: "Workspace plugin manifest",
      },
      {
        path: ".agents/plugins/zhann/mcp_config.json",
        content: `${JSON.stringify({ mcpServers: { zhann: mcpEntry(opts) } }, null, 2)}\n`,
        mode: "merge-json",
        description: "Registers the zhann conductor and canvas",
      },
      {
        path: `.agents/plugins/zhann/skills/zhann-${flow.id}/SKILL.md`,
        content: `${L.join("\n")}\n`,
        mode: "replace",
        description: "Skill with the playbook and sub-agent definitions",
      },
    ],
    notes: ["Antigravity picks up workspace plugins under .agents/plugins automatically.", "Open the canvas from the side pane: + → zhann."],
  };
}

function tomlMultiline(s: string): string {
  return `"""\n${s.replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"')}\n"""`;
}

function compileGemini(flow: Flow, opts: CompileOptions): CompileResult {
  return {
    target: "gemini",
    targetName: CAPABILITIES.gemini.name,
    files: [
      {
        path: "GEMINI.md",
        content: playbook(flow, "gemini"),
        mode: "merge-markers",
        marker: `flow:${flow.id}`,
        description: "Playbook section in GEMINI.md",
      },
      {
        path: `.gemini/commands/zhann/${flow.id}.toml`,
        content: `description = ${JSON.stringify(`Run the zhann flow "${flow.name}"`)}\nprompt = ${tomlMultiline(`${playbook(flow, "gemini")}\nRun input: {{args}}`)}\n`,
        mode: "replace",
        description: `/zhann:${flow.id} custom command`,
      },
      {
        path: ".gemini/settings.json",
        content: `${JSON.stringify({ mcpServers: { zhann: mcpEntry(opts) } }, null, 2)}\n`,
        mode: "merge-json",
        description: "Registers the zhann conductor for this project",
      },
    ],
    notes: [`Start it with /zhann:${flow.id}.`, "Set ZHANN_JUDGE_CMD (for example gemini -p) in the MCP server env for blind judges."],
  };
}

export function compileFlow(flow: Flow, target: Target, opts: CompileOptions = {}): CompileResult {
  switch (target) {
    case "claude":
      return compileClaude(flow, opts);
    case "codex":
      return compileCodex(flow, opts);
    case "cursor":
      return compileCursor(flow, opts);
    case "antigravity":
      return compileAntigravity(flow, opts);
    case "cline":
      return compileCline(flow, opts);
    case "aider":
      return compileAider(flow);
    case "copilot":
      return compileCopilot(flow, opts);
    case "gemini":
      return compileGemini(flow, opts);
  }
}

export function compileAll(flow: Flow, targets: readonly Target[] = TARGETS, opts: CompileOptions = {}): CompileResult[] {
  return targets.map((t) => compileFlow(flow, t, opts));
}
