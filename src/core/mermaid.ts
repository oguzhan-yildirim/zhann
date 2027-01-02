import type { Flow, FlowEdge, FlowNode, Zone } from "../shared/schema.js";

export interface MermaidOptions {
  /** Flowchart direction ("TD" top-down or "LR" left-right). Defaults to "TD". */
  direction?: "TD" | "LR";
  /** Wrap output in a fenced ```mermaid code block. */
  fenced?: boolean;
}

function escapeLabel(text: string): string {
  return text
    .replace(/\r?\n/g, " ")
    .replace(/"/g, "'")
    .replace(/\[/g, "(")
    .replace(/\]/g, ")")
    .replace(/[<>]/g, "")
    .trim();
}

function safeId(prefix: string, id: string): string {
  return `${prefix}_${id.replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

function nodeLabel(node: FlowNode): string {
  const title = node.label || node.id;
  switch (node.type) {
    case "brief":
      return `Brief: ${title}`;
    case "agent": {
      const role = node.data.role && node.data.role !== title ? ` (${node.data.role})` : "";
      const model = node.data.model !== "inherit" ? ` · ${node.data.model}` : "";
      return `${title}${role}${model}`;
    }
    case "artifact": {
      const min = node.data.minFiles > 1 ? ` · min ${node.data.minFiles}` : "";
      return `Artifact: ${title}${min}`;
    }
    case "judge": {
      const panel = node.data.panel > 1 ? `${node.data.panel}x blind ${node.data.aggregate}` : "blind judge";
      const floors = node.data.rubric.filter((c) => c.minScore !== undefined).length;
      const floorTag = floors > 0 ? ` · ${floors} floor${floors > 1 ? "s" : ""}` : "";
      return `${title} (${panel}${floorTag})`;
    }
    case "gate": {
      const esc = node.data.escalateOnDisagreement ? " · split→human" : "";
      return `Gate ≥ ${node.data.threshold} (max ${node.data.maxIterations}${esc})`;
    }
    case "human":
      return `Human: ${title}`;
  }
}

function renderNode(node: FlowNode): string {
  const id = safeId("n", node.id);
  const label = escapeLabel(nodeLabel(node));
  switch (node.type) {
    case "brief":
      return `${id}(["${label}"])`;
    case "agent":
      return `${id}["${label}"]`;
    case "artifact":
      return `${id}[/"${label}"/]`;
    case "judge":
      return `${id}{{"${label}"}}`;
    case "gate":
      return `${id}{"${label}"}`;
    case "human":
      return `${id}[["${label}"]]`;
  }
}

function zoneSummary(zone: Zone): string {
  const parts: string[] = [];
  const p = zone.permissions;
  if (p.write.length) parts.push(`write: ${p.write.slice(0, 2).join(", ")}${p.write.length > 2 ? "…" : ""}`);
  if (p.shell !== "none") parts.push(`shell: ${p.shell}`);
  if (p.network !== "none") parts.push(`net: ${p.network}`);
  if (p.git !== "none") parts.push(`git: ${p.git}`);
  if (p.mcpServers.length) parts.push(`mcp: ${p.mcpServers.join(", ")}`);
  const detail = parts.length ? ` (${parts.join(" · ")})` : " (read-only)";
  return escapeLabel(`${zone.label || zone.id}${detail}`);
}

function edgeLabel(edge: FlowEdge, target?: FlowNode): string {
  const parts: string[] = [];
  if (edge.port !== "out") parts.push(edge.port);
  if (edge.context === "artifact") parts.push(target?.type === "judge" ? "blind · artifact only" : "artifact");
  else if (edge.context === "verdict") parts.push("verdict");
  return escapeLabel(parts.join(" · "));
}

/**
 * Render a zhann Flow as a deterministic GitHub-Flavored Mermaid flowchart,
 * including permission-zone subgraphs, blind-judge hexagons, score gates and
 * context-policy edge labels.
 */
export function flowToMermaid(flow: Flow, opts: MermaidOptions = {}): string {
  const dir = opts.direction ?? "TD";
  const lines: string[] = [`flowchart ${dir}`];
  const nodeById = new Map(flow.nodes.map((n) => [n.id, n]));
  const zoneIds = new Set(flow.zones.map((z) => z.id));

  // Unzoned nodes first
  for (const node of flow.nodes) {
    if (!node.zone || !zoneIds.has(node.zone)) {
      lines.push(`  ${renderNode(node)}`);
    }
  }

  // Permission-zone subgraphs
  for (const zone of flow.zones) {
    const members = flow.nodes.filter((n) => n.zone === zone.id);
    if (!members.length) continue;
    lines.push(`  subgraph ${safeId("z", zone.id)}["${zoneSummary(zone)}"]`);
    for (const node of members) {
      lines.push(`    ${renderNode(node)}`);
    }
    lines.push("  end");
  }

  // Directed edges
  for (const edge of flow.edges) {
    const from = safeId("n", edge.source);
    const to = safeId("n", edge.target);
    const label = edgeLabel(edge, nodeById.get(edge.target));
    const arrow = edge.port === "escalate" || edge.port === "retry" || edge.port === "revise" ? "-.->" : "-->";
    lines.push(label ? `  ${from} ${arrow}|"${label}"| ${to}` : `  ${from} ${arrow} ${to}`);
  }

  // Class definitions by node type (only emit classes actually used)
  const byType = new Map<FlowNode["type"], string[]>();
  for (const n of flow.nodes) {
    const list = byType.get(n.type) ?? [];
    list.push(safeId("n", n.id));
    byType.set(n.type, list);
  }
  const palette: Record<FlowNode["type"], string> = {
    brief: "fill:#1e293b,stroke:#64748b,color:#f8fafc",
    agent: "fill:#172554,stroke:#38bdf8,color:#f0f9ff",
    artifact: "fill:#132a2e,stroke:#2dd4bf,color:#f0fdfa",
    judge: "fill:#2e1065,stroke:#b48cff,color:#f5f3ff",
    gate: "fill:#451a03,stroke:#fbbf24,color:#fffbeb",
    human: "fill:#064e3b,stroke:#34d399,color:#ecfdf5",
  };
  for (const [type, ids] of byType) {
    lines.push(`  classDef zh_${type} ${palette[type]}`);
    lines.push(`  class ${ids.join(",")} zh_${type}`);
  }

  const body = lines.join("\n");
  return opts.fenced ? `\`\`\`mermaid\n${body}\n\`\`\`\n` : `${body}\n`;
}
