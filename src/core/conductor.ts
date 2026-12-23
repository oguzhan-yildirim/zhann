import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Flow, FlowEdge, FlowNode, NodeOf, Port } from "../shared/schema.js";
import type {
  EvidenceFile,
  Feedback,
  JudgePacket,
  RunEvent,
  RunState,
  StepPacket,
  Verdict,
  Version,
  WorkPacket,
} from "../shared/run.js";
import { briefOf, buildJudgePrompt, judgeHostInstructions, parseJudgeReply } from "./prompts.js";
import { bestIndex, combinePanel, failedHardCriteria, isPlateau, isRegression, weightedTotal, type PanelResult } from "./scoring.js";
import { isInside, resolveGlob } from "./glob.js";
import { Store } from "./store.js";
import { effectivePermissions, entryNodes, incoming, nodeById, outgoing, validateFlow } from "./validate.js";

const MAX_EVENTS = 3000;
const MAX_SNAPSHOT_BYTES = 50 * 1024 * 1024;

export class ConductorError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message);
  }
}

export interface SubmitWorkInput {
  summary?: string;
  /** Optional explicit file list, relative to the project directory. */
  files?: string[];
}

export interface VerdictInput {
  scores?: Record<string, number>;
  fixes?: string[];
  notes?: string;
  /** Raw judge reply; parsed when `scores` is not given. */
  raw?: string;
}

export interface JudgeRunnerOptions {
  command?: string;
  timeoutMs?: number;
}

function now() {
  return new Date().toISOString();
}

function newRunId(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `r-${stamp}-${crypto.randomBytes(2).toString("hex")}`;
}

function sha256File(file: string): { sha256: string; bytes: number } {
  const buf = fs.readFileSync(file);
  return { sha256: crypto.createHash("sha256").update(buf).digest("hex"), bytes: buf.length };
}

export class Conductor {
  constructor(readonly store: Store) {}

  // ------------------------------------------------------------------ lifecycle

  start(flow: Flow, input?: string): { run: RunState; packet: StepPacket } {
    const report = validateFlow(flow);
    if (!report.ok) {
      const errs = report.issues.filter((i) => i.severity === "error").map((i) => `- ${i.message}`);
      throw new ConductorError(`The flow has ${report.errors} error(s) and cannot run:\n${errs.join("\n")}`, "invalid-flow");
    }
    const entry = entryNodes(flow)[0];
    const run: RunState = {
      id: newRunId(),
      flowId: flow.id,
      flowName: flow.name,
      status: "running",
      cursor: entry ?? null,
      iteration: 0,
      versions: [],
      bestVersion: null,
      shippedVersion: null,
      pendingFeedback: null,
      pendingVerdicts: [],
      startedAt: now(),
      updatedAt: now(),
      input,
      events: [],
    };
    this.store.saveRunFlow(run.id, flow);
    this.log(run, { type: "run.started", message: `Run started for "${flow.name}".`, data: { input } });
    this.settle(flow, run);
    this.save(run);
    return { run, packet: this.packet(flow, run) };
  }

  load(runId: string): { flow: Flow; run: RunState } {
    const run = this.store.loadRun(runId);
    const flow = this.store.loadRunFlow(runId);
    return { flow, run };
  }

  next(runId: string): StepPacket {
    const { flow, run } = this.load(runId);
    return this.packet(flow, run);
  }

  stop(runId: string, reason = "Stopped by user."): RunState {
    const { run } = this.load(runId);
    if (isFinished(run)) return run;
    this.finish(run, "stopped", reason);
    this.save(run);
    return run;
  }

  // ------------------------------------------------------------------ work

  submitWork(runId: string, nodeId: string, input: SubmitWorkInput): { run: RunState; packet: StepPacket } {
    const { flow, run } = this.load(runId);
    this.assertRunning(run);
    const node = nodeById(flow, nodeId);
    if (!node || node.type !== "agent") throw new ConductorError(`"${nodeId}" is not an agent in this flow.`, "not-agent");
    if (run.cursor !== nodeId) {
      throw new ConductorError(`The run is waiting on "${run.cursor}", not "${nodeId}". Call zhann_next_step to see the current step.`, "wrong-step");
    }

    const artifacts = outgoing(flow, nodeId)
      .map((e) => nodeById(flow, e.target))
      .filter((n): n is NodeOf<"artifact"> => n?.type === "artifact");

    if (artifacts.length === 0) {
      this.log(run, { type: "work.submitted", nodeId, message: `${nodeLabel(node)} finished.`, data: { summary: input.summary } });
      run.pendingFeedback = null;
      run.cursor = this.follow(flow, nodeId, "out");
      this.settle(flow, run);
      this.save(run);
      return { run, packet: this.packet(flow, run) };
    }

    const artifact = artifacts[0];
    const files = this.collectEvidence(artifact, input.files);
    if (files.length < artifact.data.minFiles) {
      const msg = `Evidence rejected: ${nodeLabel(artifact)} needs at least ${artifact.data.minFiles} file(s) matching ${artifact.data.paths.join(", ")}, found ${files.length}.`;
      this.log(run, { type: "evidence.rejected", nodeId: artifact.id, message: msg });
      this.save(run);
      throw new ConductorError(msg, "missing-evidence");
    }

    const hashed: EvidenceFile[] = files.map((rel) => ({ path: rel, ...sha256File(path.join(this.store.projectDir, rel)) }));
    const hash = crypto
      .createHash("sha256")
      .update(hashed.map((f) => `${f.path}:${f.sha256}`).join("\n"))
      .digest("hex")
      .slice(0, 16);

    const previous = [...run.versions].reverse().find((v) => v.hash === hash);
    if (previous) {
      const latest = run.versions[run.versions.length - 1];
      const msg =
        previous === latest
          ? `Evidence rejected: nothing changed since version ${previous.n}. Every file is byte-identical. Make the change, re-export the evidence, then submit again.`
          : `Evidence rejected: this is byte-for-byte version ${previous.n} again. Resubmitting an old version is not a revision.`;
      this.log(run, { type: "evidence.rejected", nodeId: artifact.id, message: msg });
      this.save(run);
      throw new ConductorError(msg, "unchanged-evidence");
    }

    const n = run.versions.length + 1;
    if (artifact.data.snapshot) this.snapshot(run.id, n, hashed);

    const version: Version = {
      n,
      nodeId: artifact.id,
      hash,
      files: hashed,
      summary: (input.summary ?? "").slice(0, 2000),
      createdAt: now(),
      verdicts: [],
      flags: [],
    };
    run.versions.push(version);
    run.pendingVerdicts = [];
    run.pendingFeedback = null;
    this.log(run, {
      type: "work.submitted",
      nodeId,
      message: `Version ${n} submitted with ${hashed.length} file(s).`,
      data: { version: n, hash, files: hashed.map((f) => f.path) },
    });

    run.cursor = this.follow(flow, artifact.id, "out");
    this.settle(flow, run);
    this.save(run);
    return { run, packet: this.packet(flow, run) };
  }

  private collectEvidence(artifact: NodeOf<"artifact">, explicit?: string[]): string[] {
    const root = this.store.projectDir;
    const set = new Set<string>();
    for (const g of artifact.data.paths) for (const f of resolveGlob(root, g)) set.add(f);
    if (set.size === 0 && explicit?.length) {
      for (const f of explicit) {
        const abs = path.resolve(root, f);
        if (isInside(root, abs) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          set.add(path.relative(root, abs).split(path.sep).join("/"));
        }
      }
    }
    return [...set].sort();
  }

  private snapshot(runId: string, n: number, files: EvidenceFile[]) {
    const dir = path.join(this.store.runDir(runId), `v${n}`);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) {
      if (f.bytes > MAX_SNAPSHOT_BYTES) continue;
      const dest = path.join(dir, f.path.replace(/\//g, "__"));
      fs.copyFileSync(path.join(this.store.projectDir, f.path), dest);
      f.snapshot = path.relative(this.store.projectDir, dest).split(path.sep).join("/");
    }
  }

  // ------------------------------------------------------------------ judging

  submitVerdict(runId: string, nodeId: string, versionHash: string, input: VerdictInput): { run: RunState; packet: StepPacket } {
    const { flow, run } = this.load(runId);
    this.assertRunning(run);
    const judge = nodeById(flow, nodeId);
    if (!judge || judge.type !== "judge") throw new ConductorError(`"${nodeId}" is not a judge in this flow.`, "not-judge");
    if (run.cursor !== nodeId) throw new ConductorError(`The run is waiting on "${run.cursor}", not on judge "${nodeId}".`, "wrong-step");
    const version = run.versions[run.versions.length - 1];
    if (!version) throw new ConductorError("There is no version to judge yet.", "no-version");
    if (version.hash !== versionHash) {
      const msg = `Verdict rejected: it was given for evidence ${versionHash}, but the current version ${version.n} is ${version.hash}. A judge must review the latest evidence.`;
      this.log(run, { type: "verdict.rejected", nodeId, message: msg });
      this.save(run);
      throw new ConductorError(msg, "stale-verdict");
    }

    let scores = input.scores;
    let fixes = input.fixes ?? [];
    let notes = input.notes;
    if (!scores && input.raw) {
      const parsed = parseJudgeReply(input.raw);
      if (!parsed) throw new ConductorError("Could not find a JSON verdict with a \"scores\" object in the judge reply.", "bad-verdict");
      scores = parsed.scores;
      fixes = parsed.fixes;
      notes = parsed.notes;
    }
    if (!scores) throw new ConductorError("A verdict needs scores.", "bad-verdict");
    const missing = judge.data.rubric.filter((c) => typeof scores![c.id] !== "number").map((c) => c.id);
    if (missing.length) {
      throw new ConductorError(`Verdict is missing scores for: ${missing.join(", ")}.`, "bad-verdict");
    }
    const outOfRange = Object.entries(scores).filter(([, v]) => v < 0 || v > 10);
    if (outOfRange.length) throw new ConductorError(`Scores must be between 0 and 10 (got ${outOfRange.map(([k, v]) => `${k}=${v}`).join(", ")}).`, "bad-verdict");

    const verdict: Verdict = {
      judge: run.pendingVerdicts.length + 1,
      scores,
      total: weightedTotal(judge.data.rubric, scores),
      fixes: fixes.map((f) => String(f).slice(0, 1000)).slice(0, 40),
      notes: notes?.slice(0, 2000),
      at: now(),
    };
    run.pendingVerdicts.push(verdict);
    this.log(run, {
      type: "verdict.submitted",
      nodeId,
      message: `Judge ${verdict.judge}/${judge.data.panel} scored version ${version.n}: ${verdict.total}.`,
      data: { version: version.n, total: verdict.total },
    });

    if (run.pendingVerdicts.length < judge.data.panel) {
      this.save(run);
      return { run, packet: this.packet(flow, run) };
    }

    // Panel complete: aggregate.
    const panel = combinePanel(judge.data.rubric, run.pendingVerdicts, judge.data.aggregate, judge.data.disagreement);
    version.verdicts = run.pendingVerdicts;
    version.score = panel.score;
    version.criteria = panel.criteria;
    version.spread = panel.spread;
    if (panel.disagreement) version.flags.push("disagreement");
    run.pendingVerdicts = [];
    run.iteration = run.versions.filter((v) => typeof v.score === "number").length;
    this.log(run, {
      type: "score.aggregated",
      nodeId,
      message: `Version ${version.n} scored ${panel.score}${judge.data.panel > 1 ? ` (${judge.data.aggregate} of ${judge.data.panel}, spread ${panel.spread})` : ""}.`,
      data: { version: version.n, score: panel.score, spread: panel.spread, criteria: panel.criteria },
    });

    const gateEdge = outgoing(flow, nodeId).find((e) => nodeById(flow, e.target)?.type === "gate");
    if (!gateEdge) {
      this.updateBest(run);
      run.cursor = this.follow(flow, nodeId, "out");
      this.settle(flow, run);
      this.save(run);
      return { run, packet: this.packet(flow, run) };
    }

    const gate = nodeById(flow, gateEdge.target) as NodeOf<"gate">;
    this.evaluateGate(flow, run, judge, gate, version, panel);
    this.settle(flow, run);
    this.save(run);
    return { run, packet: this.packet(flow, run) };
  }

  private evaluateGate(flow: Flow, run: RunState, judge: NodeOf<"judge">, gate: NodeOf<"gate">, version: Version, panel: PanelResult) {
    const g = gate.data;
    const fixes = panel.fixes;
    const scored = run.versions.filter((v) => typeof v.score === "number");
    const prevBestVersion = run.bestVersion ? run.versions.find((v) => v.n === run.bestVersion) : undefined;
    const prevBest = prevBestVersion?.score;
    const score = version.score!;
    const hardFailures = failedHardCriteria(judge.data.rubric, panel.criteria);
    if (hardFailures.length) {
      version.flags.push("hard-fail");
      this.log(run, {
        type: "gate.hard_fail",
        nodeId: gate.id,
        message: `Hard gate failed on ${hardFailures.map((h) => `${h.label} (${h.score} < ${h.minScore})`).join(", ")}.`,
        data: { hardFailures },
      });
    }
    this.updateBest(run);
    const best = run.versions.find((v) => v.n === run.bestVersion);

    const feedback: Feedback = {
      source: "judge",
      iteration: run.iteration,
      score,
      threshold: g.threshold,
      fixes,
      bestVersion: g.keepBest && best ? { n: best.n, score: best.score, files: best.files.map((f) => f.snapshot ?? f.path) } : undefined,
      hardFailures: hardFailures.length ? hardFailures : undefined,
      disagreement: panel.disagreement ? { spread: panel.spread, limit: judge.data.disagreement } : undefined,
    };

    if (g.escalateOnDisagreement && panel.disagreement) {
      const target = this.follow(flow, gate.id, "escalate");
      this.log(run, {
        type: "gate.disagreement",
        nodeId: gate.id,
        message: `Panel disagreement (spread ${panel.spread} > ${judge.data.disagreement})${target ? ": routing to human review instead of averaging." : "; no escalate path wired."}`,
        data: { spread: panel.spread, limit: judge.data.disagreement },
      });
      if (target) {
        run.cursor = target;
        run.pendingFeedback = feedback;
        return;
      }
    }

    if (score >= g.threshold && hardFailures.length === 0) {
      version.flags.push("passed");
      run.shippedVersion = version.n;
      this.log(run, { type: "gate.pass", nodeId: gate.id, message: `Version ${version.n} passed with ${score} (needs ${g.threshold}).`, data: { score } });
      const target = this.follow(flow, gate.id, "pass");
      run.cursor = target;
      if (!target) this.finish(run, "passed", `Version ${version.n} passed the gate with ${score}/10.`);
      return;
    }

    const regression = isRegression(prevBest, score, g.regressionDelta);
    if (regression) {
      version.flags.push("regression");
      this.log(run, {
        type: "gate.regression",
        nodeId: gate.id,
        message: `Regression: version ${version.n} scored ${score}, below the best ${prevBest} (version ${prevBestVersion!.n}).`,
        data: { from: prevBest, to: score, best: prevBestVersion!.n },
      });
      if (g.keepBest && prevBestVersion) {
        feedback.regression = { from: prevBest!, to: score, restoreVersion: prevBestVersion.n };
      }
    }

    if (scored.length >= g.maxIterations) {
      this.log(run, {
        type: "gate.exhausted",
        nodeId: gate.id,
        message: `Reached the limit of ${g.maxIterations} iterations. Best: version ${best?.n} with ${best?.score}.`,
      });
      const target = this.follow(flow, gate.id, "escalate");
      run.cursor = target;
      run.pendingFeedback = feedback;
      if (!target) this.finish(run, "stopped", `Iteration limit reached. Best was version ${best?.n} at ${best?.score}/10.`);
      return;
    }

    const plateau = isPlateau(
      scored.map((v) => v.score!),
      g.plateauWindow,
      g.plateauEpsilon
    );
    if (plateau) {
      version.flags.push("plateau");
      feedback.plateau = true;
      this.log(run, {
        type: "gate.plateau",
        nodeId: gate.id,
        message: `Plateau: no gain of ${g.plateauEpsilon} or more in the last ${g.plateauWindow} iterations.`,
      });
      const escalate = this.follow(flow, gate.id, "escalate");
      if (escalate) {
        run.cursor = escalate;
        run.pendingFeedback = feedback;
        return;
      }
    }

    const retry = this.follow(flow, gate.id, "retry");
    this.log(run, {
      type: "gate.retry",
      nodeId: gate.id,
      message: hardFailures.length
        ? `Version ${version.n} scored ${score} but missed ${hardFailures.length} hard gate(s); sending ${fixes.length} fix(es) back.`
        : `Version ${version.n} scored ${score}; sending ${fixes.length} fix(es) back.`,
    });
    run.pendingFeedback = feedback;
    run.cursor = retry;
    if (!retry) this.finish(run, "stopped", `Version ${version.n} failed the gate with ${score}/10 and there is no retry path.`);
  }

  private updateBest(run: RunState) {
    const clean = run.versions.some((v) => typeof v.score === "number" && !v.flags.includes("hard-fail"));
    const idx = bestIndex(run.versions.map((v) => (clean && v.flags.includes("hard-fail") ? undefined : v.score)));
    for (const v of run.versions) v.flags = v.flags.filter((f) => f !== "best");
    if (idx >= 0) {
      run.bestVersion = run.versions[idx].n;
      run.versions[idx].flags.push("best");
    }
  }

  /**
   * Run the current judge panel through an external command, so judges get a
   * genuinely separate process and context. The command receives the prompt on
   * stdin and must print the judge's reply on stdout.
   */
  async runJudges(runId: string, opts: JudgeRunnerOptions = {}): Promise<{ run: RunState; packet: StepPacket }> {
    const command = opts.command ?? process.env.ZHANN_JUDGE_CMD;
    if (!command) {
      throw new ConductorError(
        "No judge command configured. Set ZHANN_JUDGE_CMD (for example: claude -p) in the MCP server environment.",
        "no-judge-command"
      );
    }
    const timeoutMs = opts.timeoutMs ?? Number(process.env.ZHANN_JUDGE_TIMEOUT_MS ?? 600_000);
    let packet = this.next(runId);
    if (packet.kind !== "judge") throw new ConductorError("The current step is not a judge step.", "wrong-step");
    let result: { run: RunState; packet: StepPacket } | undefined;
    while (packet.kind === "judge" && packet.received < packet.panel) {
      const reply = await runCommand(command, packet.prompt, timeoutMs, this.store.projectDir);
      result = this.submitVerdict(runId, packet.nodeId, packet.versionHash, { raw: reply });
      packet = result.packet;
      if (packet.kind !== "judge") break;
    }
    return result ?? { run: this.load(runId).run, packet };
  }

  // ------------------------------------------------------------------ human

  decide(
    runId: string,
    nodeId: string,
    decision: "approve" | "revise",
    opts: { version?: number; note?: string } = {}
  ): { run: RunState; packet: StepPacket } {
    const { flow, run } = this.load(runId);
    const node = nodeById(flow, nodeId);
    if (!node || node.type !== "human") throw new ConductorError(`"${nodeId}" is not a human checkpoint.`, "not-human");
    if (run.cursor !== nodeId || run.status !== "waiting_human") {
      throw new ConductorError(`The run is not waiting for "${nodeId}".`, "wrong-step");
    }
    run.status = "running";
    if (decision === "approve") {
      const n = opts.version ?? run.bestVersion ?? run.versions[run.versions.length - 1]?.n;
      const v = run.versions.find((x) => x.n === n);
      if (v && !v.flags.includes("human-approved")) v.flags.push("human-approved");
      if (v) run.shippedVersion = v.n;
      this.log(run, {
        type: "human.decided",
        nodeId,
        message: `Human approved${v ? ` version ${v.n}` : ""}${opts.note ? `: ${opts.note}` : "."}`,
        data: { decision, version: v?.n },
      });
      const target = this.follow(flow, nodeId, "approve");
      run.cursor = target;
      run.pendingFeedback = null;
      if (!target) this.finish(run, "passed", `Approved by a human${v ? `: version ${v.n}${typeof v.score === "number" ? ` (${v.score}/10)` : ""}` : ""}.`);
    } else {
      const best = run.versions.find((x) => x.n === run.bestVersion);
      run.pendingFeedback = {
        source: "human",
        iteration: run.iteration,
        fixes: run.pendingFeedback?.fixes ?? [],
        note: opts.note,
        bestVersion: best ? { n: best.n, score: best.score, files: best.files.map((f) => f.snapshot ?? f.path) } : undefined,
      };
      this.log(run, { type: "human.decided", nodeId, message: `Human sent it back${opts.note ? `: ${opts.note}` : "."}`, data: { decision } });
      const target = this.follow(flow, nodeId, "revise");
      run.cursor = target;
      if (!target) this.finish(run, "stopped", "Sent back by a human, but there is no revise path.");
    }
    this.settle(flow, run);
    this.save(run);
    return { run, packet: this.packet(flow, run) };
  }

  // ------------------------------------------------------------------ internals

  /** Move through nodes that need no outside input (brief), and park on human nodes. */
  private settle(flow: Flow, run: RunState) {
    let guard = 0;
    while (run.cursor && !isFinished(run) && guard++ < 50) {
      const node = nodeById(flow, run.cursor);
      if (!node) {
        this.finish(run, "failed", `The flow points at a missing node "${run.cursor}".`);
        return;
      }
      if (node.type === "brief") {
        run.cursor = this.follow(flow, node.id, "out");
        continue;
      }
      if (node.type === "human") {
        if (run.status !== "waiting_human") {
          run.status = "waiting_human";
          this.log(run, { type: "human.waiting", nodeId: node.id, message: `Waiting for a human decision at ${nodeLabel(node)}.` });
        }
        return;
      }
      if (node.type === "artifact" || node.type === "gate") {
        // Only reachable through submitWork / submitVerdict. Landing here directly is a dead end.
        this.finish(run, "failed", `${nodeLabel(node)} cannot start a step on its own.`);
        return;
      }
      return; // agent or judge: wait for outside input
    }
    if (!run.cursor && !isFinished(run)) {
      const best = run.versions.find((v) => v.n === run.bestVersion);
      this.finish(run, "passed", best ? `Flow complete. Best: version ${best.n}${typeof best.score === "number" ? ` (${best.score}/10)` : ""}.` : "Flow complete.");
    }
  }

  private follow(flow: Flow, nodeId: string, port: Port): string | null {
    const edge = outgoing(flow, nodeId).find((e) => e.port === port);
    return edge ? edge.target : null;
  }

  private finish(run: RunState, status: RunState["status"], outcome: string) {
    if (run.shippedVersion == null && run.bestVersion != null) run.shippedVersion = run.bestVersion;
    run.status = status;
    run.outcome = outcome;
    run.cursor = null;
    run.finishedAt = now();
    this.log(run, { type: "run.finished", message: outcome, data: { status } });
  }

  private assertRunning(run: RunState) {
    if (run.status === "waiting_human") throw new ConductorError("The run is waiting for a human decision.", "waiting-human");
    if (isFinished(run)) throw new ConductorError(`The run has already finished (${run.status}).`, "finished");
  }

  private log(run: RunState, ev: Omit<RunEvent, "at">) {
    run.events.push({ at: now(), ...ev });
    if (run.events.length > MAX_EVENTS) run.events.splice(0, run.events.length - MAX_EVENTS);
  }

  private save(run: RunState) {
    run.updatedAt = now();
    this.store.saveRun(run);
  }

  packet(flow: Flow, run: RunState): StepPacket {
    if (isFinished(run) || !run.cursor) {
      const best = run.versions.find((v) => v.n === run.bestVersion);
      const shipped = run.versions.find((v) => v.n === run.shippedVersion);
      return {
        kind: "done",
        runId: run.id,
        status: run.status,
        outcome: run.outcome ?? "Finished.",
        bestVersion: run.bestVersion,
        bestScore: best?.score,
        shippedVersion: shipped?.n ?? null,
        shippedFiles: shipped ? shipped.files.map((f) => f.snapshot ?? f.path) : [],
      };
    }
    const node = nodeById(flow, run.cursor)!;
    if (node.type === "agent") return this.workPacket(flow, run, node as NodeOf<"agent">);
    if (node.type === "judge") return this.judgePacket(flow, run, node as NodeOf<"judge">);
    if (node.type === "human") {
      return {
        kind: "human",
        runId: run.id,
        nodeId: node.id,
        prompt: node.data.prompt,
        bestVersion: run.bestVersion,
        message:
          "Waiting for a human. Decide in zhann Studio (Run panel) or in a terminal: zhann approve <run> <node> [--version N] | zhann revise <run> <node> --note \"...\". Agents cannot make this decision.",
      };
    }
    return { kind: "done", runId: run.id, status: run.status, outcome: run.outcome ?? "", bestVersion: run.bestVersion, shippedVersion: run.shippedVersion ?? null, shippedFiles: [] };
  }

  private workPacket(flow: Flow, run: RunState, node: NodeOf<"agent">): WorkPacket {
    const brief = briefOf(flow);
    const inEdge: FlowEdge | undefined = incoming(flow, node.id)[0];
    const expected = outgoing(flow, node.id)
      .map((e) => nodeById(flow, e.target))
      .filter((n): n is NodeOf<"artifact"> => n?.type === "artifact")
      .map((a) => ({ nodeId: a.id, paths: a.data.paths, minFiles: a.data.minFiles, evidence: a.data.evidence, kind: a.data.kind }));
    return {
      kind: "work",
      runId: run.id,
      nodeId: node.id,
      role: node.data.role,
      instructions: node.data.instructions,
      model: node.data.model,
      capabilities: node.data.capabilities,
      mcpServers: node.data.mcpServers,
      skills: node.data.skills,
      permissions: effectivePermissions(flow, node),
      zone: node.zone,
      iteration: run.iteration + 1,
      context: inEdge?.context ?? "full",
      brief: brief ? { goal: brief.data.goal, references: brief.data.references } : undefined,
      feedback: run.pendingFeedback,
      expectedEvidence: expected,
      next: expected.length
        ? `When the evidence files exist, call zhann_submit_work with runId="${run.id}" and nodeId="${node.id}".`
        : `When done, call zhann_submit_work with runId="${run.id}" and nodeId="${node.id}".`,
    };
  }

  private judgePacket(flow: Flow, run: RunState, node: NodeOf<"judge">): JudgePacket {
    const version = run.versions[run.versions.length - 1];
    const artifact = version ? (nodeById(flow, version.nodeId) as NodeOf<"artifact"> | undefined) : undefined;
    const evidence = version ? version.files.map((f) => ({ path: f.snapshot ?? f.path, sha256: f.sha256 })) : [];
    const prompt = buildJudgePrompt({ flow, judge: node, evidence, evidenceDescription: artifact?.data.evidence });
    return {
      kind: "judge",
      runId: run.id,
      nodeId: node.id,
      panel: node.data.panel,
      received: run.pendingVerdicts.length,
      versionHash: version?.hash ?? "",
      version: version?.n ?? 0,
      evidence,
      rubric: node.data.rubric,
      prompt,
      hostInstructions: judgeHostInstructions(node.data.panel - run.pendingVerdicts.length, version?.hash ?? ""),
      next: `Submit ${node.data.panel - run.pendingVerdicts.length} more verdict(s) with zhann_submit_verdict.`,
    };
  }
}

export function isFinished(run: RunState): boolean {
  return run.status === "passed" || run.status === "stopped" || run.status === "stalled" || run.status === "failed";
}

function nodeLabel(n: FlowNode): string {
  return n.label ? `"${n.label}"` : `${n.type} "${n.id}"`;
}

function runCommand(command: string, stdin: string, timeoutMs: number, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { shell: true, cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new ConductorError(`Judge command timed out after ${Math.round(timeoutMs / 1000)}s.`, "judge-timeout"));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d.toString()));
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new ConductorError(`Judge command failed to start: ${e.message}`, "judge-failed"));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new ConductorError(`Judge command exited with ${code}: ${err.slice(0, 500)}`, "judge-failed"));
      else resolve(out);
    });
    // A judge command that exits without reading stdin makes the write fail with EPIPE;
    // without a listener that error would crash the whole server. The close handler reports it.
    child.stdin.on("error", () => undefined);
    child.stdin.end(stdin);
  });
}
