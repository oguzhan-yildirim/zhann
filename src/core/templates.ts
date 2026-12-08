import { parseFlow, type Flow, type FlowInput } from "../shared/schema.js";

export interface TemplateInfo {
  id: string;
  name: string;
  tagline: string;
  description: string;
}

const reference3d: FlowInput = {
  zhann: "1",
  id: "reference-to-3d",
  name: "Reference to 3D, blind jury",
  description:
    "Model an asset from concept art and loop until a panel of blind art directors scores it 8.5 or higher. Born from a real 67-version game-asset run.",
  zones: [
    {
      id: "studio",
      label: "Blender studio",
      color: "#7c8cff",
      permissions: {
        write: ["assets/**", "renders/**"],
        shell: "allowlist",
        shellAllow: ["blender"],
        network: "none",
        networkAllow: [],
        git: "none",
        mcpServers: ["blender"],
      },
    },
  ],
  nodes: [
    {
      id: "brief",
      type: "brief",
      label: "Concept brief",
      position: { x: 0, y: 150 },
      data: {
        goal: "Model the hero asset so it matches the concept art: same silhouette, same signature landmarks, same mood. Game-ready, mobile budget.",
        references: [
          { label: "Concept hero shot", path: "concept/hero.png", kind: "image" },
          { label: "Concept schematic", path: "concept/schematic.jpg", kind: "image" },
        ],
      },
    },
    {
      id: "modeler",
      type: "agent",
      label: "3D modeler",
      zone: "studio",
      position: { x: 340, y: 135 },
      data: {
        role: "Senior 3D environment artist",
        instructions:
          "Build or revise the asset in Blender. After every revision, render the four fixed cameras (hero, top, side, close-up) to renders/current/. Fix the judges' list in order. Never ship a revision you have not rendered and looked at yourself.",
        model: "strong",
        capabilities: ["read", "write", "shell"],
        mcpServers: ["blender"],
      },
    },
    {
      id: "renders",
      type: "artifact",
      label: "Four-angle renders",
      position: { x: 700, y: 150 },
      data: {
        kind: "image",
        paths: ["renders/current/*.png"],
        minFiles: 4,
        evidence: "Four renders from fixed cameras: hero, top, side and a close-up of the centrepiece.",
        snapshot: true,
      },
    },
    {
      id: "jury",
      type: "judge",
      label: "Blind art directors",
      position: { x: 1080, y: 120 },
      data: {
        persona: "a senior game art director who has never seen this project and has no stake in it",
        rubric: [
          { id: "silhouette", label: "Concept silhouette and identity", weight: 3, description: "Does it read as the concept from every angle? Signature landmarks present and at the right scale." },
          { id: "materials", label: "Materials and PBR realism", weight: 2, description: "Believable metals, glass and stone. No plastic, no noise, no stretched textures." },
          { id: "lighting", label: "Lighting and colour fidelity", weight: 1.5, description: "Colours match the concept; no washed-out or shifted hues." },
          { id: "detail", label: "Bespoke detail", weight: 2, description: "Made for this brief. Penalise template parts reused from other assets." },
          { id: "cleanliness", label: "Clean geometry", weight: 1.5, description: "No clipping, z-fighting, floating parts or flickering surfaces." },
        ],
        canon: ["The gameplay layout described in the brief (walkable rings around a central pillar) is fixed. Judge its execution, not its existence."],
        anchor: { label: "Approved benchmark asset", score: 8.8, references: [{ label: "Benchmark renders", path: "benchmark/*.png", kind: "image" }], note: "" },
        panel: 3,
        aggregate: "median",
        disagreement: 1.5,
        mode: "single",
      },
    },
    {
      id: "gate",
      type: "gate",
      label: "Ship at 8.5",
      position: { x: 1470, y: 130 },
      data: { threshold: 8.5, maxIterations: 80, plateauWindow: 6, plateauEpsilon: 0.2, regressionDelta: 0.5, keepBest: true },
    },
    {
      id: "director",
      type: "human",
      label: "Creative director",
      position: { x: 1470, y: 420 },
      data: { prompt: "The loop stopped improving or hit its limit. Pick the version that ships, or send it back with a note." },
    },
  ],
  edges: [
    { id: "e-brief-modeler", source: "brief", target: "modeler", port: "out", context: "full" },
    { id: "e-modeler-renders", source: "modeler", target: "renders", port: "out", context: "full" },
    { id: "e-renders-jury", source: "renders", target: "jury", port: "out", context: "artifact" },
    { id: "e-jury-gate", source: "jury", target: "gate", port: "out", context: "verdict" },
    { id: "e-gate-retry", source: "gate", target: "modeler", port: "retry", context: "verdict" },
    { id: "e-gate-escalate", source: "gate", target: "director", port: "escalate", context: "verdict" },
    { id: "e-director-revise", source: "director", target: "modeler", port: "revise", context: "verdict" },
  ],
  meta: { author: "Oğuzhan Yıldırım", tags: ["3d", "blender", "game-art", "blind-review"] },
};

const codeReview: FlowInput = {
  zhann: "1",
  id: "code-change-review",
  name: "Code change, blind reviewer",
  description: "An implementer writes the change; three reviewers who only see the diff and test output score it before it can merge.",
  zones: [
    {
      id: "repo",
      label: "Repository",
      color: "#3dd6c4",
      permissions: {
        write: ["src/**", "test/**", "zhann-out/**"],
        shell: "allowlist",
        shellAllow: ["npm test", "npm run build", "npm run typecheck", "git diff"],
        network: "none",
        networkAllow: [],
        git: "commit",
        mcpServers: [],
      },
    },
  ],
  nodes: [
    { id: "brief", type: "brief", label: "Issue", position: { x: 0, y: 160 }, data: { goal: "Describe the change, the acceptance criteria and anything that must not change.", references: [] } },
    {
      id: "implementer",
      type: "agent",
      label: "Implementer",
      zone: "repo",
      position: { x: 340, y: 135 },
      data: {
        role: "Implementer",
        instructions: "Make the smallest change that meets the acceptance criteria. Run the tests. Write the diff to zhann-out/change.diff and the test output to zhann-out/test-report.txt.",
        model: "inherit",
        capabilities: ["read", "write", "shell"],
        mcpServers: [],
      },
    },
    {
      id: "diff",
      type: "artifact",
      label: "Diff and test report",
      position: { x: 700, y: 150 },
      data: { kind: "code", paths: ["zhann-out/change.diff", "zhann-out/test-report.txt"], minFiles: 2, evidence: "The full diff and the raw test output.", snapshot: true },
    },
    {
      id: "reviewers",
      type: "judge",
      label: "Blind reviewers",
      position: { x: 1080, y: 120 },
      data: {
        persona: "a staff engineer reviewing a pull request from a stranger, with no access to the author or the discussion",
        rubric: [
          { id: "correctness", label: "Correctness", weight: 3, description: "Does the diff do what the issue asks, including edge cases?" },
          { id: "tests", label: "Tests", weight: 2, description: "Do tests cover the change and pass?" },
          { id: "security", label: "Security", weight: 2, description: "No injection, secrets, unsafe parsing or permission widening." },
          { id: "scope", label: "Scope discipline", weight: 1.5, description: "No unrelated changes, no drive-by refactors." },
          { id: "readability", label: "Readability", weight: 1, description: "Clear names, no dead code." },
        ],
        canon: ["The project's existing architecture and lint rules are given."],
        panel: 3,
        aggregate: "median",
        disagreement: 1.5,
        mode: "single",
      },
    },
    { id: "gate", type: "gate", label: "Merge at 8.0", position: { x: 1240, y: 150 }, data: { threshold: 8, maxIterations: 12, plateauWindow: 4, plateauEpsilon: 0.2, regressionDelta: 0.5, keepBest: true } },
    { id: "maintainer", type: "human", label: "Maintainer", position: { x: 1240, y: 420 }, data: { prompt: "Reviews stalled. Merge the best version, or send it back with direction." } },
  ],
  edges: [
    { id: "e1", source: "brief", target: "implementer", port: "out", context: "full" },
    { id: "e2", source: "implementer", target: "diff", port: "out", context: "full" },
    { id: "e3", source: "diff", target: "reviewers", port: "out", context: "artifact" },
    { id: "e4", source: "reviewers", target: "gate", port: "out", context: "verdict" },
    { id: "e5", source: "gate", target: "implementer", port: "retry", context: "verdict" },
    { id: "e6", source: "gate", target: "maintainer", port: "escalate", context: "verdict" },
    { id: "e7", source: "maintainer", target: "implementer", port: "revise", context: "verdict" },
  ],
  meta: { author: "Oğuzhan Yıldırım", tags: ["code", "review"] },
};

const seriesAudit: FlowInput = {
  zhann: "1",
  id: "series-audit",
  name: "Batch production, repetition audit",
  description: "Produce a whole batch, then let a blind judge look at all of it at once and hunt for copy-paste templates.",
  zones: [
    {
      id: "production",
      label: "Production",
      color: "#ffb547",
      permissions: { write: ["exports/**"], shell: "none", shellAllow: [], network: "none", networkAllow: [], git: "none", mcpServers: ["*"] },
    },
  ],
  nodes: [
    { id: "brief", type: "brief", label: "Series brief", position: { x: 0, y: 160 }, data: { goal: "Every item in the series must have its own identity while sharing one art direction.", references: [] } },
    {
      id: "producer",
      type: "agent",
      label: "Producer",
      zone: "production",
      position: { x: 340, y: 135 },
      data: { role: "Producer", instructions: "Produce or revise the batch. Export one preview per item to exports/batch/.", model: "inherit", capabilities: ["read", "write"], mcpServers: [] },
    },
    { id: "batch", type: "artifact", label: "Batch previews", position: { x: 640, y: 160 }, data: { kind: "image", paths: ["exports/batch/*"], minFiles: 6, evidence: "One preview per item in the batch.", snapshot: true } },
    {
      id: "auditor",
      type: "judge",
      label: "Series auditor",
      position: { x: 1080, y: 120 },
      data: {
        persona: "an art director auditing a whole product line for a publisher, seeing it for the first time",
        rubric: [
          { id: "distinctness", label: "Distinct identity per item", weight: 3, description: "Name every group of items that share a copied template." },
          { id: "fidelity", label: "Fidelity to the brief", weight: 2 },
          { id: "quality", label: "Craft quality", weight: 2 },
          { id: "consistency", label: "Shared art direction", weight: 1 },
        ],
        canon: [],
        panel: 1,
        aggregate: "median",
        disagreement: 1.5,
        mode: "series",
      },
    },
    { id: "gate", type: "gate", label: "Pass at 8.0", position: { x: 1240, y: 150 }, data: { threshold: 8, maxIterations: 20, plateauWindow: 4, plateauEpsilon: 0.2, regressionDelta: 0.5, keepBest: true } },
    { id: "lead", type: "human", label: "Art lead", position: { x: 1240, y: 420 }, data: { prompt: "Pick the batch that ships, or send it back." } },
  ],
  edges: [
    { id: "e1", source: "brief", target: "producer", port: "out", context: "full" },
    { id: "e2", source: "producer", target: "batch", port: "out", context: "full" },
    { id: "e3", source: "batch", target: "auditor", port: "out", context: "artifact" },
    { id: "e4", source: "auditor", target: "gate", port: "out", context: "verdict" },
    { id: "e5", source: "gate", target: "producer", port: "retry", context: "verdict" },
    { id: "e6", source: "gate", target: "lead", port: "escalate", context: "verdict" },
    { id: "e7", source: "lead", target: "producer", port: "revise", context: "verdict" },
  ],
  meta: { author: "Oğuzhan Yıldırım", tags: ["batch", "audit"] },
};

const research: FlowInput = {
  zhann: "1",
  id: "research-fact-check",
  name: "Research, blind fact-check",
  description: "A researcher writes a sourced report; a fact-checker who only sees the report and its sources scores it.",
  zones: [
    {
      id: "desk",
      label: "Research desk",
      color: "#ff6b8b",
      permissions: { write: ["research/**"], shell: "none", shellAllow: [], network: "any", networkAllow: [], git: "none", mcpServers: [] },
    },
  ],
  nodes: [
    { id: "brief", type: "brief", label: "Question", position: { x: 0, y: 160 }, data: { goal: "State the question, the audience and how deep the answer should go.", references: [] } },
    {
      id: "researcher",
      type: "agent",
      label: "Researcher",
      zone: "desk",
      position: { x: 340, y: 135 },
      data: {
        role: "Researcher",
        instructions: "Write research/report.md. Every factual claim gets a numbered citation that appears in research/sources.md with a URL.",
        model: "strong",
        capabilities: ["read", "write", "web"],
        mcpServers: [],
      },
    },
    { id: "report", type: "artifact", label: "Report and sources", position: { x: 640, y: 160 }, data: { kind: "text", paths: ["research/report.md", "research/sources.md"], minFiles: 2, evidence: "The report and its source list.", snapshot: true } },
    {
      id: "checker",
      type: "judge",
      label: "Blind fact-checker",
      position: { x: 1080, y: 120 },
      data: {
        persona: "a professional fact-checker at a serious publication who did not write this report",
        rubric: [
          { id: "accuracy", label: "Accuracy", weight: 3, description: "Claims are supported by the cited sources." },
          { id: "sourcing", label: "Sourcing", weight: 2, description: "Primary sources, recent, actually reachable." },
          { id: "completeness", label: "Completeness", weight: 1.5 },
          { id: "clarity", label: "Clarity", weight: 1 },
        ],
        canon: [],
        panel: 3,
        aggregate: "median",
        disagreement: 1.5,
        mode: "single",
      },
    },
    { id: "gate", type: "gate", label: "Publish at 8.5", position: { x: 1240, y: 150 }, data: { threshold: 8.5, maxIterations: 10, plateauWindow: 3, plateauEpsilon: 0.2, regressionDelta: 0.5, keepBest: true } },
    { id: "editor", type: "human", label: "Editor", position: { x: 1240, y: 420 }, data: { prompt: "Publish the best version, or send it back with a note." } },
  ],
  edges: [
    { id: "e1", source: "brief", target: "researcher", port: "out", context: "full" },
    { id: "e2", source: "researcher", target: "report", port: "out", context: "full" },
    { id: "e3", source: "report", target: "checker", port: "out", context: "artifact" },
    { id: "e4", source: "checker", target: "gate", port: "out", context: "verdict" },
    { id: "e5", source: "gate", target: "researcher", port: "retry", context: "verdict" },
    { id: "e6", source: "gate", target: "editor", port: "escalate", context: "verdict" },
    { id: "e7", source: "editor", target: "researcher", port: "revise", context: "verdict" },
  ],
  meta: { author: "Oğuzhan Yıldırım", tags: ["research"] },
};

const RAW: Record<string, { input: FlowInput; tagline: string }> = {
  "reference-to-3d": { input: reference3d, tagline: "Concept art in, game-ready asset out. Three blind art directors, ship at 8.5." },
  "code-change-review": { input: codeReview, tagline: "Implementer plus three reviewers who only see the diff." },
  "series-audit": { input: seriesAudit, tagline: "Catch copy-paste templates across a whole batch." },
  "research-fact-check": { input: research, tagline: "Sourced report, checked by someone who did not write it." },
};

export function listTemplates(): TemplateInfo[] {
  return Object.entries(RAW).map(([id, t]) => ({
    id,
    name: t.input.name,
    tagline: t.tagline,
    description: t.input.description ?? "",
  }));
}

export function getTemplate(id: string): Flow {
  const t = RAW[id];
  if (!t) throw new Error(`Unknown template "${id}". Available: ${Object.keys(RAW).join(", ")}`);
  return parseFlow(structuredClone(t.input));
}

export function blankFlow(id = "untitled", name = "Untitled flow"): Flow {
  return parseFlow({ zhann: "1", id, name, nodes: [], edges: [], zones: [] });
}
