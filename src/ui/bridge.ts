import type { Flow } from "../shared/schema.js";
import type { RunState, RunSummary } from "../shared/run.js";
import type { ValidationReport } from "../core/validate.js";
import type { Capability, CompiledFile, Target } from "../core/compile.js";
import type { TemplateInfo } from "../core/templates.js";
import type { FlowListing } from "../core/store.js";
import type { RemoteSkillHit, ReplayResult, SuiteStatus } from "../shared/suite.js";

export type { RemoteSkillHit, ReplayResult, SuiteStatus };

export interface Bridge {
  mode: "mcp" | "http";
  canMessage: boolean;
  call<T = unknown>(name: string, args?: Record<string, unknown>): Promise<T>;
  sendMessage?(text: string): Promise<void>;
  openLink?(url: string): void;
}

export interface StudioState {
  version: string;
  projectDir: string;
  flows: FlowListing[];
  templates: TemplateInfo[];
  capabilities: Capability[];
  flow: Flow | null;
  validation: ValidationReport | null;
  runs: RunSummary[];
}

export interface CompilePreview extends CompiledFile {
  rendered: string;
  exists: boolean;
  changed: boolean;
}

export interface CompileTargetResult {
  target: Target;
  targetName: string;
  notes: string[];
  previews: CompilePreview[];
  written: { path: string; action: "created" | "updated" | "unchanged" }[];
}

export interface RunPayload {
  run: RunState;
  flow: Flow;
}

export type ArtifactPreview =
  | { kind: "image"; path: string; dataUrl: string }
  | { kind: "text"; path: string; text: string; truncated: boolean }
  | { kind: "binary"; path: string; bytes: number };
