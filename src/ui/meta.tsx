import {
  Bot,
  FileText,
  Gauge,
  Images,
  ScanEye,
  UserRoundCheck,
  type LucideIcon,
} from "lucide-react";
import { parseFlow, type Flow, type FlowNode, type NodeType } from "../shared/schema.js";

export interface TypeMeta {
  label: string;
  kind: string;
  color: string;
  icon: LucideIcon;
  blurb: string;
}

export const TYPE_META: Record<NodeType, TypeMeta> = {
  brief: { label: "Brief", kind: "BRIEF", color: "var(--c-brief)", icon: FileText, blurb: "The goal and the reference material." },
  agent: { label: "Agent", kind: "AGENT", color: "var(--c-agent)", icon: Bot, blurb: "Does the work inside its permission bubble." },
  artifact: { label: "Evidence", kind: "EVIDENCE", color: "var(--c-artifact)", icon: Images, blurb: "Files the conductor hashes, snapshots and hands to judges." },
  judge: { label: "Blind judge", kind: "BLIND JUDGE", color: "var(--c-judge)", icon: ScanEye, blurb: "Scores the evidence without ever seeing the conversation." },
  gate: { label: "Gate", kind: "GATE", color: "var(--c-gate)", icon: Gauge, blurb: "Pass, retry or escalate, with plateau and regression checks." },
  human: { label: "Human", kind: "HUMAN", color: "var(--c-human)", icon: UserRoundCheck, blurb: "A checkpoint only a person can clear." },
};

export const PALETTE_ORDER: NodeType[] = ["brief", "agent", "artifact", "judge", "gate", "human"];

export const ZONE_COLORS = ["#7c8cff", "#3dd6c4", "#ffb547", "#ff6b8b", "#b48cff", "#6fd36f", "#5cc8ff", "#f08cff"];

export function uniqueId(base: string, taken: Set<string>): string {
  const clean = base.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "node";
  if (!taken.has(clean)) return clean;
  let i = 2;
  while (taken.has(`${clean}-${i}`)) i++;
  return `${clean}-${i}`;
}

export function createNode(type: NodeType, flow: Flow, position: { x: number; y: number }): FlowNode {
  const taken = new Set(flow.nodes.map((n) => n.id));
  const id = uniqueId(type === "artifact" ? "evidence" : type, taken);
  const raw: Record<NodeType, unknown> = {
    brief: { id, type, label: "Brief", position, data: { goal: "", references: [] } },
    agent: { id, type, label: "Agent", position, data: { role: "Worker", instructions: "", model: "inherit", capabilities: ["read", "write"], mcpServers: [] } },
    artifact: { id, type, label: "Evidence", position, data: { kind: "any", paths: ["out/**"], minFiles: 1, evidence: "", snapshot: true } },
    judge: {
      id,
      type,
      label: "Blind judge",
      position,
      data: {
        persona: "an independent reviewer who did not make this work",
        rubric: [
          { id: "quality", label: "Overall quality", weight: 2, description: "" },
          { id: "fidelity", label: "Fidelity to the brief", weight: 2, description: "" },
        ],
        canon: [],
        panel: 3,
        aggregate: "median",
        disagreement: 1.5,
        mode: "single",
      },
    },
    gate: { id, type, label: "Gate", position, data: { threshold: 8.5, maxIterations: 30, plateauWindow: 5, plateauEpsilon: 0.2, regressionDelta: 0.5, keepBest: true } },
    human: { id, type, label: "Human", position, data: { prompt: "Review the best version and decide." } },
  };
  const parsed = parseFlow({ zhann: "1", id: "tmp", name: "tmp", nodes: [raw[type]], edges: [] });
  return parsed.nodes[0];
}

export function fmtScore(n: number | undefined | null): string {
  return typeof n === "number" ? n.toFixed(1) : "–";
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
