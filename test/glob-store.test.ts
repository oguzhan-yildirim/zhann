import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { globToRegExp, isInside, resolveGlob } from "../src/core/glob.js";
import { Store, safeId } from "../src/core/store.js";
import { ConductorError } from "../src/core/conductor.js";
import { Ops } from "../src/server/ops.js";
import type { RunState } from "../src/shared/run.js";
import { reference, rmrf, tmpProject } from "./helpers.js";

const dirs: string[] = [];
afterAll(() => dirs.forEach(rmrf));
function project() {
  const d = tmpProject("zhann-gs-");
  dirs.push(d);
  return d;
}
function touch(root: string, rel: string, content = rel) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

describe("globToRegExp", () => {
  it("* stays inside one segment", () => {
    const re = globToRegExp("renders/*.png");
    expect(re.test("renders/a.png")).toBe(true);
    expect(re.test("renders/sub/a.png")).toBe(false);
    expect(re.test("renders/a.jpg")).toBe(false);
  });

  it("** crosses segments, including zero of them", () => {
    const re = globToRegExp("**/*.png");
    expect(re.test("a.png")).toBe(true);
    expect(re.test("x/y/z/a.png")).toBe(true);
    const tail = globToRegExp("src/**");
    expect(tail.test("src/a/b.ts")).toBe(true);
    expect(tail.test("srcx/a.ts")).toBe(false);
    const mid = globToRegExp("a/**/b.txt");
    expect(mid.test("a/b.txt")).toBe(true);
    expect(mid.test("a/x/y/b.txt")).toBe(true);
  });

  it("? matches exactly one non-slash character", () => {
    const re = globToRegExp("v?.txt");
    expect(re.test("v1.txt")).toBe(true);
    expect(re.test("v12.txt")).toBe(false);
    expect(re.test("v/.txt")).toBe(false);
  });

  it("braces are alternatives", () => {
    const re = globToRegExp("img/*.{png,jpg}");
    expect(re.test("img/a.png")).toBe(true);
    expect(re.test("img/a.jpg")).toBe(true);
    expect(re.test("img/a.gif")).toBe(false);
  });

  it("regex metacharacters are literal", () => {
    const re = globToRegExp("a.(b)+[c].txt");
    expect(re.test("a.(b)+[c].txt")).toBe(true);
    expect(re.test("aX(b)+[c].txt")).toBe(false);
    expect(globToRegExp("a.png").test("aXpng")).toBe(false);
  });
});

describe("resolveGlob", () => {
  const root = project();
  touch(root, "renders/current/a.png");
  touch(root, "renders/current/b.png");
  touch(root, "renders/current/notes.txt");
  touch(root, "renders/old/c.png");
  touch(root, "node_modules/pkg/x.png");
  touch(root, ".git/objects/y.png");
  touch(root, ".zhann/runs/r1/v1/z.png");
  touch(root, "deep/.zhann/q.png");
  const outside = project();
  touch(outside, "secret.png");

  it("matches within the static prefix, sorted", () => {
    expect(resolveGlob(root, "renders/current/*.png")).toEqual(["renders/current/a.png", "renders/current/b.png"]);
    expect(resolveGlob(root, "./renders/**/*.png")).toEqual(["renders/current/a.png", "renders/current/b.png", "renders/old/c.png"]);
  });

  it("ignores node_modules, .git and .zhann at any depth", () => {
    expect(resolveGlob(root, "**/*.png")).toEqual(["renders/current/a.png", "renders/current/b.png", "renders/old/c.png"]);
  });

  it("resolves a static file path and returns [] for missing prefixes", () => {
    expect(resolveGlob(root, "renders/current/notes.txt")).toEqual(["renders/current/notes.txt"]);
    expect(resolveGlob(root, "nothing/here/*.png")).toEqual([]);
  });

  it("never escapes the root", () => {
    const rel = path.relative(root, path.join(outside, "secret.png")).split(path.sep).join("/");
    expect(resolveGlob(root, rel)).toEqual([]);
    expect(resolveGlob(root, "../*")).toEqual([]);
    expect(resolveGlob(root, "renders/../../x")).toEqual([]);
    expect(resolveGlob(root, path.join(outside, "*.png"))).toEqual([]);
    expect(resolveGlob(root, "/etc/*")).toEqual([]);
    expect(resolveGlob(root, "..\\*")).toEqual([]);
  });

  it("respects the result limit", () => {
    expect(resolveGlob(root, "**/*.png", 2)).toHaveLength(2);
  });

  it("isInside", () => {
    expect(isInside(root, root)).toBe(true);
    expect(isInside(root, path.join(root, "a/b"))).toBe(true);
    expect(isInside(root, path.join(root, "..", "x"))).toBe(false);
    expect(isInside(root, `${root}-sibling/file`)).toBe(false);
  });
});

describe("Store", () => {
  it("saves, lists, loads and deletes flows", () => {
    const store = new Store(project());
    expect(store.listFlows()).toEqual([]);
    const file = store.saveFlow(reference());
    expect(file).toBe(path.join(store.root, "flows", "reference-to-3d.zhann.json"));
    const listed = store.listFlows();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: "reference-to-3d", nodes: 6, file: path.join(".zhann", "flows", "reference-to-3d.zhann.json") });
    expect(listed[0].updatedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const loaded = store.loadFlow("reference-to-3d");
    expect(loaded.nodes.map((n) => n.id)).toEqual(reference().nodes.map((n) => n.id));
    expect(loaded.meta.updatedAt).toBe(listed[0].updatedAt);
    // No temp files left behind by the atomic write.
    expect(fs.readdirSync(store.flowsDir)).toEqual(["reference-to-3d.zhann.json"]);

    expect(store.deleteFlow("reference-to-3d")).toBe(true);
    expect(store.deleteFlow("reference-to-3d")).toBe(false);
    expect(() => store.loadFlow("reference-to-3d")).toThrow(/not found/);
  });

  it("skips unreadable flow files in listings and reports them on load", () => {
    const store = new Store(project());
    store.saveFlow(reference());
    fs.writeFileSync(path.join(store.flowsDir, "broken.zhann.json"), "{ nope");
    fs.writeFileSync(path.join(store.flowsDir, "invalid.zhann.json"), JSON.stringify({ id: "invalid", name: "x", nodes: "no", edges: [] }));
    fs.writeFileSync(path.join(store.flowsDir, "readme.txt"), "ignored");
    expect(store.listFlows().map((f) => f.id)).toEqual(["reference-to-3d"]);
    expect(() => store.loadFlow("invalid")).toThrow(/is invalid/);
  });

  it("sanitises ids so flow files stay inside .zhann/flows", () => {
    const store = new Store(project());
    expect(safeId("../../evil")).toBe("evil");
    expect(safeId("My Flow!")).toBe("my-flow-");
    expect(() => safeId("///")).toThrow(/Invalid id/);
    expect(isInside(store.flowsDir, store.flowFile("../../../etc/passwd"))).toBe(true);
    expect(isInside(store.runsDir, store.runDir("../../x"))).toBe(true);
  });

  it("saves, loads and lists runs newest first", () => {
    const store = new Store(project());
    const mk = (id: string, updatedAt: string, score?: number): RunState => ({
      id,
      flowId: "f",
      flowName: "F",
      status: "running",
      cursor: null,
      iteration: score === undefined ? 0 : 1,
      versions:
        score === undefined
          ? []
          : [{ n: 1, nodeId: "a", hash: "h", files: [], summary: "", createdAt: updatedAt, score, verdicts: [], flags: ["best"] }],
      bestVersion: score === undefined ? null : 1,
      pendingFeedback: null,
      pendingVerdicts: [],
      startedAt: updatedAt,
      updatedAt,
      events: [],
    });
    store.saveRun(mk("r-old", "2026-01-01T00:00:00.000Z"));
    store.saveRun(mk("r-new", "2026-02-01T00:00:00.000Z", 7.5));
    fs.mkdirSync(path.join(store.runsDir, "empty-dir"));
    expect(store.loadRun("r-new").versions[0].score).toBe(7.5);
    expect(() => store.loadRun("r-missing")).toThrow(/not found/);
    const runs = store.listRuns();
    expect(runs.map((r) => r.id)).toEqual(["r-new", "r-old"]);
    expect(runs[0]).toMatchObject({ bestScore: 7.5, bestVersion: 1, versions: 1 });
    expect(runs[1].bestScore).toBeUndefined();
    expect(store.listRuns(1)).toHaveLength(1);
  });
});

describe("Ops flows", () => {
  it("createFlow suffixes ids to stay unique", () => {
    const ops = new Ops(project());
    expect(ops.createFlow({ template: "reference-to-3d" }).flow.id).toBe("reference-to-3d");
    expect(ops.createFlow({ template: "reference-to-3d" }).flow.id).toBe("reference-to-3d-2");
    const third = ops.createFlow({ template: "reference-to-3d" });
    expect(third.flow.id).toBe("reference-to-3d-3");
    expect(third.validation.ok).toBe(true);
    expect(third.file).toBe(path.join(".zhann", "flows", "reference-to-3d-3.zhann.json"));
    expect(ops.store.listFlows()).toHaveLength(3);
  });

  it("createFlow derives ids from names and supports blank flows", () => {
    const ops = new Ops(project());
    const a = ops.createFlow({ name: "My Flow" });
    expect(a.flow).toMatchObject({ id: "my-flow", name: "My Flow", nodes: [] });
    expect(ops.createFlow({}).flow.id).toBe("untitled");
    expect(ops.createFlow({}).flow.id).toBe("untitled-2");
    expect(ops.createFlow({ template: "series-audit", id: "batch", name: "Batch" }).flow).toMatchObject({ id: "batch", name: "Batch" });
    expect(() => ops.createFlow({ template: "nope" })).toThrow(/Unknown template/);
  });

  it("saveFlow rejects schema errors with a code; validate reports them as issues", () => {
    const ops = new Ops(project());
    let err: unknown;
    try {
      ops.saveFlow({ id: "x" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConductorError);
    expect((err as ConductorError).code).toBe("invalid-schema");
    const r = ops.validate({ id: "x" });
    expect(r.ok).toBe(false);
    expect(r.issues.every((i) => i.code === "schema" && i.severity === "error")).toBe(true);
    expect(ops.validate(reference()).ok).toBe(true);
  });

  it("state reports flows, templates, capabilities and validation", () => {
    const ops = new Ops(project());
    expect(ops.state()).toMatchObject({ flows: [], flow: null, validation: null, runs: [] });
    ops.createFlow({ template: "code-change-review" });
    const st = ops.state();
    expect(st.flow?.id).toBe("code-change-review");
    expect(st.validation?.ok).toBe(true);
    expect(st.templates).toHaveLength(8);
    expect(st.capabilities.map((c) => c.target)).toEqual(["claude", "codex", "cursor", "antigravity", "gemini", "cline", "copilot", "aider"]);
    expect(st.capabilities).toContainEqual(expect.objectContaining({ target: "aider", subagents: "runner" }));
    expect(ops.state("missing").flow).toBeNull();
  });
});
