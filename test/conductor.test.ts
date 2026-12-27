import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Conductor, ConductorError } from "../src/core/conductor.js";
import { feedbackText } from "../src/core/prompts.js";
import { getTemplate } from "../src/core/templates.js";
import { Store } from "../src/core/store.js";
import type { JudgePacket, RunState, StepPacket, WorkPacket } from "../src/shared/run.js";
import { parseFlow, type Flow } from "../src/shared/schema.js";
import { RUBRIC_IDS, allScores, edge, node, reference, removeEdge, rmrf, tmpProject, writeRenders } from "./helpers.js";

const dirs: string[] = [];
afterAll(() => dirs.forEach(rmrf));
afterEach(() => vi.unstubAllEnvs());

function setup() {
  const dir = tmpProject("zhann-cond-");
  dirs.push(dir);
  const store = new Store(dir);
  return { dir, store, c: new Conductor(store) };
}

function expectCode(fn: () => unknown, code: string) {
  let err: unknown;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  expect(err, `expected ConductorError ${code}`).toBeInstanceOf(ConductorError);
  expect((err as ConductorError).code).toBe(code);
  return err as ConductorError;
}

async function expectCodeAsync(p: Promise<unknown>, code: string) {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(ConductorError);
  expect((err as ConductorError).code).toBe(code);
}

function asWork(p: StepPacket): WorkPacket {
  expect(p.kind).toBe("work");
  return p as WorkPacket;
}
function asJudge(p: StepPacket): JudgePacket {
  expect(p.kind).toBe("judge");
  return p as JudgePacket;
}

/** Submit one verdict per value, each with all criteria at that value. */
function panel(c: Conductor, runId: string, hash: string, values: number[], fixes: string[][] = []) {
  let res: { run: RunState; packet: StepPacket } | undefined;
  values.forEach((v, i) => {
    res = c.submitVerdict(runId, "jury", hash, { scores: allScores(v), fixes: fixes[i] ?? [] });
  });
  return res!;
}

/** One full iteration: new renders, submit, judge. */
function iterate(c: Conductor, dir: string, runId: string, tag: string, values: number[], fixes: string[][] = []) {
  writeRenders(dir, tag);
  const j = asJudge(c.submitWork(runId, "modeler", { summary: `iteration ${tag}` }).packet);
  return panel(c, runId, j.versionHash, values, fixes);
}

describe("conductor: reference-to-3d full run", () => {
  const { dir, store, c } = setup();
  const flow = reference();
  const SECRET_SUMMARY = "WORKER-PRIVATE-SUMMARY: I cheated on the roof";
  let runId = "";
  let v1Hash = "";

  it("starts at the modeler with brief, permissions and expected evidence", () => {
    const { run, packet } = c.start(flow, "make it moodier");
    runId = run.id;
    expect(run.status).toBe("running");
    expect(run.cursor).toBe("modeler");
    expect(run.input).toBe("make it moodier");
    const w = asWork(packet);
    expect(w).toMatchObject({ nodeId: "modeler", role: "Senior 3D environment artist", model: "strong", zone: "studio", iteration: 1, feedback: null, context: "full" });
    expect(w.brief?.goal).toContain("hero asset");
    expect(w.brief?.references.map((r) => r.path)).toEqual(["concept/hero.png", "concept/schematic.jpg"]);
    expect(w.expectedEvidence).toEqual([
      { nodeId: "renders", paths: ["renders/current/*.png"], minFiles: 4, evidence: expect.stringContaining("Four renders"), kind: "image" },
    ]);
    expect(w.permissions.write).toEqual(["assets/**", "renders/**"]);
    expect(w.mcpServers).toEqual(["blender"]);
    expect(w.next).toContain(runId);
    // Persisted, including a frozen copy of the flow.
    expect(fs.existsSync(path.join(store.runDir(runId), "run.json"))).toBe(true);
    expect(store.loadRunFlow(runId).id).toBe("reference-to-3d");
    expect(c.next(runId)).toEqual(packet);
  });

  it("rejects work with fewer than four renders", () => {
    writeRenders(dir, "v1", ["hero", "top", "side"]);
    const err = expectCode(() => c.submitWork(runId, "modeler", { summary: SECRET_SUMMARY }), "missing-evidence");
    expect(err.message).toMatch(/at least 4 file\(s\).*found 3/);
    const run = store.loadRun(runId);
    expect(run.versions).toHaveLength(0);
    expect(run.events.at(-1)?.type).toBe("evidence.rejected");
  });

  it("rejects work from the wrong node", () => {
    expectCode(() => c.submitWork(runId, "jury", {}), "not-agent");
    expectCode(() => c.submitWork(runId, "ghost", {}), "not-agent");
  });

  it("accepts four renders and hands out a blind judge packet", () => {
    writeRenders(dir, "v1");
    const { run, packet } = c.submitWork(runId, "modeler", { summary: SECRET_SUMMARY });
    const j = asJudge(packet);
    v1Hash = j.versionHash;
    expect(j).toMatchObject({ nodeId: "jury", panel: 3, received: 0, version: 1 });
    expect(j.versionHash).toMatch(/^[0-9a-f]{16}$/);
    expect(j.evidence).toHaveLength(4);
    expect(j.rubric.map((r) => r.id)).toEqual([...RUBRIC_IDS]);
    for (const id of RUBRIC_IDS) expect(j.prompt).toContain(`\`${id}\``);
    expect(j.prompt).toContain("walkable rings around a central pillar");
    expect(j.prompt).toContain("8.8");
    expect(j.prompt).toContain("hero asset");
    expect(j.prompt).not.toContain(SECRET_SUMMARY);
    expect(j.prompt).not.toContain("WORKER-PRIVATE");
    expect(j.hostInstructions).toContain(j.versionHash);
    expect(run.versions[0].summary).toBe(SECRET_SUMMARY);
    expect(run.cursor).toBe("jury");
  });

  it("snapshots every evidence file under .zhann/runs/<id>/v1", () => {
    const run = store.loadRun(runId);
    const v1 = run.versions[0];
    expect(v1.files.map((f) => f.path)).toEqual(["renders/current/close.png", "renders/current/hero.png", "renders/current/side.png", "renders/current/top.png"]);
    for (const f of v1.files) {
      expect(f.snapshot).toBe(`.zhann/runs/${runId}/v1/${f.path.replace(/\//g, "__")}`);
      expect(fs.readFileSync(path.join(dir, f.snapshot!), "utf8")).toBe(fs.readFileSync(path.join(dir, f.path), "utf8"));
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    const judge = asJudge(c.next(runId));
    expect(judge.evidence.map((e) => e.path)).toEqual(v1.files.map((f) => f.snapshot));
  });

  it("rejects stale, incomplete and out-of-range verdicts", () => {
    expectCode(() => c.submitVerdict(runId, "jury", "0000000000000000", { scores: allScores(9) }), "stale-verdict");
    const { cleanliness: _drop, ...partial } = allScores(9);
    const err = expectCode(() => c.submitVerdict(runId, "jury", v1Hash, { scores: partial }), "bad-verdict");
    expect(err.message).toContain("cleanliness");
    expectCode(() => c.submitVerdict(runId, "jury", v1Hash, { scores: { ...allScores(9), detail: 11 } }), "bad-verdict");
    expectCode(() => c.submitVerdict(runId, "jury", v1Hash, {}), "bad-verdict");
    expectCode(() => c.submitVerdict(runId, "jury", v1Hash, { raw: "looks great, 9/10" }), "bad-verdict");
    expectCode(() => c.submitVerdict(runId, "gate", v1Hash, { scores: allScores(9) }), "not-judge");
    expectCode(() => c.submitWork(runId, "modeler", {}), "wrong-step");
    expect(store.loadRun(runId).pendingVerdicts).toHaveLength(0);
  });

  it("aggregates three verdicts by median and retries below the threshold", () => {
    const first = c.submitVerdict(runId, "jury", v1Hash, { scores: allScores(6), fixes: ["Fix the roof silhouette", "Darken the stone"] });
    expect(asJudge(first.packet).received).toBe(1);
    const second = c.submitVerdict(runId, "jury", v1Hash, { scores: allScores(7), fixes: ["  fix the ROOF   silhouette", "Remove z-fighting on the rings"] });
    expect(asJudge(second.packet).received).toBe(2);
    const { run, packet } = c.submitVerdict(runId, "jury", v1Hash, { scores: allScores(9), fixes: ["darken the stone"] });

    const v1 = run.versions[0];
    expect(v1.score).toBe(7); // median of 6, 7, 9 (the mean would be 7.33)
    expect(v1.spread).toBe(3);
    expect(v1.criteria).toEqual(allScores(7));
    expect(v1.verdicts.map((v) => v.total)).toEqual([6, 7, 9]);
    expect(v1.flags).toEqual(expect.arrayContaining(["disagreement", "best"]));
    expect(run.iteration).toBe(1);
    expect(run.bestVersion).toBe(1);

    const w = asWork(packet);
    expect(w.iteration).toBe(2);
    expect(w.feedback).toMatchObject({ source: "judge", iteration: 1, score: 7, threshold: 8.5 });
    expect(w.feedback!.fixes).toEqual(["Fix the roof silhouette", "Darken the stone", "Remove z-fighting on the rings"]);
    expect(w.feedback!.bestVersion).toEqual({ n: 1, score: 7, files: v1.files.map((f) => f.snapshot) });
    expect(w.feedback!.regression).toBeUndefined();
    expect(run.events.map((e) => e.type)).toEqual(expect.arrayContaining(["score.aggregated", "gate.retry"]));
  });

  it("rejects byte-identical resubmissions", () => {
    const err = expectCode(() => c.submitWork(runId, "modeler", {}), "unchanged-evidence");
    expect(err.message).toContain("version 1");
    expect(store.loadRun(runId).versions).toHaveLength(1);
  });

  it("detects a regression and tells the worker which version to restore", () => {
    const { run, packet } = iterate(c, dir, runId, "v2", [6, 6, 6]);
    expect(run.versions[1].score).toBe(6);
    expect(run.versions[1].flags).toContain("regression");
    expect(run.bestVersion).toBe(1);
    const w = asWork(packet);
    expect(w.feedback!.regression).toEqual({ from: 7, to: 6, restoreVersion: 1 });
    expect(w.feedback!.bestVersion?.n).toBe(1);
    expect(feedbackText(w.feedback)).toContain("Start from version 1");
    // The v1 snapshot still holds the v1 bytes even though the working files changed.
    const snap = run.versions[0].files.find((f) => f.path.endsWith("hero.png"))!.snapshot!;
    expect(fs.readFileSync(path.join(dir, snap), "utf8")).toBe("png:v1:hero");
    expect(fs.existsSync(path.join(store.runDir(runId), "v2"))).toBe(true);
  });

  it("rejects a resubmission of an older version's exact bytes", () => {
    writeRenders(dir, "v1"); // v2 is current; these are v1's bytes again
    const err = expectCode(() => c.submitWork(runId, "modeler", {}), "unchanged-evidence");
    expect(err.message).toContain("byte-for-byte version 1 again");
    const run = store.loadRun(runId);
    expect(run.versions).toHaveLength(2);
    expect(run.cursor).toBe("modeler");
    expect(run.events.at(-1)?.type).toBe("evidence.rejected");
  });

  it("escalates to the human node on a plateau", () => {
    // Window is 6: scores 7, 6, 7.1, 7.0, 7.1 are fewer than 6, so the loop keeps going...
    for (const [tag, v] of [["v3", 7.1], ["v4", 7.0], ["v5", 7.1]] as const) {
      const res = iterate(c, dir, runId, tag, [v, v, v]);
      expect(res.packet.kind).toBe("work");
      expect(res.run.versions.at(-1)!.flags).not.toContain("plateau");
    }
    // ...and at exactly 6 scores the best (7.1) has gained < 0.2 over the first score (7).
    const { run, packet } = iterate(c, dir, runId, "v6", [7.1, 7.1, 7.1], [["Raise the central pillar"]]);
    expect(packet.kind).toBe("human");
    expect(packet).toMatchObject({ nodeId: "director", bestVersion: 6 });
    expect(run.status).toBe("waiting_human");
    expect(run.cursor).toBe("director");
    expect(run.versions[5].flags).toContain("plateau");
    expect(run.bestVersion).toBe(6); // ties with v3 and v5 resolve to the latest
    expect(run.shippedVersion ?? null).toBeNull(); // nothing shipped while waiting
    expect(run.pendingFeedback?.plateau).toBe(true);
    expect(run.events.map((e) => e.type)).toEqual(expect.arrayContaining(["gate.plateau", "human.waiting"]));
  });

  it("blocks agents and judges while waiting for a human", () => {
    writeRenders(dir, "sneaky");
    expectCode(() => c.submitWork(runId, "modeler", {}), "waiting-human");
    expectCode(() => c.submitVerdict(runId, "jury", "x", { scores: allScores(10) }), "waiting-human");
    expectCode(() => c.decide(runId, "modeler", "approve"), "not-human");
    expect(c.next(runId).kind).toBe("human");
  });

  it("revise sends the work back to the modeler with the human's note", () => {
    const { run, packet } = c.decide(runId, "director", "revise", { note: "Make the pillar twice as tall" });
    expect(run.status).toBe("running");
    const w = asWork(packet);
    expect(w.nodeId).toBe("modeler");
    expect(w.feedback).toMatchObject({ source: "human", note: "Make the pillar twice as tall", fixes: ["Raise the central pillar"] });
    expect(w.feedback!.bestVersion?.n).toBe(6);
    expect(feedbackText(w.feedback)).toContain("A human reviewed");
    expectCode(() => c.decide(runId, "director", "approve"), "wrong-step");
  });

  it("approve finishes the run as passed and ships the chosen version, not the best one", () => {
    const res = iterate(c, dir, runId, "v7", [7.1, 7.1, 7.1]);
    expect(res.packet.kind).toBe("human"); // plateau again: best-before-window 7, best-in-window 7.1
    expect(res.run.bestVersion).toBe(7);
    const { run, packet } = c.decide(runId, "director", "approve", { version: 3 });
    const v3Files = run.versions[2].files.map((f) => f.snapshot);
    expect(packet).toMatchObject({ kind: "done", status: "passed", bestVersion: 7, shippedVersion: 3, shippedFiles: v3Files });
    expect(v3Files.every((f) => f?.startsWith(`.zhann/runs/${runId}/v3/`))).toBe(true);
    expect(run.shippedVersion).toBe(3);
    expect(run.bestVersion).toBe(7);
    expect(store.loadRun(runId).shippedVersion).toBe(3);
    expect(run.status).toBe("passed");
    expect(run.cursor).toBeNull();
    expect(run.finishedAt).toBeTruthy();
    expect(run.outcome).toContain("version 3");
    expect(run.versions[2].flags).toContain("human-approved");
    expect(run.versions.filter((v) => v.flags.includes("human-approved"))).toHaveLength(1);
    expectCode(() => c.submitWork(runId, "modeler", {}), "finished");
    expect(c.stop(runId).status).toBe("passed"); // stopping a finished run is a no-op
    expect(store.listRuns()[0]).toMatchObject({ id: runId, status: "passed", versions: 7, iteration: 7 });
  });
});

describe("conductor: other paths", () => {
  it("a passing score ends the run as passed when the gate has no pass wire", () => {
    const { dir, c } = setup();
    const { run } = c.start(reference());
    writeRenders(dir, "good");
    const j = asJudge(c.submitWork(run.id, "modeler", {}).packet);
    const res = panel(c, run.id, j.versionHash, [9, 8.5, 8.6]);
    expect(res.packet).toMatchObject({ kind: "done", status: "passed", bestVersion: 1, bestScore: 8.6, shippedVersion: 1 });
    expect((res.packet as { shippedFiles: string[] }).shippedFiles).toEqual(res.run.versions[0].files.map((f) => f.snapshot));
    expect((res.packet as { shippedFiles: string[] }).shippedFiles).toHaveLength(4);
    expect(res.run.shippedVersion).toBe(1);
    expect(res.run.versions[0].flags).toEqual(expect.arrayContaining(["passed", "best"]));
    expect(res.run.versions[0].flags).not.toContain("disagreement"); // spread 0.5
    expect(res.run.outcome).toContain("8.6");
  });

  it("exactly the threshold passes", () => {
    const { dir, c } = setup();
    const { run } = c.start(reference());
    writeRenders(dir, "edge");
    const j = asJudge(c.submitWork(run.id, "modeler", {}).packet);
    expect(panel(c, run.id, j.versionHash, [8.5, 8.5, 8.5]).run.status).toBe("passed");
  });

  it("exhausting maxIterations escalates to the human", () => {
    const { dir, c } = setup();
    const flow = reference();
    node(flow, "gate", "gate").data.maxIterations = 2;
    const { run } = c.start(flow);
    expect(iterate(c, dir, run.id, "a", [5, 5, 5]).packet.kind).toBe("work");
    const res = iterate(c, dir, run.id, "b", [6, 6, 6]);
    expect(res.packet.kind).toBe("human");
    expect(res.run.status).toBe("waiting_human");
    expect(res.run.events.map((e) => e.type)).toContain("gate.exhausted");
    expect(res.run.pendingFeedback?.bestVersion?.n).toBe(2);
  });

  it("exhausting maxIterations without an escalate wire stops the run and ships the best, not the last", () => {
    const { dir, c } = setup();
    const flow = reference();
    node(flow, "gate", "gate").data.maxIterations = 2;
    removeEdge(flow, "e-gate-escalate");
    const runId = c.start(flow).run.id;
    iterate(c, dir, runId, "a", [7, 7, 7]);
    const res = iterate(c, dir, runId, "b", [5, 5, 5]);
    expect(res.packet).toMatchObject({ kind: "done", status: "stopped", bestVersion: 1, bestScore: 7, shippedVersion: 1 });
    expect(res.run.shippedVersion).toBe(1);
    expect(res.run.outcome).toMatch(/Iteration limit/);
  });

  it("a failed score without a retry wire stops the run", () => {
    const { dir, c } = setup();
    const flow = reference();
    removeEdge(flow, "e-gate-retry");
    const res = iterate(c, dir, c.start(flow).run.id, "a", [5, 5, 5]);
    expect(res.run.status).toBe("stopped");
    expect(res.run.outcome).toMatch(/no retry path/);
  });

  it("parses fenced and prose JSON verdicts via raw", () => {
    const { dir, c } = setup();
    const { run } = c.start(reference());
    writeRenders(dir, "raw");
    const j = asJudge(c.submitWork(run.id, "modeler", {}).packet);
    const fenced = "Here is my review.\n```json\n" + JSON.stringify({ scores: allScores(8), fixes: ["Tighten the bevels"], notes: "solid" }) + "\n```\nThanks!";
    const prose = `I looked at every render. Verdict: ${JSON.stringify({ scores: allScores(9), fixes: ["Brighten the glass", 42] })} -- end.`;
    const strings = JSON.stringify({ scores: Object.fromEntries(RUBRIC_IDS.map((id) => [id, "8.5"])) });
    c.submitVerdict(run.id, "jury", j.versionHash, { raw: fenced });
    c.submitVerdict(run.id, "jury", j.versionHash, { raw: prose });
    const res = c.submitVerdict(run.id, "jury", j.versionHash, { raw: strings });
    const verdicts = res.run.versions[0].verdicts;
    expect(verdicts.map((v) => v.total)).toEqual([8, 9, 8.5]);
    expect(verdicts[0]).toMatchObject({ judge: 1, fixes: ["Tighten the bevels"], notes: "solid" });
    expect(verdicts[1].fixes).toEqual(["Brighten the glass"]); // non-strings dropped
    expect(res.run.status).toBe("passed");
  });

  it("runJudges runs each judge in a separate process via opts.command", async () => {
    const { dir, c } = setup();
    const toolDir = tmpProject("zhann-judge-");
    dirs.push(toolDir);
    const log = path.join(toolDir, "prompts.log");
    const script = path.join(toolDir, "judge.mjs");
    fs.writeFileSync(
      script,
      [
        "import fs from 'node:fs';",
        "let input = '';",
        "process.stdin.on('data', (d) => (input += d));",
        "process.stdin.on('end', () => {",
        "  fs.appendFileSync(process.argv[2], input + '\\n<<<END>>>\\n');",
        "  if (!input.includes('`silhouette`')) process.exit(3);",
        `  const ids = ${JSON.stringify(RUBRIC_IDS)};`,
        "  const scores = Object.fromEntries(ids.map((id) => [id, 9]));",
        "  process.stdout.write('After careful review:\\n```json\\n' + JSON.stringify({ scores, fixes: ['Polish the trim'], notes: 'ok' }) + '\\n```\\n');",
        "});",
      ].join("\n")
    );
    const command = `"${process.execPath}" "${script}" "${log}"`;

    const { run } = c.start(reference());
    await expectCodeAsync(c.runJudges(run.id, { command }), "wrong-step");
    writeRenders(dir, "auto");
    c.submitWork(run.id, "modeler", { summary: "TOP-SECRET-WORKER-SUMMARY" });
    const res = await c.runJudges(run.id, { command, timeoutMs: 15000 });
    expect(res.packet).toMatchObject({ kind: "done", status: "passed" });
    expect(res.run.versions[0].verdicts).toHaveLength(3);
    expect(res.run.versions[0].verdicts[0].fixes).toEqual(["Polish the trim"]);
    const prompts = fs.readFileSync(log, "utf8").split("<<<END>>>").filter((s) => s.trim());
    expect(prompts).toHaveLength(3);
    for (const p of prompts) expect(p).not.toContain("TOP-SECRET-WORKER-SUMMARY");
  });

  it("runJudges reports a failing or missing judge command", async () => {
    const { dir, c } = setup();
    const { run } = c.start(reference());
    writeRenders(dir, "x");
    c.submitWork(run.id, "modeler", {});
    await expectCodeAsync(c.runJudges(run.id, { command: `"${process.execPath}" -e "process.exit(4)"`, timeoutMs: 15000 }), "judge-failed");
    vi.stubEnv("ZHANN_JUDGE_CMD", "");
    await expectCodeAsync(c.runJudges(run.id), "no-judge-command");
    expect(c.load(run.id).run.pendingVerdicts).toHaveLength(0);
  });

  it("stop() ends the run and keeps the best version", () => {
    const { dir, c } = setup();
    const { run } = c.start(reference());
    iterate(c, dir, run.id, "a", [7, 7, 7]);
    iterate(c, dir, run.id, "b", [6, 6, 6]);
    const stopped = c.stop(run.id, "Out of time.");
    expect(stopped).toMatchObject({ status: "stopped", outcome: "Out of time.", bestVersion: 1, shippedVersion: 1, cursor: null });
    expect(c.next(run.id)).toMatchObject({ kind: "done", status: "stopped", bestVersion: 1, bestScore: 7, shippedVersion: 1 });
    expectCode(() => c.submitWork(run.id, "modeler", {}), "finished");
  });

  it("stopping before any version ships nothing", () => {
    const { c } = setup();
    const { run } = c.start(reference());
    expect(c.stop(run.id).shippedVersion ?? null).toBeNull();
    expect(c.next(run.id)).toMatchObject({ kind: "done", status: "stopped", bestVersion: null, shippedVersion: null, shippedFiles: [] });
  });

  it("an invalid flow cannot start", () => {
    const { c, store } = setup();
    const flow = reference();
    edge(flow, "e-renders-jury").context = "full";
    const err = expectCode(() => c.start(flow), "invalid-flow");
    expect(err.message).toMatch(/can see more than the evidence/);
    expect(store.listRuns()).toEqual([]);
  });

  it("uses explicit files only when the globs match nothing, and never outside the project", () => {
    const { dir, c } = setup();
    const flow: Flow = parseFlow({
      id: "explicit",
      name: "Explicit",
      zones: [{ id: "w", label: "W", permissions: { write: ["out/**"] } }],
      nodes: [
        { id: "brief", type: "brief", data: { goal: "Write it" } },
        { id: "writer", type: "agent", zone: "w", data: {} },
        { id: "doc", type: "artifact", data: { paths: ["out/*.md"], minFiles: 1, snapshot: false } },
        { id: "jury", type: "judge", data: { rubric: [{ id: "q", label: "Q" }], anchor: { label: "ref", score: 9 } } },
        { id: "gate", type: "gate", data: {} },
      ],
      edges: [
        { id: "e1", source: "brief", target: "writer" },
        { id: "e2", source: "writer", target: "doc" },
        { id: "e3", source: "doc", target: "jury", context: "artifact" },
        { id: "e4", source: "jury", target: "gate", context: "verdict" },
        { id: "e5", source: "gate", target: "writer", port: "retry", context: "verdict" },
      ],
    });
    const outside = tmpProject("zhann-outside-");
    dirs.push(outside);
    fs.writeFileSync(path.join(outside, "secret.txt"), "nope");
    fs.mkdirSync(path.join(dir, "elsewhere"));
    fs.writeFileSync(path.join(dir, "elsewhere", "draft.txt"), "draft");

    const { run } = c.start(flow);
    const rel = path.relative(dir, path.join(outside, "secret.txt"));
    expectCode(() => c.submitWork(run.id, "writer", { files: [rel, path.join(outside, "secret.txt")] }), "missing-evidence");
    const res = c.submitWork(run.id, "writer", { files: ["elsewhere/draft.txt", rel] });
    expect(res.run.versions[0].files.map((f) => f.path)).toEqual(["elsewhere/draft.txt"]);
    expect(res.run.versions[0].files[0].snapshot).toBeUndefined(); // snapshot: false
    expect(fs.existsSync(path.join(c.store.runDir(run.id), "v1"))).toBe(false);
  });

  it("an agent without an evidence node just moves on", () => {
    const { c } = setup();
    const flow = parseFlow({
      id: "plain",
      name: "Plain",
      nodes: [
        { id: "brief", type: "brief", data: { goal: "Say hi" } },
        { id: "a", type: "agent", data: { capabilities: ["read"] } },
        { id: "b", type: "agent", data: { capabilities: ["read"] } },
      ],
      edges: [
        { id: "e1", source: "brief", target: "a" },
        { id: "e2", source: "a", target: "b", context: "verdict" },
      ],
    });
    const { run, packet } = c.start(flow);
    expect(asWork(packet).expectedEvidence).toEqual([]);
    const second = asWork(c.submitWork(run.id, "a", { summary: "done" }).packet);
    expect(second.nodeId).toBe("b");
    expect(second.context).toBe("verdict");
    expect(c.submitWork(run.id, "b", {}).packet).toMatchObject({ kind: "done", status: "passed", outcome: "Flow complete." });
  });

  it("hard pass/fail criterion floor blocks passing on style points and keeps clean bestVersion", () => {
    const { dir, c } = setup();
    const flow = reference();
    const jury = flow.nodes.find((n) => n.id === "jury") as Extract<Flow["nodes"][number], { type: "judge" }>;
    jury.data.panel = 1;
    jury.data.rubric = jury.data.rubric.map((r) => (r.id === "cleanliness" ? { ...r, minScore: 8 } : r));

    const { run } = c.start(flow);
    // v1: clean version (8.0 everywhere — meets hard floor >= 8, below 8.5 threshold)
    writeRenders(dir, "v1-clean");
    const j1 = c.submitWork(run.id, "modeler", {});
    const v1Hash = j1.run.versions[0].hash;
    const r1 = c.submitVerdict(run.id, "jury", v1Hash, {
      scores: { silhouette: 8, materials: 8, lighting: 8, detail: 8, cleanliness: 8 },
      fixes: ["Polish silhouette"],
    });
    expect(r1.run.bestVersion).toBe(1);
    expect(r1.run.versions[0].flags).not.toContain("hard-fail");

    // v2: high weighted total (9.15 >= 8.5!) BUT cleanliness = 5.0 < minScore 8 -> BLOCKED
    writeRenders(dir, "v2-hardfail");
    const j2 = c.submitWork(run.id, "modeler", {});
    const v2Hash = j2.run.versions[1].hash;
    const r2 = c.submitVerdict(run.id, "jury", v2Hash, {
      scores: { silhouette: 10, materials: 10, lighting: 10, detail: 9.5, cleanliness: 5 },
      fixes: ["Fix z-fighting on outer ring"],
    });
    expect(r2.run.status).toBe("running");
    expect(r2.run.versions[1].score).toBeGreaterThanOrEqual(8.5);
    expect(r2.run.versions[1].flags).toContain("hard-fail");
    expect(r2.run.versions[1].flags).not.toContain("passed");
    expect(r2.run.bestVersion).toBe(1); // clean v1 stays best over hard-failing v2
    expect(r2.run.events.some((e) => e.type === "gate.hard_fail")).toBe(true);
    const work = asWork(r2.packet);
    expect(work.feedback?.hardFailures).toEqual([{ id: "cleanliness", label: "Clean geometry", score: 5, minScore: 8 }]);

    // v3: clears both weighted threshold and hard floor -> passes
    writeRenders(dir, "v3-pass");
    const j3 = c.submitWork(run.id, "modeler", {});
    const v3Hash = j3.run.versions[2].hash;
    const r3 = c.submitVerdict(run.id, "jury", v3Hash, {
      scores: { silhouette: 9, materials: 9, lighting: 8.8, detail: 8.7, cleanliness: 8.5 },
      fixes: [],
    });
    expect(r3.run.status).toBe("passed");
    expect(r3.run.shippedVersion).toBe(3);
  });

  it("escalateOnDisagreement routes wide panel spread straight to Human instead of auto-passing", () => {
    const { dir, c } = setup();
    const flow = reference();
    const gate = flow.nodes.find((n) => n.id === "gate") as Extract<Flow["nodes"][number], { type: "gate" }>;
    gate.data.escalateOnDisagreement = true;

    const { run } = c.start(flow);
    // Spread = 9.5 - 6.5 = 3.0 > disagreement limit 1.5, even though median is 8.6 >= 8.5!
    const res = iterate(c, dir, run.id, "split-panel", [9.5, 8.6, 6.5]);
    expect(res.run.status).toBe("waiting_human");
    expect(res.run.cursor).toBe("director");
    expect(res.packet.kind).toBe("human");
    expect(res.run.versions[0].flags).toContain("disagreement");
    expect(res.run.versions[0].flags).not.toContain("passed");
    expect(res.run.events.some((e) => e.type === "gate.disagreement")).toBe(true);
    expect(res.run.pendingFeedback?.disagreement).toEqual({ spread: 3, limit: 1.5 });
  });
});

describe("conductor: UI visual QA", () => {
  it.each([
    { contrast: 7, next: "work" },
    { contrast: 8, next: "human" },
  ])("requires four named captures and routes a contrast score of $contrast to $next", ({ contrast, next }) => {
    const { dir, c } = setup();
    const { run, packet } = c.start(getTemplate("ui-visual-qa"));
    const worker = asWork(packet).nodeId;
    const shots = path.join(dir, "screenshots", "current");
    fs.mkdirSync(shots, { recursive: true });
    for (const name of ["desktop-dark", "desktop-light", "mobile", "unrelated"]) {
      fs.writeFileSync(path.join(shots, name + ".png"), name);
    }
    const submit = () => c.submitWork(run.id, worker, { summary: "private worker notes" });
    expectCode(submit, "missing-evidence");
    fs.writeFileSync(path.join(shots, "states.png"), "states");
    const judge = asJudge(submit().packet);
    expect(judge.evidence).toHaveLength(4);
    expect(judge.prompt).not.toContain("unrelated.png");
    expect(judge.prompt).not.toContain("private worker notes");
    expect(judge.panel).toBe(3);
    for (let i = 0; i < judge.panel; i++) {
      c.submitVerdict(run.id, judge.nodeId, judge.versionHash, {
        scores: { clipping: 10, contrast, targets: 10, hierarchy: 10 },
      });
    }
    expect(c.next(run.id).kind).toBe(next);
  });
});
