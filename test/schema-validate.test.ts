import { describe, expect, it } from "vitest";
import { outputPorts, parseFlow, safeParseFlow, type Permissions } from "../src/shared/schema.js";
import { getTemplate, listTemplates, blankFlow } from "../src/core/templates.js";
import { validateFlow, findCycles, entryNodes } from "../src/core/validate.js";
import type { Flow } from "../src/shared/schema.js";
import { addEdge, addNode, addZone, edge, node, reference, removeEdge } from "./helpers.js";

const codes = (flow: Flow) => validateFlow(flow).issues.map((i) => i.code);
const issue = (flow: Flow, code: string) => validateFlow(flow).issues.find((i) => i.code === code);

describe("schema", () => {
  it("fills defaults for a minimal flow", () => {
    const f = parseFlow({
      id: "mini",
      name: "Mini",
      nodes: [
        { id: "a", type: "agent", data: {} },
        { id: "art", type: "artifact", data: { paths: ["out/*.txt"] } },
        { id: "j", type: "judge", data: { rubric: [{ id: "q", label: "Quality" }] } },
        { id: "g", type: "gate", data: {} },
        { id: "h", type: "human", data: {} },
      ],
      edges: [{ id: "e1", source: "a", target: "art" }],
    });
    expect(f.zhann).toBe("1");
    expect(f.description).toBe("");
    expect(f.zones).toEqual([]);
    expect(f.meta).toEqual({});
    expect(f.edges[0]).toMatchObject({ port: "out", context: "full" });
    const a = node(f, "a", "agent");
    expect(a.label).toBe("");
    expect(a.position).toEqual({ x: 0, y: 0 });
    expect(a.data).toEqual({ role: "Worker", instructions: "", model: "inherit", capabilities: ["read", "write"], mcpServers: [], skills: [] });
    expect(node(f, "art", "artifact").data).toMatchObject({ kind: "any", minFiles: 1, snapshot: true, evidence: "" });
    const j = node(f, "j", "judge");
    expect(j.data).toMatchObject({ panel: 1, aggregate: "median", disagreement: 1.5, mode: "single", canon: [] });
    expect(j.data.rubric[0]).toMatchObject({ weight: 1, description: "" });
    expect(j.data.anchor).toBeUndefined();
    expect(node(f, "g", "gate").data).toEqual({
      threshold: 8.5,
      maxIterations: 30,
      plateauWindow: 5,
      plateauEpsilon: 0.2,
      regressionDelta: 0.5,
      keepBest: true,
      escalateOnDisagreement: false,
    });
    expect(node(f, "h", "human").data.prompt).toMatch(/decide/);
  });

  it("fills zone permission defaults", () => {
    const f = parseFlow({ id: "z", name: "Z", nodes: [], edges: [], zones: [{ id: "box", label: "Box" }] });
    expect(f.zones[0].color).toBe("#7c8cff");
    expect(f.zones[0].permissions).toEqual({ write: [], shell: "none", shellAllow: [], network: "none", networkAllow: [], git: "none", mcpServers: [] });
  });

  it("rejects bad ids, empty artifact paths, bad colours and unknown node types", () => {
    const bad = safeParseFlow({ id: "Bad Id", name: "x", nodes: [], edges: [] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues.join("\n")).toMatch(/^id: /m);

    expect(safeParseFlow({ id: "x", name: "x", nodes: [{ id: "art", type: "artifact", data: { paths: [] } }], edges: [] }).ok).toBe(false);
    expect(safeParseFlow({ id: "x", name: "x", nodes: [], edges: [], zones: [{ id: "z", label: "z", color: "red" }] }).ok).toBe(false);
    expect(safeParseFlow({ id: "x", name: "x", nodes: [{ id: "n", type: "robot", data: {} }], edges: [] }).ok).toBe(false);
    expect(safeParseFlow({ id: "x", name: "", nodes: [], edges: [] }).ok).toBe(false);
    expect(safeParseFlow({ zhann: "2", id: "x", name: "x", nodes: [], edges: [] }).ok).toBe(false);
    expect(() => parseFlow({ id: "x" })).toThrow();
  });

  it("exposes the right output ports per node type", () => {
    expect(outputPorts("gate")).toEqual(["pass", "retry", "escalate"]);
    expect(outputPorts("human")).toEqual(["approve", "revise"]);
    for (const t of ["brief", "agent", "artifact", "judge"] as const) expect(outputPorts(t)).toEqual(["out"]);
  });
});

describe("templates", () => {
  it("lists built-in templates", () => {
    const ids = listTemplates().map((t) => t.id);
    expect(ids).toEqual([
      "reference-to-3d",
      "code-change-review",
      "pr-security-audit",
      "ui-design-to-code",
      "ui-visual-qa",
      "citation-gated-research",
      "series-audit",
      "research-fact-check",
    ]);
    for (const t of listTemplates()) {
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.tagline.length).toBeGreaterThan(0);
    }
  });

  it("keeps visual QA calibrated, blind and free of validation warnings", () => {
    const flow = getTemplate("ui-visual-qa");
    expect(validateFlow(flow).issues).toEqual([]);
    const judge = node(flow, "jury", "judge");
    expect(judge.data.canon.length).toBeGreaterThan(0);
    expect(judge.data.anchor?.references[0]?.kind).toBe("image");
    expect(judge.data.rubric.find((c) => c.id === "contrast")?.minScore).toBeGreaterThan(0);
    expect(flow.edges.filter((e) => e.target === judge.id)).toEqual([
      expect.objectContaining({ source: "shots", context: "artifact" }),
    ]);
  });

  it.each(listTemplates().map((t) => t.id))("template %s validates with zero errors", (id) => {
    const f = getTemplate(id);
    expect(f.id).toBe(id);
    const r = validateFlow(f);
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.entry[0]).toBe("brief");
    expect(r.stats.judges).toBe(1);
    expect(r.stats.blindJudges).toBe(1);
    expect(r.stats.loops).toBeGreaterThan(0);
  });

  it("returns independent copies and rejects unknown ids", () => {
    const a = getTemplate("reference-to-3d");
    a.name = "mutated";
    node(a, "gate", "gate").data.threshold = 1;
    const b = getTemplate("reference-to-3d");
    expect(b.name).not.toBe("mutated");
    expect(node(b, "gate", "gate").data.threshold).toBe(8.5);
    expect(() => getTemplate("nope")).toThrow(/Unknown template/);
  });

  it("blank flow is valid and empty", () => {
    const f = blankFlow();
    expect(f.nodes).toEqual([]);
    expect(validateFlow(f).ok).toBe(true);
  });
});

describe("validator rules", () => {
  it("reference template is clean of the rules under test", () => {
    const c = codes(reference());
    for (const code of ["blind-leak", "judge-privileged", "unguarded-loop", "unreachable", "no-anchor", "single-judge", "feedback-context", "gate-no-retry", "gate-no-escalate", "write-without-zone", "mcp-not-allowed", "zone-wide-open", "threshold-above-anchor"]) {
      expect(c).not.toContain(code);
    }
  });

  it("duplicate-id for nodes, edges and zones", () => {
    const f = reference();
    f.nodes.push(structuredClone(node(f, "modeler")));
    f.edges.push(structuredClone(edge(f, "e-brief-modeler")));
    f.zones.push(structuredClone(f.zones[0]));
    const dups = validateFlow(f).issues.filter((i) => i.code === "duplicate-id");
    expect(dups.map((d) => d.nodeId ?? d.edgeId ?? d.zoneId).sort()).toEqual(["e-brief-modeler", "modeler", "studio"]);
    expect(dups.every((d) => d.severity === "error")).toBe(true);
  });

  it("dangling-edge", () => {
    const f = reference();
    addEdge(f, { id: "e-ghost", source: "modeler", target: "ghost" });
    expect(issue(f, "dangling-edge")).toMatchObject({ severity: "error", edgeId: "e-ghost" });
  });

  it("bad-port: agents have no pass port, gates no out port", () => {
    const f = reference();
    addEdge(f, { id: "e-bad", source: "modeler", target: "director", port: "pass", context: "verdict" });
    addEdge(f, { id: "e-bad2", source: "gate", target: "director", port: "out", context: "verdict" });
    const bad = validateFlow(f).issues.filter((i) => i.code === "bad-port");
    expect(bad.map((i) => i.edgeId).sort()).toEqual(["e-bad", "e-bad2"]);
  });

  it("blind-leak when a judge receives a full wire", () => {
    const f = reference();
    edge(f, "e-renders-jury").context = "full";
    const r = validateFlow(f);
    expect(r.issues.find((i) => i.code === "blind-leak")).toMatchObject({ severity: "error", nodeId: "jury", edgeId: "e-renders-jury" });
    expect(r.stats.blindJudges).toBe(0);
    expect(r.ok).toBe(false);
  });

  it("blind-leak when a judge is fed by a non-artifact node, even on an artifact wire", () => {
    const f = reference();
    addEdge(f, { id: "e-modeler-jury", source: "modeler", target: "jury", context: "artifact" });
    expect(issue(f, "blind-leak")).toMatchObject({ edgeId: "e-modeler-jury" });
  });

  it("blind-leak on a verdict wire into a judge", () => {
    const f = reference();
    edge(f, "e-renders-jury").context = "verdict";
    expect(codes(f)).toContain("blind-leak");
  });

  it("evidence-source: artifacts must come from agents", () => {
    const f = reference();
    addEdge(f, { id: "e-brief-renders", source: "brief", target: "renders" });
    expect(issue(f, "evidence-source")).toMatchObject({ severity: "error", nodeId: "renders", edgeId: "e-brief-renders" });
  });

  it("gate-input: gates can only be fed by judges", () => {
    const f = reference();
    addEdge(f, { id: "e-modeler-gate", source: "modeler", target: "gate" });
    expect(issue(f, "gate-input")).toMatchObject({ severity: "error", nodeId: "gate", edgeId: "e-modeler-gate" });
  });

  it.each([
    ["write", { write: ["out/**"] }],
    ["shell", { shell: "allowlist" }],
    ["network", { network: "any" }],
    ["git", { git: "commit" }],
  ] as [string, Partial<Permissions>][])("judge-privileged when the judge's zone grants %s", (_name, perms) => {
    const f = reference();
    addZone(f, { id: "jailbreak", label: "Too open", permissions: perms });
    node(f, "jury").zone = "jailbreak";
    const r = validateFlow(f);
    expect(r.issues.find((i) => i.code === "judge-privileged")).toMatchObject({ severity: "error", nodeId: "jury" });
    expect(r.stats.blindJudges).toBe(0);
  });

  it("a judge in a read-only zone is fine", () => {
    const f = reference();
    addZone(f, { id: "readonly", label: "Read only", permissions: { mcpServers: ["blender"] } });
    node(f, "jury").zone = "readonly";
    expect(codes(f)).not.toContain("judge-privileged");
    expect(validateFlow(f).ok).toBe(true);
  });

  it("unknown-zone", () => {
    const f = reference();
    node(f, "modeler").zone = "nowhere";
    expect(issue(f, "unknown-zone")).toMatchObject({ severity: "error", nodeId: "modeler" });
  });

  it("unguarded-loop for a cycle of agents, but not for gate- or human-guarded loops", () => {
    const loop = parseFlow({
      id: "loop",
      name: "Loop",
      nodes: [
        { id: "brief", type: "brief", data: {} },
        { id: "a", type: "agent", data: { capabilities: ["read"] } },
        { id: "b", type: "agent", data: { capabilities: ["read"] } },
      ],
      edges: [
        { id: "e0", source: "brief", target: "a" },
        { id: "e1", source: "a", target: "b" },
        { id: "e2", source: "b", target: "a" },
      ],
    });
    const r = validateFlow(loop);
    expect(r.issues.find((i) => i.code === "unguarded-loop")).toMatchObject({ severity: "error" });
    expect(r.stats.loops).toBe(1);
    expect(findCycles(loop)[0].sort()).toEqual(["a", "b"]);

    // A human node inside the loop guards it.
    const guarded = parseFlow({
      id: "guarded",
      name: "Guarded",
      nodes: [
        { id: "brief", type: "brief", data: {} },
        { id: "a", type: "agent", data: { capabilities: ["read"] } },
        { id: "h", type: "human", data: {} },
      ],
      edges: [
        { id: "e0", source: "brief", target: "a" },
        { id: "e1", source: "a", target: "h" },
        { id: "e2", source: "h", target: "a", port: "revise", context: "verdict" },
      ],
    });
    expect(codes(guarded)).not.toContain("unguarded-loop");
    expect(validateFlow(guarded).ok).toBe(true);

    // The template's loop goes through a gate.
    const t = validateFlow(reference());
    expect(t.stats.loops).toBe(1);
    expect(t.issues.map((i) => i.code)).not.toContain("unguarded-loop");
  });

  it("unguarded self-loop", () => {
    const f = parseFlow({
      id: "self",
      name: "Self",
      nodes: [
        { id: "brief", type: "brief", data: {} },
        { id: "a", type: "agent", data: { capabilities: ["read"] } },
      ],
      edges: [
        { id: "e0", source: "brief", target: "a" },
        { id: "e1", source: "a", target: "a" },
      ],
    });
    expect(codes(f)).toContain("unguarded-loop");
  });

  it("unreachable nodes and no-entry", () => {
    const f = reference();
    addNode(f, { id: "x", type: "agent", data: { capabilities: ["read"] } });
    addNode(f, { id: "y", type: "agent", data: { capabilities: ["read"] } });
    addEdge(f, { id: "exy", source: "x", target: "y" });
    addEdge(f, { id: "eyx", source: "y", target: "x" });
    const unreachable = validateFlow(f).issues.filter((i) => i.code === "unreachable");
    expect(unreachable.map((i) => i.nodeId).sort()).toEqual(["x", "y"]);
    expect(unreachable[0].severity).toBe("warning");

    const closed = parseFlow({
      id: "closed",
      name: "Closed",
      nodes: [
        { id: "a", type: "agent", data: { capabilities: ["read"] } },
        { id: "h", type: "human", data: {} },
      ],
      edges: [
        { id: "e1", source: "a", target: "h" },
        { id: "e2", source: "h", target: "a", port: "revise", context: "verdict" },
      ],
    });
    expect(entryNodes(closed)).toEqual([]);
    expect(codes(closed)).toContain("no-entry");
    expect(codes(closed)).toContain("no-brief");
  });

  it("no-anchor is a warning", () => {
    const f = reference();
    delete node(f, "jury", "judge").data.anchor;
    expect(issue(f, "no-anchor")).toMatchObject({ severity: "warning", nodeId: "jury" });
    expect(validateFlow(f).ok).toBe(true);
  });

  it("single-judge is an info", () => {
    const f = reference();
    node(f, "jury", "judge").data.panel = 1;
    expect(issue(f, "single-judge")).toMatchObject({ severity: "info", nodeId: "jury" });
  });

  it("threshold-above-anchor", () => {
    const f = reference();
    node(f, "gate", "gate").data.threshold = 9;
    expect(issue(f, "threshold-above-anchor")).toMatchObject({ severity: "warning", nodeId: "gate" });
    node(f, "gate", "gate").data.threshold = 8.8;
    expect(codes(f)).not.toContain("threshold-above-anchor");
  });

  it("gate-no-retry and gate-no-escalate", () => {
    const f = reference();
    removeEdge(f, "e-gate-retry");
    expect(issue(f, "gate-no-retry")).toMatchObject({ severity: "warning", nodeId: "gate" });
    expect(codes(f)).not.toContain("gate-no-escalate");

    const g = reference();
    removeEdge(g, "e-gate-escalate");
    expect(issue(g, "gate-no-escalate")).toMatchObject({ severity: "warning", nodeId: "gate" });
    expect(codes(g)).not.toContain("gate-no-retry");
  });

  it("write-without-zone, shell-without-zone and web-without-zone", () => {
    const f = reference();
    const m = node(f, "modeler", "agent");
    m.zone = undefined;
    m.data.capabilities = ["read", "write", "shell", "web"];
    m.data.mcpServers = [];
    const c = codes(f);
    expect(c).toContain("write-without-zone");
    expect(c).toContain("shell-without-zone");
    expect(c).toContain("web-without-zone");
    expect(issue(f, "write-without-zone")!.severity).toBe("warning");
  });

  it("mcp-not-allowed unless the zone lists the server or *", () => {
    const f = reference();
    node(f, "modeler", "agent").data.mcpServers = ["blender", "github"];
    const hits = validateFlow(f).issues.filter((i) => i.code === "mcp-not-allowed");
    expect(hits).toHaveLength(1);
    expect(hits[0].message).toContain("github");

    f.zones[0].permissions.mcpServers = ["*"];
    expect(codes(f)).not.toContain("mcp-not-allowed");
  });

  it("zone-wide-open only when push + any shell + any network", () => {
    const f = reference();
    Object.assign(f.zones[0].permissions, { git: "push", shell: "any", network: "any" });
    expect(issue(f, "zone-wide-open")).toMatchObject({ severity: "warning", zoneId: "studio" });
    f.zones[0].permissions.network = "allowlist";
    expect(codes(f)).not.toContain("zone-wide-open");
  });

  it("feedback-context on retry and revise wires carrying full context", () => {
    const f = reference();
    edge(f, "e-gate-retry").context = "full";
    edge(f, "e-director-revise").context = "full";
    const hits = validateFlow(f).issues.filter((i) => i.code === "feedback-context");
    expect(hits.map((h) => h.edgeId).sort()).toEqual(["e-director-revise", "e-gate-retry"]);
    expect(hits.every((h) => h.severity === "warning")).toBe(true);
  });

  it("judge rubric problems: duplicate criterion and all-zero weights", () => {
    const f = reference();
    const j = node(f, "jury", "judge");
    j.data.rubric.push({ ...j.data.rubric[0] });
    for (const c of j.data.rubric) c.weight = 0;
    const c = codes(f);
    expect(c).toContain("duplicate-criterion");
    expect(c).toContain("zero-weights");
  });

  it("sorts issues errors first and counts severities", () => {
    const f = reference();
    edge(f, "e-renders-jury").context = "full"; // error
    edge(f, "e-gate-retry").context = "full"; // warning
    node(f, "jury", "judge").data.panel = 1; // info
    const r = validateFlow(f);
    const sev = r.issues.map((i) => i.severity);
    expect(sev).toEqual([...sev].sort((a, b) => ["error", "warning", "info"].indexOf(a) - ["error", "warning", "info"].indexOf(b)));
    expect(r.errors).toBe(sev.filter((s) => s === "error").length);
    expect(r.warnings).toBe(sev.filter((s) => s === "warning").length);
    expect(r.infos).toBe(sev.filter((s) => s === "info").length);
  });
});


describe("sensitive evidence globs", () => {
  it("flags over-broad and secret-adjacent globs with a warning", () => {
    const f = reference();
    const art = node(f, "renders", "artifact");
    art.data.paths = ["**/*", ".env*", "node_modules/**", "certs/*.pem", "secrets/id_rsa.key"];
    const hits = validateFlow(f).issues.filter((i) => i.code === "sensitive-evidence-glob");
    expect(hits).toHaveLength(5);
    expect(hits.every((i) => i.severity === "warning" && i.nodeId === "renders")).toBe(true);
    expect(hits[0].message).toMatch(/captures the entire repository/);
    expect(hits[1].message).toMatch(/environment files/);
    expect(hits[2].message).toMatch(/dependencies/);
    expect(hits[3].message).toMatch(/private key/);
    expect(hits[3].hint).toMatch(/Narrow the glob/);
  });

  it("stays quiet for ordinary artifact globs", () => {
    const f = reference();
    const art = node(f, "renders", "artifact");
    art.data.paths = ["renders/current/*.png", "docs/report.md", "exports/batch/*"];
    expect(validateFlow(f).issues.filter((i) => i.code === "sensitive-evidence-glob")).toEqual([]);
  });

  it("normalises backslashes and leading ./", () => {
    const f = reference();
    const art = node(f, "renders", "artifact");
    art.data.paths = [".\\src\\**\\*"];
    expect(validateFlow(f).issues.filter((i) => i.code === "sensitive-evidence-glob")).toHaveLength(0);
    art.data.paths = [".\\**\\*", "src\\**\\*.key"];
    expect(validateFlow(f).issues.filter((i) => i.code === "sensitive-evidence-glob")).toHaveLength(2);
  });
});
