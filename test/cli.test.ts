import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Conductor } from "../src/core/conductor.js";
import { Store } from "../src/core/store.js";
import { REPO_ROOT, allScores, node, reference, rmrf, tmpProject, writeRenders } from "./helpers.js";

const SERVER = path.join(REPO_ROOT, "dist", "server.js");
const dirs: string[] = [];

function cli(args: string[], cwd: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1" };
  delete env.ZHANN_PROJECT_DIR;
  delete env.ZHANN_APP_HTML;
  const r = spawnSync(process.execPath, [SERVER, ...args], { cwd, env, encoding: "utf8", timeout: 20000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

beforeAll(() => {
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts", "build-server.mjs")], { cwd: REPO_ROOT, encoding: "utf8", timeout: 60000 });
  if (r.status !== 0) throw new Error(`build failed:\n${r.stdout}\n${r.stderr}`);
}, 60000);
afterAll(() => dirs.forEach(rmrf));

function project() {
  const d = tmpProject("zhann-cli-");
  dirs.push(d);
  return d;
}

describe("zhann CLI (dist/server.js)", () => {
  it("is an executable node script", () => {
    expect(fs.readFileSync(SERVER, "utf8").startsWith("#!/usr/bin/env node")).toBe(true);
    if (process.platform !== "win32") {
      expect(fs.statSync(SERVER).mode & 0o111).not.toBe(0);
    }
  });

  it("--version and -v print the version", () => {
    const dir = project();
    expect(cli(["--version"], dir)).toMatchObject({ code: 0, stdout: "1.7.0\n" });
    expect(cli(["-v"], dir).stdout.trim()).toBe("1.7.0");
  });

  it("--help prints usage", () => {
    const r = cli(["--help"], project());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Usage");
    expect(r.stdout).toContain("zhann compile <flow>");
    expect(r.stdout).toContain("zhann diff <runId> <vA> <vB>");
    expect(r.stdout).toContain("ZHANN_JUDGE_CMD");
    expect(r.stdout).not.toContain("\x1b["); // no colour when not a TTY
  });

  it("templates --json lists the built-in templates", () => {
    const r = cli(["templates", "--json"], project());
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).map((t: { id: string }) => t.id)).toEqual([
      "reference-to-3d",
      "code-change-review",
      "pr-security-audit",
      "ui-design-to-code",
      "ui-visual-qa",
      "citation-gated-research",
      "series-audit",
      "research-fact-check",
    ]);
  });

  it("init creates a flow, validate passes, compile --write writes Claude files", () => {
    const dir = project();
    const init = cli(["init"], dir);
    expect(init.code).toBe(0);
    expect(init.stdout).toContain("created");
    expect(fs.existsSync(path.join(dir, ".zhann/flows/reference-to-3d.zhann.json"))).toBe(true);

    const v = cli(["validate", "reference-to-3d"], dir);
    expect(v.code).toBe(0);
    expect(v.stdout).toContain("valid");
    expect(v.stdout).toContain("0 error(s)");

    const preview = cli(["compile", "reference-to-3d", "--target", "claude"], dir);
    expect(preview.code).toBe(0);
    expect(preview.stdout).toContain("would create");
    expect(fs.existsSync(path.join(dir, ".claude"))).toBe(false);

    const c = cli(["compile", "reference-to-3d", "--target", "claude", "--write"], dir);
    expect(c.code).toBe(0);
    expect(fs.readFileSync(path.join(dir, ".claude/agents/reference-to-3d-modeler.md"), "utf8")).toContain("name: reference-to-3d-modeler");
    expect(fs.existsSync(path.join(dir, ".claude/agents/reference-to-3d-jury.md"))).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, ".mcp.json"), "utf8")).mcpServers.zhann).toBeTruthy();

    const again = cli(["compile", "reference-to-3d", "--target", "claude", "--write", "--json"], dir);
    expect(JSON.parse(again.stdout)[0].written.every((w: { action: string }) => w.action === "unchanged")).toBe(true);
  });

  it("compile --target cline writes a workspace rule and a manual MCP snippet", () => {
    const dir = project();
    expect(cli(["init"], dir).code).toBe(0);
    const result = cli(["compile", "reference-to-3d", "--target", "cline", "--write"], dir);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("ZHANN_JUDGE_CMD");
    expect(fs.existsSync(path.join(dir, ".clinerules/zhann-reference-to-3d.md"))).toBe(true);
    expect(fs.existsSync(path.join(dir, ".zhann/out/cline/mcp.json"))).toBe(true);
  });

  it("compile --target aider previews and writes a blind-jury playbook", () => {
    const dir = project();
    expect(cli(["init"], dir).code).toBe(0);
    const args = ["compile", "reference-to-3d", "--target", "aider"];
    const conventions = path.join(dir, "CONVENTIONS.md");
    const preview = cli(args, dir);
    expect(preview.code).toBe(0);
    expect(preview.stdout).toContain("CONVENTIONS.md");
    expect(fs.existsSync(conventions)).toBe(false);

    const result = cli([...args, "--write"], dir);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("ZHANN_JUDGE_CMD");
    const playbook = fs.readFileSync(conventions, "utf8");
    expect(playbook).toContain("<!-- zhann:flow:reference-to-3d start -->");
    expect(playbook).toContain("zhann_run_judges");
  });

  it("compile --target copilot writes instructions and .vscode/mcp.json", () => {
    const dir = project();
    expect(cli(["init"], dir).code).toBe(0);
    const result = cli(["compile", "reference-to-3d", "--target", "copilot", "--write"], dir);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("ZHANN_JUDGE_CMD");
    const instructionsFile = path.join(dir, ".github/instructions/zhann-reference-to-3d.instructions.md");
    expect(fs.existsSync(instructionsFile)).toBe(true);
    expect(fs.readFileSync(instructionsFile, "utf8").startsWith("---\n")).toBe(true);
    expect(fs.existsSync(path.join(dir, ".vscode/mcp.json"))).toBe(true);
  });

  it("mermaid command exports flowchart to stdout and --out file", () => {
    const dir = project();
    expect(cli(["init"], dir).code).toBe(0);
    const res = cli(["mermaid", "reference-to-3d", "--lr", "--fence"], dir);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("```mermaid\nflowchart LR");
    expect(res.stdout).toContain("subgraph z_");

    const outRes = cli(["mermaid", "reference-to-3d", "--out", "docs/flow.mmd"], dir);
    expect(outRes.code).toBe(0);
    expect(fs.readFileSync(path.join(dir, "docs/flow.mmd"), "utf8")).toContain("flowchart TD");
  });

  it("init honours --template, --project and --json", () => {
    const dir = project();
    const other = project();
    const r = cli(["init", "review", "--template", "code-change-review", "--project", dir, "--json"], other);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ id: "review", file: path.join(".zhann", "flows", "review.zhann.json") });
    expect(fs.existsSync(path.join(dir, ".zhann/flows/review.zhann.json"))).toBe(true);
    expect(fs.existsSync(path.join(other, ".zhann"))).toBe(false);
  });

  it("validate exits 2 for a flow file with lint errors or schema errors", () => {
    const dir = project();
    cli(["init"], dir);
    const flow = JSON.parse(fs.readFileSync(path.join(dir, ".zhann/flows/reference-to-3d.zhann.json"), "utf8"));
    flow.edges.find((e: { id: string }) => e.id === "e-renders-jury").context = "full";
    fs.writeFileSync(path.join(dir, "leaky.json"), JSON.stringify(flow));
    const leaky = cli(["validate", "leaky.json"], dir);
    expect(leaky.code).toBe(2);
    expect(leaky.stdout).toContain("invalid");
    expect(leaky.stdout).toMatch(/can see more than the evidence/);

    fs.writeFileSync(path.join(dir, "broken.json"), JSON.stringify({ id: "Not Valid", nodes: [] }));
    const broken = cli(["validate", "broken.json", "--json"], dir);
    expect(broken.code).toBe(2);
    const report = JSON.parse(broken.stdout);
    expect(report.ok).toBe(false);
    expect(report.issues[0].code).toBe("schema");
  });

  it("fails cleanly on unknown commands, flows and targets", () => {
    const dir = project();
    expect(cli(["frobnicate"], dir).code).toBe(1);
    const missing = cli(["validate", "nope"], dir);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toMatch(/not found/);
    cli(["init"], dir);
    const bad = cli(["compile", "reference-to-3d", "--target", "vim"], dir);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('Unknown target "vim"');
  });

  it("runs and run report on stored runs", () => {
    const dir = project();
    expect(cli(["runs"], dir).stdout.trim()).toBe("No runs yet.");
    expect(cli(["runs", "--json"], dir).stdout.trim()).toBe("[]");
    expect(cli(["run"], dir).code).toBe(1);
  });

  it("diff compares scored versions by criterion, panelist and recorded file hash without restoring anything", () => {
    const dir = project();
    const store = new Store(dir);
    const conductor = new Conductor(store);
    const { id } = conductor.start(reference()).run;
    function submit(values: number[]) {
      const hash = conductor.submitWork(id, "modeler", {}).run.versions.at(-1)!.hash;
      values.forEach((value, i) => {
        const scores = allScores(value);
        if (i === 0) {
          scores.materials -= 1;
          scores.detail += 1;
        }
        conductor.submitVerdict(id, "jury", hash, { scores });
      });
    }

    writeRenders(dir, "first", ["hero", "side", "top", "close", "old"]);
    submit([8.4, 8.6, 7]);
    const renders = path.join(dir, "renders/current");
    fs.unlinkSync(path.join(renders, "old.png"));
    writeRenders(dir, "second", ["hero", "new"]);
    submit([7.3, 7.1, 7.5]);
    const original = store.loadRun(id);
    const hero = "renders/current/hero.png";
    const snapshot = `.zhann/runs/${id}/v1/renders__current__hero.png`;
    const [fromSha256, toSha256] = original.versions.map((v) => v.files.find((f) => f.path === hero)!.sha256);

    const text = cli(["diff", id, "v1", "v2"], dir);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("8.4 → 7.3 (-1.1)");
    expect(text.stdout).toContain("materials: 7.4 → 7.1 (-0.3)");
    expect(text.stdout).toContain("Judge 3: 7 → 7.5 (+0.5)");
    expect(text.stdout).toMatch(/modified +renders\/current\/hero\.png/);
    expect(text.stdout).toContain("Best: v1");
    expect(text.stdout).toContain(`${snapshot} → ${hero}`);

    const json = cli(["diff", id, "1", "2", "--json", "--project", dir], project());
    expect(json.code).toBe(0);
    const diff = JSON.parse(json.stdout);
    expect(diff).toMatchObject({ runId: id, from: 1, to: 2, bestVersion: 1, score: { from: 8.4, to: 7.3, delta: -1.1 } });
    expect(diff.criteria.materials).toEqual({ from: 7.4, to: 7.1, delta: -0.3 });
    expect(diff.judges[0]).toMatchObject({ judge: 1, criteria: { materials: { from: 7.4, to: 6.3, delta: -1.1 } } });
    expect(diff.files).toEqual([
      expect.objectContaining({ path: "renders/current/close.png", status: "unchanged" }),
      { path: hero, status: "modified", fromSha256, toSha256 },
      expect.objectContaining({ path: "renders/current/new.png", status: "added", fromSha256: null }),
      expect.objectContaining({ path: "renders/current/old.png", status: "removed", toSha256: null }),
      expect.objectContaining({ path: "renders/current/side.png", status: "unchanged" }),
      expect.objectContaining({ path: "renders/current/top.png", status: "unchanged" }),
    ]);
    expect(diff.restore).toContainEqual({ snapshot, path: hero });
    expect(store.loadRun(id)).toEqual(original);
    expect(fs.readFileSync(path.join(dir, hero), "utf8")).toBe("png:second:hero");
  });

  it("diff distinguishes zero from a missing score and does not suggest restoring unsaved snapshots", () => {
    const dir = project();
    const conductor = new Conductor(new Store(dir));
    const flow = reference();
    node(flow, "renders", "artifact").data.snapshot = false;
    node(flow, "jury", "judge").data.panel = 1;
    const { id } = conductor.start(flow).run;
    writeRenders(dir, "first");
    const hash = conductor.submitWork(id, "modeler", {}).run.versions[0].hash;
    const r = cli(["diff", id, "v1", "v1", "--json"], dir);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({
      score: { from: null, to: null, delta: null }, judges: [], criteria: {}, bestVersion: null, restore: [],
    });

    conductor.submitVerdict(id, "jury", hash, { scores: allScores(0) });
    writeRenders(dir, "second");
    conductor.submitWork(id, "modeler", {});
    const pending = JSON.parse(cli(["diff", id, "v2", "v1", "--json"], dir).stdout);
    expect(pending.score).toEqual({ from: null, to: 0, delta: null });
    expect(pending.judges[0].criteria.detail).toEqual(pending.score);
    expect(pending.restore[0].snapshot).toBeNull();
    expect(cli(["diff", id, "v1", "v2"], dir).stdout).toContain("No snapshots saved for v1");
  });

  it("diff reports missing, malformed and unknown versions", () => {
    const dir = project();
    const { id } = new Conductor(new Store(dir)).start(reference()).run;
    expect(cli(["diff", id, "v1"], dir)).toMatchObject({ code: 1, stderr: expect.stringContaining("zhann diff") });
    expect(cli(["diff", id, "v1x", "v2"], dir)).toMatchObject({ code: 1, stderr: expect.stringContaining("v1x") });
    expect(cli(["diff", id, "v1", "v2"], dir)).toMatchObject({ code: 1, stderr: expect.stringContaining("v1 not found") });
  });
});
