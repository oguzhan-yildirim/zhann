import {
  DEFAULT_ZONE_PERMISSIONS,
  outputPorts,
  type Flow,
  type FlowEdge,
  type FlowNode,
  type NodeOf,
  type Permissions,
  type Zone,
} from "../shared/schema.js";

export type Severity = "error" | "warning" | "info";

export interface Issue {
  code: string;
  severity: Severity;
  message: string;
  hint?: string;
  nodeId?: string;
  edgeId?: string;
  zoneId?: string;
}

export interface ValidationReport {
  ok: boolean;
  errors: number;
  warnings: number;
  infos: number;
  issues: Issue[];
  entry: string[];
  stats: {
    nodes: number;
    edges: number;
    zones: number;
    agents: number;
    judges: number;
    gates: number;
    blindJudges: number;
    loops: number;
  };
}

export function zoneOf(flow: Flow, node: FlowNode): Zone | undefined {
  return node.zone ? flow.zones.find((z) => z.id === node.zone) : undefined;
}

export function effectivePermissions(flow: Flow, node: FlowNode): Permissions {
  const zone = zoneOf(flow, node);
  return zone ? zone.permissions : DEFAULT_ZONE_PERMISSIONS;
}

export function isPrivileged(p: Permissions): boolean {
  return p.write.length > 0 || p.shell !== "none" || p.network !== "none" || p.git !== "none";
}

export function outgoing(flow: Flow, nodeId: string): FlowEdge[] {
  return flow.edges.filter((e) => e.source === nodeId);
}

export function incoming(flow: Flow, nodeId: string): FlowEdge[] {
  return flow.edges.filter((e) => e.target === nodeId);
}

export function nodeById(flow: Flow, id: string): FlowNode | undefined {
  return flow.nodes.find((n) => n.id === id);
}

/** Nodes with no incoming edges. Briefs first. */
export function entryNodes(flow: Flow): string[] {
  const targets = new Set(flow.edges.map((e) => e.target));
  const entries = flow.nodes.filter((n) => !targets.has(n.id));
  entries.sort((a, b) => Number(b.type === "brief") - Number(a.type === "brief"));
  return entries.map((n) => n.id);
}

/** Strongly connected components (Tarjan). Returns only components that form a cycle. */
export function findCycles(flow: Flow): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let i = 0;
  const adj = new Map<string, string[]>();
  for (const n of flow.nodes) adj.set(n.id, []);
  for (const e of flow.edges) adj.get(e.source)?.push(e.target);

  const strong = (v: string) => {
    index.set(v, i);
    low.set(v, i);
    i++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!index.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      const selfLoop = (adj.get(v) ?? []).includes(v);
      if (comp.length > 1 || selfLoop) out.push(comp);
    }
  };
  for (const n of flow.nodes) if (!index.has(n.id)) strong(n.id);
  return out;
}

/**
 * Recognise evidence globs that could snapshot secrets or build output.
 * `zhann_submit_work` copies matched files into the run directory and
 * `zhann replay` can embed them, so over-broad globs are dangerous.
 */
export function riskyGlobReason(glob: string): string | null {
  const clean = glob.replace(/\\/g, "/").replace(/^\.\//, "");
  if (clean === "*" || clean === "**" || clean === "**/*") {
    return "captures the entire repository";
  }
  if (
    clean === ".env" ||
    clean === ".env*" ||
    clean.endsWith("/.env") ||
    clean.endsWith("/.env*") ||
    /^\.env[./]/.test(clean)
  ) {
    return "may capture environment files that hold secrets";
  }
  if (
    clean === "node_modules" ||
    clean.startsWith("node_modules/") ||
    clean.includes("/node_modules/")
  ) {
    return "captures installed dependencies or build output";
  }
  if (/\.(pem|key|p12|pfx)$/i.test(clean)) {
    return "may capture private key material";
  }
  return null;
}

export function validateFlow(flow: Flow): ValidationReport {
  const issues: Issue[] = [];
  const push = (issue: Issue) => issues.push(issue);

  // ---- identity ---------------------------------------------------------
  const seen = new Map<string, string>();
  for (const n of flow.nodes) {
    if (seen.has(n.id)) push({ code: "duplicate-id", severity: "error", nodeId: n.id, message: `Two nodes share the id "${n.id}".` });
    seen.set(n.id, "node");
  }
  const edgeIds = new Set<string>();
  for (const e of flow.edges) {
    if (edgeIds.has(e.id)) push({ code: "duplicate-id", severity: "error", edgeId: e.id, message: `Two edges share the id "${e.id}".` });
    edgeIds.add(e.id);
  }
  const zoneIds = new Set<string>();
  for (const z of flow.zones) {
    if (zoneIds.has(z.id)) push({ code: "duplicate-id", severity: "error", zoneId: z.id, message: `Two zones share the id "${z.id}".` });
    zoneIds.add(z.id);
  }

  const byId = new Map(flow.nodes.map((n) => [n.id, n] as const));

  // ---- edges ------------------------------------------------------------
  for (const e of flow.edges) {
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s || !t) {
      push({ code: "dangling-edge", severity: "error", edgeId: e.id, message: `Edge "${e.id}" points at a node that does not exist.` });
      continue;
    }
    if (!outputPorts(s.type).includes(e.port)) {
      push({
        code: "bad-port",
        severity: "error",
        edgeId: e.id,
        nodeId: s.id,
        message: `${label(s)} has no "${e.port}" output. Valid: ${outputPorts(s.type).join(", ")}.`,
      });
    }
    if (t.type === "judge" && !(s.type === "artifact" && e.context === "artifact")) {
      push({
        code: "blind-leak",
        severity: "error",
        edgeId: e.id,
        nodeId: t.id,
        message: `${label(t)} can see more than the evidence. Judges may only receive artifact-only wires from evidence nodes.`,
        hint: "Route the work through an Evidence node and set the wire to \"artifact only\". A judge that sees the conversation is no longer blind.",
      });
    }
    if (t.type === "artifact" && s.type !== "agent") {
      push({ code: "evidence-source", severity: "error", edgeId: e.id, nodeId: t.id, message: `${label(t)} must be produced by an agent.` });
    }
    if (t.type === "gate" && s.type !== "judge") {
      push({ code: "gate-input", severity: "error", edgeId: e.id, nodeId: t.id, message: `${label(t)} can only be fed by a judge.` });
    }
    if ((e.port === "retry" || e.port === "revise") && e.context === "full") {
      push({
        code: "feedback-context",
        severity: "warning",
        edgeId: e.id,
        message: `The ${e.port} wire from ${label(s)} carries full context. Feedback wires should carry the verdict only.`,
        hint: "Set the wire to \"verdict only\" so the worker gets scores and fixes, not the judges' whole transcript.",
      });
    }
  }

  // ---- nodes ------------------------------------------------------------
  for (const n of flow.nodes) {
    if (n.zone && !zoneIds.has(n.zone)) {
      push({ code: "unknown-zone", severity: "error", nodeId: n.id, message: `${label(n)} sits in zone "${n.zone}", which does not exist.` });
    }
    const perms = effectivePermissions(flow, n);
    const outs = outgoing(flow, n.id);
    const ins = incoming(flow, n.id);

    if (n.type === "judge") {
      const j = n as NodeOf<"judge">;
      if (isPrivileged(perms)) {
        push({
          code: "judge-privileged",
          severity: "error",
          nodeId: n.id,
          message: `${label(n)} lives in a zone that can write, run commands or reach the network. Judges must be read-only.`,
          hint: "Move the judge out of the zone or into a read-only zone.",
        });
      }
      const ids = new Set<string>();
      for (const c of j.data.rubric) {
        if (ids.has(c.id)) push({ code: "duplicate-criterion", severity: "error", nodeId: n.id, message: `Rubric criterion "${c.id}" appears twice in ${label(n)}.` });
        ids.add(c.id);
      }
      if (j.data.rubric.every((c) => c.weight === 0)) {
        push({ code: "zero-weights", severity: "error", nodeId: n.id, message: `Every rubric weight in ${label(n)} is zero.` });
      }
      if (!j.data.anchor) {
        push({
          code: "no-anchor",
          severity: "warning",
          nodeId: n.id,
          message: `${label(n)} has no calibration anchor.`,
          hint: "Give the judge one reference piece with a known score (e.g. \"MAP_05 = 8.8\"). Without it, scores drift between runs.",
        });
      }
      if (j.data.panel === 1) {
        push({
          code: "single-judge",
          severity: "info",
          nodeId: n.id,
          message: `${label(n)} uses a single judge.`,
          hint: "One judge can score the same work 7.8 one time and 8.9 the next. A panel of 3 with a median is far steadier.",
        });
      }
      if (ins.length === 0) push({ code: "judge-no-evidence", severity: "error", nodeId: n.id, message: `${label(n)} has nothing to judge.` });
      if (!outs.some((e) => byId.get(e.target)?.type === "gate")) {
        push({ code: "judge-no-gate", severity: "warning", nodeId: n.id, message: `${label(n)} does not feed a gate, so its score cannot stop or loop the run.` });
      }
    }

    if (n.type === "gate") {
      const g = n as NodeOf<"gate">;
      if (!outs.some((e) => e.port === "retry")) {
        push({ code: "gate-no-retry", severity: "warning", nodeId: n.id, message: `${label(n)} has no retry wire. A failed score will end the run.` });
      }
      if (!outs.some((e) => e.port === "escalate")) {
        push({
          code: "gate-no-escalate",
          severity: "warning",
          nodeId: n.id,
          message: `${label(n)} has no escalate wire. A plateau or the iteration limit will stop the run silently.`,
          hint: "Wire escalate into a Human node so you decide when the loop stops improving.",
        });
      }
      const judge = ins.map((e) => byId.get(e.source)).find((x) => x?.type === "judge") as NodeOf<"judge"> | undefined;
      if (judge?.data.anchor && g.data.threshold > judge.data.anchor.score) {
        push({
          code: "threshold-above-anchor",
          severity: "warning",
          nodeId: n.id,
          message: `${label(n)} asks for ${g.data.threshold}, above the anchor's ${judge.data.anchor.score}.`,
          hint: "The gate wants better work than your reference. That can be right, but expect a long loop.",
        });
      }
    }

    if (n.type === "agent") {
      const a = n as NodeOf<"agent">;
      if (a.data.capabilities.includes("write") && perms.write.length === 0) {
        push({
          code: "write-without-zone",
          severity: "warning",
          nodeId: n.id,
          message: `${label(n)} wants to write files but its zone allows no write paths.`,
          hint: "Put the agent inside a permission bubble that lists the folders it may change.",
        });
      }
      if (a.data.capabilities.includes("shell") && perms.shell === "none") {
        push({ code: "shell-without-zone", severity: "warning", nodeId: n.id, message: `${label(n)} wants a shell but its zone allows none.` });
      }
      if (a.data.capabilities.includes("web") && perms.network === "none") {
        push({ code: "web-without-zone", severity: "warning", nodeId: n.id, message: `${label(n)} wants the web but its zone blocks the network.` });
      }
      for (const s of a.data.mcpServers) {
        if (!perms.mcpServers.includes(s) && !perms.mcpServers.includes("*")) {
          push({ code: "mcp-not-allowed", severity: "warning", nodeId: n.id, message: `${label(n)} uses the "${s}" MCP server, which its zone does not allow.` });
        }
      }
      if (!outs.length) push({ code: "agent-dead-end", severity: "info", nodeId: n.id, message: `${label(n)} has no outgoing wire; the run ends after it.` });
    }

    if (n.type === "artifact") {
      const a = n as NodeOf<"artifact">;
      for (const g of a.data.paths) {
        const reason = riskyGlobReason(g);
        if (reason) {
          push({
            code: "sensitive-evidence-glob",
            severity: "warning",
            nodeId: n.id,
            message: `Evidence glob "${g}" on ${label(n)} ${reason}.`,
            hint: "zhann_submit_work snapshots matched files into .zhann/runs/<id>/v<n>/ and zhann replay can embed them. Narrow the glob to the actual artifacts.",
          });
        }
      }
      if (!outs.length) {
        push({ code: "evidence-unjudged", severity: "info", nodeId: n.id, message: `Nobody reviews ${label(n)}.` });
      }
    }
  }

  // ---- zones ------------------------------------------------------------
  for (const z of flow.zones) {
    const p = z.permissions;
    if (p.git === "push" && p.shell === "any" && p.network === "any") {
      push({
        code: "zone-wide-open",
        severity: "warning",
        zoneId: z.id,
        message: `Zone "${z.label}" can push to git, run any command and reach any host.`,
        hint: "Narrow at least one of them. This is the bubble an injected prompt would love to land in.",
      });
    }
    if (!flow.nodes.some((n) => n.zone === z.id)) {
      push({ code: "empty-zone", severity: "info", zoneId: z.id, message: `Zone "${z.label}" has no agents in it.` });
    }
  }

  // ---- graph shape ------------------------------------------------------
  const entry = entryNodes(flow);
  if (flow.nodes.length && entry.length === 0) {
    push({ code: "no-entry", severity: "error", message: "Every node has an incoming wire, so the flow has no starting point." });
  }
  const reach = new Set<string>();
  const queue = [...entry];
  while (queue.length) {
    const id = queue.shift()!;
    if (reach.has(id)) continue;
    reach.add(id);
    for (const e of outgoing(flow, id)) queue.push(e.target);
  }
  for (const n of flow.nodes) {
    if (!reach.has(n.id)) push({ code: "unreachable", severity: "warning", nodeId: n.id, message: `${label(n)} can never be reached.` });
  }

  const cycles = findCycles(flow);
  for (const comp of cycles) {
    const hasGate = comp.some((id) => byId.get(id)?.type === "gate" || byId.get(id)?.type === "human");
    if (!hasGate) {
      push({
        code: "unguarded-loop",
        severity: "error",
        nodeId: comp[0],
        message: `Loop through ${comp.map((id) => label(byId.get(id))).join(" → ")} has no gate. It could run forever.`,
        hint: "Every loop needs a Gate (with an iteration limit) or a Human node in it.",
      });
    }
  }

  const entries = flow.nodes.filter((n) => n.type === "brief");
  if (!entries.length && flow.nodes.length) {
    push({ code: "no-brief", severity: "info", message: "No Brief node. Agents will start without a stated goal or references." });
  }

  const count = (s: Severity) => issues.filter((i) => i.severity === s).length;
  const judges = flow.nodes.filter((n) => n.type === "judge");
  const blindJudges = judges.filter(
    (j) => !issues.some((i) => i.code === "blind-leak" && i.nodeId === j.id) && !issues.some((i) => i.code === "judge-privileged" && i.nodeId === j.id)
  ).length;

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    ok: count("error") === 0,
    errors: count("error"),
    warnings: count("warning"),
    infos: count("info"),
    issues,
    entry,
    stats: {
      nodes: flow.nodes.length,
      edges: flow.edges.length,
      zones: flow.zones.length,
      agents: flow.nodes.filter((n) => n.type === "agent").length,
      judges: judges.length,
      gates: flow.nodes.filter((n) => n.type === "gate").length,
      blindJudges,
      loops: cycles.length,
    },
  };
}

function label(n: FlowNode | undefined): string {
  if (!n) return "(missing)";
  return n.label ? `"${n.label}"` : `${n.type} "${n.id}"`;
}
