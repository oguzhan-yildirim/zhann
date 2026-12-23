import { z } from "zod";

/**
 * zhann flow format, version 1.
 *
 * A flow is a graph of nodes (brief, agent, artifact, judge, gate, human),
 * edges that carry an explicit context policy, and permission zones
 * (the "bubbles") that agents live inside.
 */

export const FORMAT_VERSION = "1" as const;

export const NODE_TYPES = ["brief", "agent", "artifact", "judge", "gate", "human"] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** What a downstream node is allowed to see from upstream. */
export const CONTEXT_POLICIES = ["full", "artifact", "verdict"] as const;
export type ContextPolicy = (typeof CONTEXT_POLICIES)[number];

/** Named output ports. Gates and human nodes branch; everything else uses "out". */
export const PORTS = ["out", "pass", "retry", "escalate", "approve", "revise"] as const;
export type Port = (typeof PORTS)[number];

const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, "ids use lowercase letters, digits, - and _");

const Position = z.object({ x: z.number(), y: z.number() });

export const ReferenceSchema = z.object({
  label: z.string().max(200).default(""),
  path: z.string().max(1000).optional(),
  url: z.string().max(2000).optional(),
  kind: z.enum(["image", "model", "document", "code", "text", "any"]).default("any"),
});
export type Reference = z.infer<typeof ReferenceSchema>;

export const ModelHint = z.enum(["inherit", "fast", "strong"]);
export type ModelHint = z.infer<typeof ModelHint>;

/** Logical capabilities. Each compiler maps them onto its host's real tools. */
export const CAPABILITIES = ["read", "write", "shell", "web"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const BriefData = z.object({
  goal: z.string().max(4000).default(""),
  references: z.array(ReferenceSchema).max(50).default([]),
});

export const AgentData = z.object({
  role: z.string().max(200).default("Worker"),
  instructions: z.string().max(8000).default(""),
  model: ModelHint.default("inherit"),
  capabilities: z.array(z.enum(CAPABILITIES)).default(["read", "write"]),
  /** MCP servers this agent may use, by server name (e.g. "blender"). */
  mcpServers: z.array(z.string().max(80)).max(40).default([]),
  /** Attached SKILL.md skill names (from local installs or Find My Skill). */
  skills: z.array(z.string().max(120)).max(40).default([]),
});

export const ArtifactData = z.object({
  kind: z.enum(["image", "model", "code", "text", "any"]).default("any"),
  /** Glob patterns relative to the project directory. */
  paths: z.array(z.string().max(500)).min(1).max(40),
  /** Minimum number of files that must exist, e.g. 4 renders. */
  minFiles: z.number().int().min(1).max(500).default(1),
  /** Human description of the evidence set, shown to judges. */
  evidence: z.string().max(1000).default(""),
  /** Copy files into the run folder so every version stays reviewable. */
  snapshot: z.boolean().default(true),
});

export const CriterionSchema = z.object({
  id: Id,
  label: z.string().max(120),
  weight: z.number().min(0).max(100).default(1),
  description: z.string().max(1000).default(""),
  /** Hard pass/fail floor (0..10). A criterion below this blocks the gate even if the weighted total clears threshold. */
  minScore: z.number().min(0).max(10).optional(),
});
export type Criterion = z.infer<typeof CriterionSchema>;

export const AnchorSchema = z.object({
  label: z.string().max(200),
  score: z.number().min(0).max(10),
  references: z.array(ReferenceSchema).max(20).default([]),
  note: z.string().max(1000).default(""),
});
export type Anchor = z.infer<typeof AnchorSchema>;

export const JudgeData = z.object({
  persona: z.string().max(4000).default("an independent reviewer who did not make this work"),
  rubric: z.array(CriterionSchema).min(1).max(20),
  /** Intentional constraints. Judges must not penalise these, only how well they are executed. */
  canon: z.array(z.string().max(500)).max(40).default([]),
  anchor: AnchorSchema.optional(),
  /** Number of independent blind judges. Their scores are aggregated. */
  panel: z.number().int().min(1).max(7).default(1),
  aggregate: z.enum(["median", "mean", "min"]).default("median"),
  /** Spread (max - min) above which the panel is flagged as disagreeing. */
  disagreement: z.number().min(0).max(10).default(1.5),
  /** "single" judges one version; "series" judges a whole batch for repetition. */
  mode: z.enum(["single", "series"]).default("single"),
});

export const GateData = z.object({
  threshold: z.number().min(0).max(10).default(8.5),
  maxIterations: z.number().int().min(1).max(500).default(30),
  plateauWindow: z.number().int().min(2).max(100).default(5),
  plateauEpsilon: z.number().min(0).max(5).default(0.2),
  /** A drop larger than this versus the best version is reported as a regression. */
  regressionDelta: z.number().min(0).max(10).default(0.5),
  keepBest: z.boolean().default(true),
  /** Route versions with wide panel disagreement straight to the escalate (Human) port instead of averaging them away. */
  escalateOnDisagreement: z.boolean().default(false),
});

export const HumanData = z.object({
  prompt: z.string().max(2000).default("Review the best version and decide."),
});

const base = {
  id: Id,
  label: z.string().max(120).default(""),
  position: Position.default({ x: 0, y: 0 }),
  zone: Id.optional(),
  note: z.string().max(2000).optional(),
};

export const NodeSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("brief"), data: BriefData }),
  z.object({ ...base, type: z.literal("agent"), data: AgentData }),
  z.object({ ...base, type: z.literal("artifact"), data: ArtifactData }),
  z.object({ ...base, type: z.literal("judge"), data: JudgeData }),
  z.object({ ...base, type: z.literal("gate"), data: GateData }),
  z.object({ ...base, type: z.literal("human"), data: HumanData }),
]);
export type FlowNode = z.infer<typeof NodeSchema>;
export type NodeOf<T extends NodeType> = Extract<FlowNode, { type: T }>;

export const EdgeSchema = z.object({
  id: Id,
  source: Id,
  target: Id,
  port: z.enum(PORTS).default("out"),
  context: z.enum(CONTEXT_POLICIES).default("full"),
});
export type FlowEdge = z.infer<typeof EdgeSchema>;

export const PermissionsSchema = z.object({
  write: z.array(z.string().max(500)).max(50).default([]),
  shell: z.enum(["none", "allowlist", "any"]).default("none"),
  shellAllow: z.array(z.string().max(200)).max(50).default([]),
  network: z.enum(["none", "allowlist", "any"]).default("none"),
  networkAllow: z.array(z.string().max(200)).max(50).default([]),
  git: z.enum(["none", "commit", "push"]).default("none"),
  mcpServers: z.array(z.string().max(80)).max(40).default([]),
});
export type Permissions = z.infer<typeof PermissionsSchema>;

export const ZoneSchema = z.object({
  id: Id,
  label: z.string().max(80),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#7c8cff"),
  permissions: PermissionsSchema.default({
    write: [],
    shell: "none",
    shellAllow: [],
    network: "none",
    networkAllow: [],
    git: "none",
    mcpServers: [],
  }),
});
export type Zone = z.infer<typeof ZoneSchema>;

export const FlowSchema = z.object({
  zhann: z.literal(FORMAT_VERSION).default(FORMAT_VERSION),
  id: Id,
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(""),
  nodes: z.array(NodeSchema).max(200),
  edges: z.array(EdgeSchema).max(400),
  zones: z.array(ZoneSchema).max(30).default([]),
  meta: z
    .object({
      author: z.string().max(120).optional(),
      tags: z.array(z.string().max(40)).max(20).optional(),
      updatedAt: z.string().max(40).optional(),
    })
    .default({}),
});
export type Flow = z.infer<typeof FlowSchema>;
export type FlowInput = z.input<typeof FlowSchema>;

export function parseFlow(input: unknown): Flow {
  return FlowSchema.parse(input);
}

export function safeParseFlow(input: unknown):
  | { ok: true; flow: Flow }
  | { ok: false; issues: string[] } {
  const res = FlowSchema.safeParse(input);
  if (res.success) return { ok: true, flow: res.data };
  return {
    ok: false,
    issues: res.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
  };
}

/** Ports each node type exposes on its right-hand side. */
export function outputPorts(type: NodeType): Port[] {
  switch (type) {
    case "gate":
      return ["pass", "retry", "escalate"];
    case "human":
      return ["approve", "revise"];
    default:
      return ["out"];
  }
}

export const DEFAULT_ZONE_PERMISSIONS: Permissions = {
  write: [],
  shell: "none",
  shellAllow: [],
  network: "none",
  networkAllow: [],
  git: "none",
  mcpServers: [],
};
