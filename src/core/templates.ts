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

const prSecurityAudit: FlowInput = {
  zhann: "1",
  id: "pr-security-audit",
  name: "PR security audit, blind AppSec",
  description:
    "Audit a pull request diff inside a zero-network repo bubble; three blind AppSec reviewers enforce a hard >= 8.0 vulnerability floor and escalate panel splits to a security lead.",
  zones: [
    {
      id: "sec-sandbox",
      label: "Repo audit sandbox",
      color: "#ff6b8b",
      permissions: {
        write: ["src/**", "test/**", "zhann-out/**"],
        shell: "allowlist",
        shellAllow: ["npm test", "git diff", "npm run lint"],
        network: "none",
        networkAllow: [],
        git: "none",
        mcpServers: [],
      },
    },
  ],
  nodes: [
    {
      id: "brief",
      type: "brief",
      label: "Security scope",
      position: { x: 0, y: 155 },
      data: {
        goal: "Harden the pull request against auth bypass, injection, SSRF, secret leakage and prototype pollution without widening permissions.",
        references: [],
      },
    },
    {
      id: "engineer",
      type: "agent",
      label: "Security engineer",
      zone: "sec-sandbox",
      position: { x: 340, y: 135 },
      data: {
        role: "Application security engineer",
        instructions:
          "Inspect and patch the target changes. Write the unified diff to zhann-out/security.diff, regression test output to zhann-out/tests.txt, and a concise threat checklist to zhann-out/threat-model.md.",
        model: "strong",
        capabilities: ["read", "write", "shell"],
        mcpServers: [],
      },
    },
    {
      id: "bundle",
      type: "artifact",
      label: "Diff & threat checklist",
      position: { x: 700, y: 150 },
      data: {
        kind: "code",
        paths: ["zhann-out/security.diff", "zhann-out/tests.txt", "zhann-out/threat-model.md"],
        minFiles: 3,
        evidence: "Unified diff, passing regression tests, and threat-model checklist.",
        snapshot: true,
      },
    },
    {
      id: "appsec",
      type: "judge",
      label: "Blind AppSec panel",
      position: { x: 1080, y: 120 },
      data: {
        persona: "a staff application security reviewer auditing an untrusted external pull request with zero author context",
        rubric: [
          {
            id: "vulns",
            label: "Zero critical/high vulnerabilities",
            weight: 3.5,
            minScore: 8,
            description: "Hard gate: no auth bypass, injection, secret exposure, SSRF, or unsafe prototype lookup remains.",
          },
          { id: "regression", label: "Regression tests", weight: 2.5, description: "Failing-before-fix security test covers each patched vector." },
          { id: "least-priv", label: "Least privilege & boundaries", weight: 2, description: "No broadened permissions, disabled checks, or silent fallbacks." },
          { id: "minimalism", label: "Minimal diff discipline", weight: 1.5, description: "Focused patch with no unrelated churn." },
        ],
        canon: ["Treat every external input and URL as attacker-controlled."],
        panel: 3,
        aggregate: "min",
        disagreement: 1.2,
        mode: "single",
      },
    },
    {
      id: "gate",
      type: "gate",
      label: "Approve at 8.5",
      position: { x: 1470, y: 130 },
      data: {
        threshold: 8.5,
        maxIterations: 12,
        plateauWindow: 3,
        plateauEpsilon: 0.2,
        regressionDelta: 0.4,
        keepBest: true,
        escalateOnDisagreement: true,
      },
    },
    {
      id: "lead",
      type: "human",
      label: "Security lead",
      position: { x: 1470, y: 420 },
      data: { prompt: "Panel disagreed or loop stalled. Review the threat checklist and approve or return with guidance." },
    },
  ],
  edges: [
    { id: "e1", source: "brief", target: "engineer", port: "out", context: "full" },
    { id: "e2", source: "engineer", target: "bundle", port: "out", context: "full" },
    { id: "e3", source: "bundle", target: "appsec", port: "out", context: "artifact" },
    { id: "e4", source: "appsec", target: "gate", port: "out", context: "verdict" },
    { id: "e5", source: "gate", target: "engineer", port: "retry", context: "verdict" },
    { id: "e6", source: "gate", target: "lead", port: "escalate", context: "verdict" },
    { id: "e7", source: "lead", target: "engineer", port: "revise", context: "verdict" },
  ],
  meta: { author: "Oğuzhan Yıldırım", tags: ["security", "appsec", "pr-review", "hard-gate"] },
};

const uiDesignToCode: FlowInput = {
  zhann: "1",
  id: "ui-design-to-code",
  name: "UI design-to-code, visual judge",
  description:
    "Implement a UI from a mockup, capture desktop + mobile screenshots, and loop until blind design-system reviewers clear visual fidelity and a hard accessibility/contrast gate.",
  zones: [
    {
      id: "frontend",
      label: "Frontend workspace",
      color: "#a78bfa",
      permissions: {
        write: ["src/**", "screenshots/**"],
        shell: "allowlist",
        shellAllow: ["npm run build", "npx playwright"],
        network: "none",
        networkAllow: [],
        git: "none",
        mcpServers: [],
      },
    },
  ],
  nodes: [
    {
      id: "brief",
      type: "brief",
      label: "Design mockup",
      position: { x: 0, y: 155 },
      data: {
        goal: "Implement the target screen pixel-faithfully with semantic HTML, WCAG AA contrast, responsive breakpoints and zero clipped labels.",
        references: [{ label: "Target design mockup", path: "design/mockup.png", kind: "image" }],
      },
    },
    {
      id: "frontend-dev",
      type: "agent",
      label: "Frontend engineer",
      zone: "frontend",
      position: { x: 340, y: 135 },
      data: {
        role: "Senior design-systems frontend engineer",
        instructions:
          "Build the component in src/ and capture desktop (1440px), tablet (768px), mobile (390px) and interactive hover/modal screenshots into screenshots/current/.",
        model: "strong",
        capabilities: ["read", "write", "shell"],
        mcpServers: [],
      },
    },
    {
      id: "shots",
      type: "artifact",
      label: "Responsive screenshots",
      position: { x: 700, y: 150 },
      data: {
        kind: "image",
        paths: ["screenshots/current/*.png"],
        minFiles: 3,
        evidence: "Rendered browser captures at desktop, tablet, and mobile viewports.",
        snapshot: true,
      },
    },
    {
      id: "design-jury",
      type: "judge",
      label: "Blind design critics",
      position: { x: 1080, y: 120 },
      data: {
        persona: "a principal product designer evaluating live browser renders against a mockup with no access to the author's code history",
        rubric: [
          { id: "fidelity", label: "Layout & visual hierarchy", weight: 3, description: "Spacing, alignment, proportions and visual weight match the mockup." },
          {
            id: "a11y",
            label: "Accessibility & contrast",
            weight: 2.5,
            minScore: 7.5,
            description: "Hard gate: legible typography, WCAG AA contrast, clear focus/hover affordances, zero clipped controls.",
          },
          { id: "responsive", label: "Responsive integrity", weight: 2, description: "No horizontal overflow or overlapping HUD elements on narrow screens." },
          { id: "polish", label: "Micro-craft & typography", weight: 1.5, description: "Crisp borders, consistent radii, aligned baselines." },
        ],
        canon: ["Judge only what is visible in the rendered screenshots against the reference mockup."],
        panel: 3,
        aggregate: "median",
        disagreement: 1.5,
        mode: "single",
      },
    },
    {
      id: "gate",
      type: "gate",
      label: "Ship UI at 8.5",
      position: { x: 1470, y: 130 },
      data: {
        threshold: 8.5,
        maxIterations: 20,
        plateauWindow: 4,
        plateauEpsilon: 0.2,
        regressionDelta: 0.5,
        keepBest: true,
        escalateOnDisagreement: true,
      },
    },
    {
      id: "design-lead",
      type: "human",
      label: "Design lead",
      position: { x: 1470, y: 420 },
      data: { prompt: "Visual QA stalled or critics split. Pick the version to ship or send specific visual notes." },
    },
  ],
  edges: [
    { id: "e1", source: "brief", target: "frontend-dev", port: "out", context: "full" },
    { id: "e2", source: "frontend-dev", target: "shots", port: "out", context: "full" },
    { id: "e3", source: "shots", target: "design-jury", port: "out", context: "artifact" },
    { id: "e4", source: "design-jury", target: "gate", port: "out", context: "verdict" },
    { id: "e5", source: "gate", target: "frontend-dev", port: "retry", context: "verdict" },
    { id: "e6", source: "gate", target: "design-lead", port: "escalate", context: "verdict" },
    { id: "e7", source: "design-lead", target: "frontend-dev", port: "revise", context: "verdict" },
  ],
  meta: { author: "Oğuzhan Yıldırım", tags: ["ui", "frontend", "visual-qa", "hard-gate"] },
};

const uiVisualQa: FlowInput = {
  zhann: "1",
  id: "ui-visual-qa",
  name: "UI visual QA, blind jury",
  description:
    "Review one screen across themes, mobile and interaction states. Compare four fixed captures with an approved baseline, then verify the controls in a browser.",
  zones: [
    {
      id: "frontend",
      label: "Frontend workspace",
      color: "#a78bfa",
      permissions: {
        write: ["src/**", "screenshots/current/**"],
        shell: "allowlist",
        shellAllow: ["npm run build", "npx playwright"],
        network: "none",
        git: "none",
      },
    },
  ],
  nodes: [
    {
      id: "brief",
      type: "brief",
      label: "Screen and primary action",
      position: { x: 0, y: 155 },
      data: { goal: "Keep the primary action easy to find and use across light and dark themes, narrow screens and keyboard navigation." },
    },
    {
      id: "implementer",
      type: "agent",
      label: "Implement and capture",
      zone: "frontend",
      position: { x: 340, y: 135 },
      data: {
        role: "Frontend engineer",
        instructions:
          "Implement the screen in src/. Use the same fixture, route and 1x scale for each pass. Replace all four PNGs in screenshots/current/ after the page settles. " +
          "Capture desktop-dark.png and desktop-light.png at 1440×900, then mobile.png at 390×844 in light mode. " +
          "For states.png, show two 1440×900 light frames side by side. Capture keyboard focus on the primary action, then the result of clicking it. Keep an unchanged result visible if the click fails.",
        capabilities: ["read", "write", "shell"],
      },
    },
    {
      id: "shots",
      type: "artifact",
      label: "Four browser captures",
      position: { x: 700, y: 150 },
      data: {
        kind: "image",
        paths: ["screenshots/current/{desktop-dark,desktop-light,mobile,states}.png"],
        minFiles: 4,
        snapshot: true,
        evidence: "Two desktop themes, a narrow light view and a focus / post-click pair in states.png, read left to right.",
      },
    },
    {
      id: "jury",
      type: "judge",
      label: "Blind design critics",
      position: { x: 1080, y: 120 },
      data: {
        persona: "an independent product designer reviewing the four browser captures",
        canon: [
          "The desktop themes share the same content. Mobile may stack controls or collapse navigation.",
          "The split view in states.png is a recording convention. Compare the two frames as separate states.",
        ],
        anchor: {
          label: "Approved screen",
          score: 8.5,
          references: [{ label: "Approved captures", path: "benchmark/{desktop-dark,desktop-light,mobile,states}.png", kind: "image" }],
          note: "Compare each capture with the corresponding theme, viewport or state from the approved set.",
        },
        rubric: [
          { id: "clipping", label: "Clipping and overlap", weight: 3, description: "Identify the view and label or control cut off, obscured or pushed off screen." },
          { id: "contrast", label: "Contrast", weight: 3, minScore: 8, description: "Check text, icons and focus rings against both backgrounds. Flag uncertain colour pairs for measurement." },
          { id: "targets", label: "Click targets", weight: 2, description: "Look for obscured controls and missing focus or click feedback. Flag suspected dead targets for live verification." },
          { id: "hierarchy", label: "Visual hierarchy", weight: 2, description: "Can a first-time visitor distinguish the primary action from secondary links at both widths?" },
        ],
        panel: 3,
        aggregate: "median",
      },
    },
    {
      id: "gate",
      type: "gate",
      label: "Visual review at 8.5",
      position: { x: 1470, y: 130 },
      data: { threshold: 8.5, maxIterations: 10, escalateOnDisagreement: true },
    },
    {
      id: "verify",
      type: "human",
      label: "Live interaction check",
      position: { x: 1470, y: 560 },
      data: { prompt: "Review the findings. Measure contrast in both themes and try the controls by pointer and keyboard, including the primary action on mobile. Send any dead targets or contrast failures back for revision." },
    },
  ],
  edges: [
    { id: "e1", source: "brief", target: "implementer", port: "out", context: "full" },
    { id: "e2", source: "implementer", target: "shots", port: "out", context: "full" },
    { id: "e3", source: "shots", target: "jury", port: "out", context: "artifact" },
    { id: "e4", source: "jury", target: "gate", port: "out", context: "verdict" },
    { id: "e5", source: "gate", target: "implementer", port: "retry", context: "verdict" },
    { id: "e6", source: "gate", target: "verify", port: "pass", context: "verdict" },
    { id: "e7", source: "gate", target: "verify", port: "escalate", context: "verdict" },
    { id: "e8", source: "verify", target: "implementer", port: "revise", context: "verdict" },
  ],
  meta: { tags: ["ui", "visual-qa", "accessibility"] },
};

const citationGatedResearch: FlowInput = {
  zhann: "1",
  id: "citation-gated-research",
  name: "Research, hard citation gate",
  description:
    "Separates knockout factual integrity (zero-weight >= 9.0 hard gate on citations) from style and clarity scoring, so fluent hallucinations can never pass on style points.",
  zones: [
    {
      id: "research-desk",
      label: "Research desk",
      color: "#38bdf8",
      permissions: {
        write: ["research/**"],
        shell: "none",
        shellAllow: [],
        network: "any",
        networkAllow: [],
        git: "none",
        mcpServers: [],
      },
    },
  ],
  nodes: [
    {
      id: "brief",
      type: "brief",
      label: "Research question",
      position: { x: 0, y: 155 },
      data: {
        goal: "Produce an evidence-backed technical brief where every factual claim maps to a verbatim quote and reachable primary source.",
        references: [],
      },
    },
    {
      id: "analyst",
      type: "agent",
      label: "Research analyst",
      zone: "research-desk",
      position: { x: 340, y: 135 },
      data: {
        role: "Technical research analyst",
        instructions:
          "Write research/brief.md with inline citations [1]..[n] and research/sources.json listing exact URLs and supporting excerpts. Never invent numbers, dates, or quotes.",
        model: "strong",
        capabilities: ["read", "write", "web"],
        mcpServers: [],
      },
    },
    {
      id: "dossier",
      type: "artifact",
      label: "Brief & evidence index",
      position: { x: 700, y: 150 },
      data: {
        kind: "text",
        paths: ["research/brief.md", "research/sources.json"],
        minFiles: 2,
        evidence: "The technical brief and structured primary-source excerpt index.",
        snapshot: true,
      },
    },
    {
      id: "verifiers",
      type: "judge",
      label: "Blind fact verifiers",
      position: { x: 1080, y: 120 },
      data: {
        persona: "an investigative fact-checker verifying every factual claim strictly against the submitted source excerpts",
        rubric: [
          {
            id: "no-hallucination",
            label: "Zero fabricated citations",
            weight: 0,
            minScore: 9,
            description: "Pure knockout hard gate (weight 0, floor >= 9.0): any unsupported statistic, misquoted excerpt, or unverified claim fails the run immediately.",
          },
          { id: "coverage", label: "Depth & counter-evidence", weight: 3, description: "Covers edge cases, tradeoffs, and dissenting data." },
          { id: "primary", label: "Primary source quality", weight: 2.5, description: "Relies on specs, papers, code, or official docs over secondary blogs." },
          { id: "clarity", label: "Clarity & structure", weight: 1.5, description: "Concise, scannable, and decision-ready." },
        ],
        canon: ["Cite the exact claim span for every deduction."],
        panel: 3,
        aggregate: "median",
        disagreement: 1.2,
        mode: "single",
      },
    },
    {
      id: "gate",
      type: "gate",
      label: "Publish at 8.5",
      position: { x: 1470, y: 130 },
      data: {
        threshold: 8.5,
        maxIterations: 10,
        plateauWindow: 3,
        plateauEpsilon: 0.2,
        regressionDelta: 0.4,
        keepBest: true,
        escalateOnDisagreement: true,
      },
    },
    {
      id: "editor",
      type: "human",
      label: "Managing editor",
      position: { x: 1470, y: 420 },
      data: { prompt: "Fact-checkers disagreed or hit a hard citation gate. Review the flagged spans before publishing." },
    },
  ],
  edges: [
    { id: "e1", source: "brief", target: "analyst", port: "out", context: "full" },
    { id: "e2", source: "analyst", target: "dossier", port: "out", context: "full" },
    { id: "e3", source: "dossier", target: "verifiers", port: "out", context: "artifact" },
    { id: "e4", source: "verifiers", target: "gate", port: "out", context: "verdict" },
    { id: "e5", source: "gate", target: "analyst", port: "retry", context: "verdict" },
    { id: "e6", source: "gate", target: "editor", port: "escalate", context: "verdict" },
    { id: "e7", source: "editor", target: "analyst", port: "revise", context: "verdict" },
  ],
  meta: { author: "Oğuzhan Yıldırım", tags: ["research", "fact-check", "citations", "hard-gate"] },
};

const RAW: Record<string, { input: FlowInput; tagline: string }> = {
  "reference-to-3d": { input: reference3d, tagline: "Concept art in, game-ready asset out. Three blind art directors, ship at 8.5." },
  "code-change-review": { input: codeReview, tagline: "Implementer plus three reviewers who only see the diff." },
  "pr-security-audit": { input: prSecurityAudit, tagline: "Zero-network AppSec audit with a >= 8.0 vulnerability hard gate." },
  "ui-design-to-code": { input: uiDesignToCode, tagline: "Responsive browser screenshots graded by blind design critics + a11y floor." },
  "ui-visual-qa": { input: uiVisualQa, tagline: "Check both themes, mobile and click feedback against an approved baseline." },
  "citation-gated-research": { input: citationGatedResearch, tagline: "Zero-weight >= 9.0 citation knockout gate so fluent hallucinations never pass." },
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
