import type { Capability, ContextPolicy, Criterion, ModelHint, Permissions, Port } from "./schema.js";

export type RunStatus = "running" | "waiting_human" | "passed" | "stopped" | "stalled" | "failed";

export interface EvidenceFile {
  path: string; // relative to project dir
  sha256: string;
  bytes: number;
  /** Path of the snapshot copy inside the run folder, relative to project dir. */
  snapshot?: string;
}

export interface Version {
  n: number; // 1-based
  nodeId: string; // artifact node
  hash: string; // combined hash of all evidence files
  files: EvidenceFile[];
  summary: string;
  createdAt: string;
  score?: number;
  verdicts: Verdict[];
  criteria?: Record<string, number>;
  spread?: number;
  flags: VersionFlag[];
}

export type VersionFlag = "best" | "regression" | "plateau" | "disagreement" | "hard-fail" | "passed" | "human-approved";

export interface Verdict {
  judge: number; // 1..panel
  scores: Record<string, number>;
  total: number;
  fixes: string[];
  notes?: string;
  at: string;
}

export interface RunEvent {
  at: string;
  type:
    | "run.started"
    | "step.issued"
    | "work.submitted"
    | "evidence.rejected"
    | "verdict.submitted"
    | "verdict.rejected"
    | "score.aggregated"
    | "gate.pass"
    | "gate.retry"
    | "gate.plateau"
    | "gate.exhausted"
    | "gate.regression"
    | "gate.hard_fail"
    | "gate.disagreement"
    | "human.waiting"
    | "human.decided"
    | "run.finished";
  nodeId?: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface RunState {
  id: string;
  flowId: string;
  flowName: string;
  status: RunStatus;
  cursor: string | null;
  iteration: number;
  versions: Version[];
  bestVersion: number | null;
  /** The version that ships: the one that passed the gate, the one a human approved, or the best when stopped. */
  shippedVersion?: number | null;
  /** Feedback queued for the next agent step. */
  pendingFeedback: Feedback | null;
  /** Verdicts collected for the current version, before aggregation. */
  pendingVerdicts: Verdict[];
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  outcome?: string;
  input?: string;
  events: RunEvent[];
}

export interface Feedback {
  source: "judge" | "human";
  iteration: number;
  score?: number;
  threshold?: number;
  fixes: string[];
  bestVersion?: { n: number; score?: number; files: string[] };
  regression?: { from: number; to: number; restoreVersion: number };
  hardFailures?: { id: string; label: string; score: number; minScore: number }[];
  disagreement?: { spread: number; limit: number };
  plateau?: boolean;
  note?: string;
}

export interface WorkPacket {
  kind: "work";
  runId: string;
  nodeId: string;
  role: string;
  instructions: string;
  model: ModelHint;
  capabilities: Capability[];
  mcpServers: string[];
  skills: string[];
  permissions: Permissions;
  zone?: string;
  iteration: number;
  context: ContextPolicy;
  brief?: { goal: string; references: { label: string; path?: string; url?: string }[] };
  feedback: Feedback | null;
  expectedEvidence: { nodeId: string; paths: string[]; minFiles: number; evidence: string; kind: string }[];
  next: string;
}

export interface JudgePacket {
  kind: "judge";
  runId: string;
  nodeId: string;
  panel: number;
  received: number;
  versionHash: string;
  version: number;
  evidence: { path: string; sha256: string }[];
  rubric: Criterion[];
  prompt: string;
  hostInstructions: string;
  next: string;
}

export interface HumanPacket {
  kind: "human";
  runId: string;
  nodeId: string;
  prompt: string;
  bestVersion: number | null;
  message: string;
}

export interface DonePacket {
  kind: "done";
  runId: string;
  status: RunStatus;
  outcome: string;
  bestVersion: number | null;
  bestScore?: number;
  shippedVersion: number | null;
  shippedFiles: string[];
}

export type StepPacket = WorkPacket | JudgePacket | HumanPacket | DonePacket;

export interface RunSummary {
  id: string;
  flowId: string;
  flowName: string;
  status: RunStatus;
  iteration: number;
  bestScore?: number;
  bestVersion: number | null;
  versions: number;
  updatedAt: string;
}

export type { Port };
