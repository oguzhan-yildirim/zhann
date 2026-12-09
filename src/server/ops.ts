import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { safeParseFlow, type Flow } from "../shared/schema.js";
import type { RunState, StepPacket } from "../shared/run.js";
import { CAPABILITIES, TARGETS, compileFlow, type Target } from "../core/compile.js";
import { Conductor, ConductorError } from "../core/conductor.js";
import { feedbackText } from "../core/prompts.js";
import { Store, safeId } from "../core/store.js";
import { blankFlow, getTemplate, listTemplates } from "../core/templates.js";
import { validateFlow, type ValidationReport } from "../core/validate.js";
import { renderFile, writeCompiled } from "../core/writer.js";
import { exportRunReplay } from "../core/replay.js";
import { scanSuite, searchRemoteSkills } from "../core/suite.js";
import type { SuiteStatus } from "../shared/suite.js";
import { isInside } from "../core/glob.js";

export const VERSION = "1.1.1";

const PROJECT_MARKERS = [".zhann", ".git", "package.json", "AGENTS.md", "GEMINI.md", "CLAUDE.md", ".agents", ".claude", ".cursor", "pyproject.toml", "Cargo.toml", "go.mod"];

/**
 * Resolve the project directory a tool call asked for. Models may point zhann at
 * another project, but only at a real project root, never at $HOME or a system
 * folder. ZHANN_LOCK_PROJECT=1 pins every call to the server's directory.
 */
export function resolveProjectDir(requested: string | undefined, fallback: string): string {
  if (!requested || process.env.ZHANN_LOCK_PROJECT === "1") return fallback;
  const abs = path.resolve(requested);
  if (abs === path.resolve(fallback)) return abs;
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new ConductorError(`Project directory not found: ${abs}`, "bad-project");
  const home = path.resolve(os.homedir());
  if (abs === path.parse(abs).root || abs === home) throw new ConductorError(`Refusing to use ${abs} as a project directory.`, "bad-project");
  if (!PROJECT_MARKERS.some((m) => fs.existsSync(path.join(abs, m)))) {
    throw new ConductorError(`${abs} does not look like a project (no .git, package.json, AGENTS.md or .zhann). Create one there first or start zhann in that folder.`, "bad-project");
  }
  return abs;
}

export class Ops {
  readonly store: Store;
  readonly conductor: Conductor;

  constructor(readonly projectDir: string) {
    this.store = new Store(projectDir);
    this.conductor = new Conductor(this.store);
  }

  // ---------------------------------------------------------------- flows

  state(flowId?: string) {
    const flows = this.store.listFlows();
    const id = flowId ?? flows[0]?.id;
    let flow: Flow | null = null;
    if (id) {
      try {
        flow = this.store.loadFlow(id);
      } catch {
        flow = null;
      }
    }
    return {
      version: VERSION,
      projectDir: this.store.projectDir,
      flows,
      templates: listTemplates(),
      capabilities: TARGETS.map((t) => CAPABILITIES[t]),
      flow,
      validation: flow ? validateFlow(flow) : null,
      runs: this.store.listRuns(30).filter((r) => !flow || r.flowId === flow.id),
    };
  }

  createFlow(opts: { template?: string; id?: string; name?: string }) {
    const base = opts.template ? getTemplate(opts.template) : blankFlow();
    const wanted = safeId(opts.id ?? (opts.template ? base.id : opts.name ? opts.name : "untitled"));
    let id = wanted;
    let i = 2;
    const existing = new Set(this.store.listFlows().map((f) => f.id));
    while (existing.has(id)) id = `${wanted}-${i++}`.slice(0, 64);
    const flow: Flow = { ...base, id, name: opts.name ?? base.name };
    const file = this.store.saveFlow(flow);
    return { flow: this.store.loadFlow(id), validation: validateFlow(flow), file: path.relative(this.store.projectDir, file) };
  }

  saveFlow(raw: unknown) {
    const res = safeParseFlow(raw);
    if (!res.ok) throw new ConductorError(`Flow is not valid:\n${res.issues.join("\n")}`, "invalid-schema");
    const file = this.store.saveFlow(res.flow);
    return { flow: res.flow, validation: validateFlow(res.flow), file: path.relative(this.store.projectDir, file) };
  }

  getFlow(id: string) {
    const flow = this.store.loadFlow(id);
    return { flow, validation: validateFlow(flow) };
  }

  validate(raw: unknown): ValidationReport {
    const res = safeParseFlow(raw);
    if (!res.ok) {
      return {
        ok: false,
        errors: res.issues.length,
        warnings: 0,
        infos: 0,
        issues: res.issues.map((m) => ({ code: "schema", severity: "error" as const, message: m })),
        entry: [],
        stats: { nodes: 0, edges: 0, zones: 0, agents: 0, judges: 0, gates: 0, blindJudges: 0, loops: 0 },
      };
    }
    return validateFlow(res.flow);
  }

  deleteFlow(id: string) {
    return { deleted: this.store.deleteFlow(id) };
  }

  // ---------------------------------------------------------------- compile

  compile(flow: Flow, targets: Target[], write: boolean) {
    const report = validateFlow(flow);
    if (!report.ok) {
      throw new ConductorError(
        `Fix ${report.errors} error(s) before compiling:\n${report.issues
          .filter((i) => i.severity === "error")
          .map((i) => `- ${i.message}`)
          .join("\n")}`,
        "invalid-flow"
      );
    }
    return targets.map((t) => {
      const result = compileFlow(flow, t);
      const previews = result.files.map((f) => {
        const { next, previous } = renderFile(this.store.projectDir, f);
        return { ...f, rendered: next, exists: previous !== null, changed: previous !== next };
      });
      const written = write ? writeCompiled(this.store.projectDir, result.files) : [];
      return { ...result, previews, written };
    });
  }

  // ---------------------------------------------------------------- runs

  startRun(flowId: string, input?: string) {
    const flow = this.store.loadFlow(flowId);
    return this.conductor.start(flow, input);
  }

  getRun(runId: string): { run: RunState; flow: Flow } {
    const { run, flow } = this.conductor.load(runId);
    return { run, flow };
  }

  artifactPreview(runId: string, version: number, index: number) {
    const { run } = this.conductor.load(runId);
    const v = run.versions.find((x) => x.n === version);
    const f = v?.files[index];
    if (!f) throw new ConductorError("No such evidence file.", "not-found");
    const rel = f.snapshot ?? f.path;
    const abs = path.join(this.store.projectDir, rel);
    if (!isInside(this.store.projectDir, abs) || !fs.existsSync(abs)) throw new ConductorError("Evidence file is gone.", "not-found");
    const ext = path.extname(f.path).toLowerCase();
    const mime: Record<string, string> = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".svg": "image/svg+xml",
    };
    const size = fs.statSync(abs).size;
    if (mime[ext] && size <= 4 * 1024 * 1024) {
      return { kind: "image" as const, path: f.path, dataUrl: `data:${mime[ext]};base64,${fs.readFileSync(abs).toString("base64")}` };
    }
    if ([".md", ".txt", ".json", ".diff", ".patch", ".ts", ".js", ".py", ".csv", ".log", ".html", ".css", ".yaml", ".yml", ".toml"].includes(ext)) {
      const text = fs.readFileSync(abs, "utf8");
      return { kind: "text" as const, path: f.path, text: text.slice(0, 20000), truncated: text.length > 20000 };
    }
    return { kind: "binary" as const, path: f.path, bytes: size };
  }

  // ---------------------------------------------------------------- suite & replay

  suiteStatus(flowId?: string, homeDir?: string): SuiteStatus {
    let flow: Flow | null = null;
    if (flowId) {
      try {
        flow = this.store.loadFlow(flowId);
      } catch {
        flow = null;
      }
    }
    return scanSuite({ projectDir: this.store.projectDir, homeDir, flow, version: VERSION });
  }

  exportReplay(runId: string, outPath?: string, includeHtml = false) {
    const { run, flow } = this.conductor.load(runId);
    const res = exportRunReplay(this.store.projectDir, flow, run, outPath);
    if (!includeHtml) {
      const { html: _omit, ...meta } = res;
      return meta;
    }
    return res;
  }

  searchSkills(query: string, limit = 8) {
    return searchRemoteSkills(query, limit);
  }
}

// ---------------------------------------------------------------- formatting for models

export function formatPacket(p: StepPacket): string {
  switch (p.kind) {
    case "work": {
      const L = [`## Work step · ${p.role} (node \`${p.nodeId}\`, iteration ${p.iteration})`, ""];
      if (p.brief?.goal) L.push(`**Goal:** ${p.brief.goal}`, "");
      if (p.brief?.references.length) {
        L.push("**References:**");
        for (const r of p.brief.references) L.push(`- ${r.label || r.path || r.url}${r.path ? ` (${r.path})` : r.url ? ` (${r.url})` : ""}`);
        L.push("");
      }
      if (p.instructions) L.push("**Instructions:**", p.instructions, "");
      if (p.skills.length) L.push(`**Attached skills:** ${p.skills.map((s) => `\`${s}\``).join(", ")}`, "");
      const fb = feedbackText(p.feedback);
      if (fb) L.push("**Feedback:**", fb, "");
      if (p.expectedEvidence.length) {
        L.push("**Evidence the conductor will check:**");
        for (const e of p.expectedEvidence) L.push(`- at least ${e.minFiles} file(s) matching ${e.paths.map((x) => `\`${x}\``).join(", ")}${e.evidence ? `: ${e.evidence}` : ""}`);
        L.push("");
      }
      L.push(
        `**Permission bubble${p.zone ? ` (${p.zone})` : ""}:** write ${p.permissions.write.length ? p.permissions.write.join(", ") : "nothing"}; shell ${p.permissions.shell}${
          p.permissions.shell === "allowlist" ? ` (${p.permissions.shellAllow.join(", ")})` : ""
        }; network ${p.permissions.network}; git ${p.permissions.git}${p.mcpServers.length ? `; MCP ${p.mcpServers.join(", ")}` : ""}.`
      );
      L.push("", p.next);
      return L.join("\n");
    }
    case "judge":
      return [
        `## Judge step · node \`${p.nodeId}\` · version ${p.version} · ${p.received}/${p.panel} verdicts in`,
        "",
        p.hostInstructions,
        "",
        "### Judge prompt (pass verbatim, nothing else)",
        "",
        "````markdown",
        p.prompt,
        "````",
      ].join("\n");
    case "human":
      return [`## Waiting for a human · node \`${p.nodeId}\``, "", p.prompt, "", p.message].join("\n");
    case "done":
      return [
        `## Run finished · ${p.status}`,
        "",
        p.outcome,
        p.shippedVersion ? `Ships: version ${p.shippedVersion}${p.shippedFiles.length ? ` (${p.shippedFiles.join(", ")})` : ""}.` : "",
        p.bestVersion && p.bestVersion !== p.shippedVersion ? `Highest score: version ${p.bestVersion}${typeof p.bestScore === "number" ? ` (${p.bestScore}/10)` : ""}.` : "",
      ]
        .filter(Boolean)
        .join("\n");
  }
}

export function formatRun(run: RunState): string {
  const best = run.versions.find((v) => v.n === run.bestVersion);
  const L = [
    `## Run ${run.id} · ${run.flowName}`,
    `Status: **${run.status}**${run.cursor ? ` at \`${run.cursor}\`` : ""} · iterations ${run.iteration} · versions ${run.versions.length}`,
  ];
  if (best) L.push(`Best: version ${best.n}${typeof best.score === "number" ? ` at ${best.score}/10` : ""}`);
  if (run.outcome) L.push(`Outcome: ${run.outcome}`);
  const scored = run.versions.filter((v) => typeof v.score === "number");
  if (scored.length) {
    L.push("", "| v | score | flags |", "| --- | --- | --- |");
    for (const v of scored.slice(-15)) L.push(`| ${v.n} | ${v.score} | ${v.flags.join(", ")} |`);
  }
  return L.join("\n");
}

export function formatSuite(s: SuiteStatus): string {
  const L: string[] = [];
  L.push(`## zhann Suite Control Plane · ${s.summary.installedTools}/${s.summary.totalTools} tools installed`);
  L.push("");
  L.push("### Suite tools");
  for (const t of s.tools) {
    L.push(`- **${t.name}**: ${t.installed ? `installed${t.version ? ` (v${t.version})` : ""}` : `not installed (\`${t.installCommand}\`)`} — ${t.roleInZhann}`);
  }
  L.push("");
  L.push(
    `### MCP X-Ray Lens (${s.summary.mcpServerCount} servers discovered${s.summary.totalKnownMcpTokens ? `, ${s.summary.totalKnownMcpTokens.toLocaleString()} cached tok/turn` : ""})`
  );
  if (s.mcpServers.length) {
    for (const m of s.mcpServers.slice(0, 15)) {
      const xr = m.xray ? ` · ${m.xray.estimatedTokens.toLocaleString()} tok (${m.xray.toolCount} tools${m.xray.alerts ? `, ${m.xray.alerts} alert(s)` : ""})` : "";
      const warn = m.warnings.length ? ` · ⚠ ${m.warnings.join("; ")}` : "";
      L.push(`- \`${m.name}\` [${m.hosts.join(", ")}] (${m.transport})${xr}${warn}`);
    }
  } else {
    L.push("- No MCP servers configured locally yet.");
  }
  L.push("");
  L.push(`### Skill Doctor Lens (${s.summary.skillCount} skills · ~${s.summary.skillTokens.toLocaleString()} tok · ${s.summary.skillWarnings} warning(s))`);
  if (s.summary.missingFlowServers.length) L.push(`- Missing MCP servers required by flow: ${s.summary.missingFlowServers.map((x) => `\`${x}\``).join(", ")}`);
  if (s.summary.missingFlowSkills.length) L.push(`- Missing skills attached to flow: ${s.summary.missingFlowSkills.map((x) => `\`${x}\``).join(", ")}`);
  return L.join("\n");
}
