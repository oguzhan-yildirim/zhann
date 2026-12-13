import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT, rmrf, tmpProject } from "./helpers.js";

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
    expect(cli(["--version"], dir)).toMatchObject({ code: 0, stdout: "1.1.1\n" });
    expect(cli(["-v"], dir).stdout.trim()).toBe("1.1.1");
  });

  it("--help prints usage", () => {
    const r = cli(["--help"], project());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Usage");
    expect(r.stdout).toContain("zhann compile <flow>");
    expect(r.stdout).toContain("ZHANN_JUDGE_CMD");
    expect(r.stdout).not.toContain("\x1b["); // no colour when not a TTY
  });

  it("templates --json lists the four templates", () => {
    const r = cli(["templates", "--json"], project());
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).map((t: { id: string }) => t.id)).toEqual(["reference-to-3d", "code-change-review", "series-audit", "research-fact-check"]);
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
});
