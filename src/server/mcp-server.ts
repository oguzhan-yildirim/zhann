import fs from "node:fs";
import path from "node:path";
import { McpServer, type RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getUiCapability } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { TARGETS, type Target } from "../core/compile.js";
import { ConductorError } from "../core/conductor.js";
import { safeParseFlow } from "../shared/schema.js";
import { diffVersions, formatDiff } from "./diff.js";
import { Ops, VERSION, formatPacket, formatRun, formatSuite, resolveProjectDir } from "./ops.js";

/** Known MCP App UI hosts whose client name may predate explicit extension capability advertisement. */
const UI_CLIENTS = /\b(?:antigravity|zhann-studio)\b/i;

export const APP_URI = "ui://zhann/studio.html";
export const APP_MIME_TYPE = "text/html;profile=mcp-app";

const PANE_META: Record<string, unknown> = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "zhann" },
      { type: "global", title: "zhann Studio" },
    ],
  },
};
const APP_ONLY: Record<string, unknown> = { ui: { visibility: ["app"] } };

export interface CreateServerOptions {
  projectDir: string;
  appHtmlPath: string;
}

type Result = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

function ok(text: string, structured?: unknown): Result {
  return { content: [{ type: "text", text }], structuredContent: structured as Record<string, unknown> | undefined };
}

function fail(err: unknown): Result {
  const msg = err instanceof Error ? err.message : String(err);
  const code = err instanceof ConductorError ? err.code : "error";
  return { content: [{ type: "text", text: msg }], structuredContent: { error: msg, code }, isError: true };
}

function guard<A>(fn: (args: A) => Promise<Result> | Result) {
  return async (args: A): Promise<Result> => {
    try {
      return await fn(args);
    } catch (err) {
      return fail(err);
    }
  };
}

export function loadAppHtml(appHtmlPath: string): string {
  const override = process.env.ZHANN_APP_HTML;
  const resolved = override ? path.resolve(override) : appHtmlPath;
  if (fs.existsSync(resolved)) return fs.readFileSync(resolved, "utf8");
  return `<!doctype html><html><body style="font-family:system-ui;padding:24px"><h2>zhann Studio is not built</h2><p>Run <code>npm run build</code> to generate <code>dist/studio.html</code>.</p></body></html>`;
}

const projectDirArg = z.string().optional().describe("Project directory that holds .zhann/ (defaults to the server's project directory)");
const TargetEnum = z.enum(TARGETS);

export function createZhannServer(options: CreateServerOptions): McpServer {
  const server = new McpServer({ name: "zhann", version: VERSION });
  const ops = (dir?: string) => new Ops(resolveProjectDir(dir, options.projectDir));
  const appTools: RegisteredTool[] = [];

  // App-only Studio UI bridge tools (including human-only app_decide) are default-deny:
  // enabled only when the client advertises MCP Apps UI support (io.modelcontextprotocol/ui),
  // matches a known MCP App host (Antigravity / zhann-studio), or sets ZHANN_FORCE_APP_TOOLS=1.
  // Headless and terminal MCP clients (Claude Code, Codex, Cursor, Windsurf, Cline, Glama, etc.)
  // receive only the 16 zhann_* conductor tools — preventing app_decide exposure and cutting
  // per-turn tool schema token overhead.
  server.server.oninitialized = () => {
    if (process.env.ZHANN_FORCE_APP_TOOLS === "1") return;
    const caps = server.server.getClientCapabilities();
    if (getUiCapability(caps)) return;
    const name = server.server.getClientVersion()?.name ?? "";
    if (UI_CLIENTS.test(name)) return;
    for (const t of appTools) t.disable();
  };
  const appTool = ((...args: unknown[]) => {
    const t = (server.registerTool as (...a: unknown[]) => RegisteredTool)(...args);
    appTools.push(t);
    return t;
  }) as typeof server.registerTool;

  server.registerResource(
    "zhann-studio",
    APP_URI,
    {
      title: "zhann Studio",
      description: "Visual canvas for agent flows: bubbles, blind judges, gates and live runs",
      mimeType: APP_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    } as Record<string, unknown>,
    async () => ({
      contents: [{ uri: APP_URI, mimeType: APP_MIME_TYPE, text: loadAppHtml(options.appHtmlPath), _meta: { ui: { prefersBorder: false } } }],
    })
  );

  // ------------------------------------------------------------ canvas

  server.registerTool(
    "zhann_open_studio",
    {
      title: "Open zhann Studio",
      description:
        "Open the interactive zhann Studio visual canvas for designing multi-agent bubble diagrams (Permission Bubbles, blind judges, score gates, human checkpoints) and inspecting live runs. Use when the user wants visual editing or inspection; use zhann_list_flows or zhann_get_run instead for headless text queries.",
      inputSchema: {
        flowId: z.string().optional().describe("Optional flow id to load immediately in the canvas"),
        runId: z.string().optional().describe("Optional run id to open in the live Run Panel"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: PANE_META,
    },
    guard(async ({ flowId, runId, projectDir }: { flowId?: string; runId?: string; projectDir?: string }) => {
      const o = ops(projectDir);
      const st = o.state(flowId);
      return ok(
        `zhann Studio opened for ${st.projectDir}. ${st.flows.length} flow(s)${st.flow ? `, showing "${st.flow.name}"` : ""}. Templates: ${st.templates.map((t) => t.id).join(", ")}. If this host cannot display apps, tell the user to run \`npx zhann studio\` in the project folder.`,
        { view: "studio", projectDir: st.projectDir, flowId: st.flow?.id ?? null, runId: runId ?? null }
      );
    })
  );

  // ------------------------------------------------------------ flows (model)

  server.registerTool(
    "zhann_list_flows",
    {
      title: "List zhann flows",
      description:
        "List summary metadata for all saved flows under .zhann/flows/ and all built-in starter templates. Use this first to discover flow and template ids; call zhann_get_flow to read a specific flow's full graph JSON.",
      inputSchema: { projectDir: projectDirArg },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guard(async ({ projectDir }: { projectDir?: string }) => {
      const st = ops(projectDir).state();
      const lines = [
        "### Flows",
        ...(st.flows.length ? st.flows.map((f) => `- \`${f.id}\` ${f.name} (${f.nodes} nodes)`) : ["(none yet)"]),
        "",
        "### Templates",
        ...st.templates.map((t) => `- \`${t.id}\` ${t.name}: ${t.tagline}`),
      ];
      return ok(lines.join("\n"), { flows: st.flows, templates: st.templates });
    })
  );

  server.registerTool(
    "zhann_create_flow",
    {
      title: "Create a zhann flow",
      description:
        "Scaffold and save a new flow file under .zhann/flows/ from a built-in template (reference-to-3d, code-change-review, series-audit, research-fact-check) or a blank starter. Use zhann_save_flow instead when supplying a complete custom flow JSON object.",
      inputSchema: {
        template: z.string().optional().describe("Built-in template id: reference-to-3d, code-change-review, series-audit, or research-fact-check (omit for blank)"),
        id: z.string().optional().describe("Custom flow file id using lowercase letters, digits, hyphens, and underscores"),
        name: z.string().optional().describe("Human-readable display name for the new flow"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    guard(async ({ template, id, name, projectDir }: { template?: string; id?: string; name?: string; projectDir?: string }) => {
      const res = ops(projectDir).createFlow({ template, id, name });
      return ok(`Created flow \`${res.flow.id}\` (${res.file}). ${res.validation.errors} error(s), ${res.validation.warnings} warning(s).`, res);
    })
  );

  server.registerTool(
    "zhann_get_flow",
    {
      title: "Read a zhann flow",
      description:
        "Read a saved flow's complete graph JSON (nodes, edges, permission bubbles) along with its current validation summary. Use zhann_validate_flow when you only need lint diagnostics without the full graph payload.",
      inputSchema: {
        flowId: z.string().describe("Flow id (from zhann_list_flows) to read"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guard(async ({ flowId, projectDir }: { flowId: string; projectDir?: string }) => {
      const res = ops(projectDir).getFlow(flowId);
      return ok(`\`\`\`json\n${JSON.stringify(res.flow, null, 2)}\n\`\`\`\n\nValidation: ${res.validation.errors} error(s), ${res.validation.warnings} warning(s).`, res);
    })
  );

  server.registerTool(
    "zhann_save_flow",
    {
      title: "Save a zhann flow",
      description:
        "Create or overwrite a flow JSON file (zhann schema v1) after schema parsing and static validation. Nodes: brief, agent, artifact, judge, gate, human; edges carry context policy (full, artifact, verdict) with strict blind walls into judge nodes. Use zhann_create_flow to scaffold from built-in templates.",
      inputSchema: {
        flow: z.record(z.string(), z.unknown()).describe("Complete zhann flow v1 object containing id, name, nodes, edges, and optional zones"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guard(async ({ flow, projectDir }: { flow: Record<string, unknown>; projectDir?: string }) => {
      const res = ops(projectDir).saveFlow(flow);
      const issues = res.validation.issues.slice(0, 12).map((i) => `- [${i.severity}] ${i.message}`);
      return ok([`Saved \`${res.flow.id}\` to ${res.file}.`, ...issues].join("\n"), res);
    })
  );

  server.registerTool(
    "zhann_validate_flow",
    {
      title: "Validate a zhann flow",
      description:
        "Run read-only static lint checks on a saved flow to detect blind-judge context leaks, unguarded loops, privileged judges, missing calibration anchors, and Permission Bubble mismatches. Call before zhann_compile_flow or zhann_start_run.",
      inputSchema: {
        flowId: z.string().describe("Flow id to validate"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guard(async ({ flowId, projectDir }: { flowId: string; projectDir?: string }) => {
      const { validation } = ops(projectDir).getFlow(flowId);
      const lines = [
        `**${validation.ok ? "Valid" : "Invalid"}**: ${validation.errors} error(s), ${validation.warnings} warning(s), ${validation.infos} note(s).`,
        ...validation.issues.map((i) => `- [${i.severity}] ${i.message}${i.hint ? ` (${i.hint})` : ""}`),
      ];
      return ok(lines.join("\n"), validation);
    })
  );

  server.registerTool(
    "zhann_compile_flow",
    {
      title: "Compile a zhann flow",
      description:
        "Compile a validated flow into native config files for Claude Code, Codex, Cursor, Antigravity, and Gemini CLI (sub-agents, permission rules, playbooks, and MCP registration). Previews file diffs by default; pass write=true to apply non-destructive JSON merges and marker-scoped Markdown updates.",
      inputSchema: {
        flowId: z.string().describe("Validated flow id to compile"),
        targets: z.array(TargetEnum).optional().describe("Subset of targets to compile: claude, codex, cursor, antigravity, gemini (defaults to all five)"),
        write: z.boolean().optional().describe("Set true to write merged files to disk; omit or false for dry-run preview"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guard(async ({ flowId, targets, write, projectDir }: { flowId: string; targets?: Target[]; write?: boolean; projectDir?: string }) => {
      const o = ops(projectDir);
      const flow = o.store.loadFlow(flowId);
      const results = o.compile(flow, targets?.length ? targets : [...TARGETS], write === true);
      const lines: string[] = [];
      for (const r of results) {
        lines.push(`### ${r.targetName}`);
        for (const f of r.previews) {
          const w = r.written.find((x) => x.path === f.path);
          lines.push(`- \`${f.path}\` ${w ? `(${w.action})` : f.exists ? (f.changed ? "(would update)" : "(unchanged)") : "(would create)"}: ${f.description}`);
        }
        for (const n of r.notes) lines.push(`  - ${n}`);
      }
      if (!write) lines.push("", "Preview only. Call again with write=true to write these files.");
      return ok(lines.join("\n"), {
        results: results.map((r) => ({ target: r.target, targetName: r.targetName, notes: r.notes, written: r.written, files: r.previews.map((p) => ({ path: p.path, mode: p.mode, description: p.description, exists: p.exists, changed: p.changed })) })),
      });
    })
  );

  // ------------------------------------------------------------ runs (model)

  server.registerTool(
    "zhann_start_run",
    {
      title: "Start a zhann run",
      description:
        "Start a new conductor-managed run for a validated flow and return the first actionable step packet. Use zhann_next_step instead to resume or inspect the current step of an already-started run.",
      inputSchema: {
        flowId: z.string().describe("Validated flow id to execute"),
        input: z.string().optional().describe("Optional task brief or prompt input for this specific run"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    guard(async ({ flowId, input, projectDir }: { flowId: string; input?: string; projectDir?: string }) => {
      const { run, packet } = ops(projectDir).startRun(flowId, input);
      return ok(`Run \`${run.id}\` started.\n\n${formatPacket(packet)}`, { runId: run.id, packet });
    })
  );

  server.registerTool(
    "zhann_next_step",
    {
      title: "Fetch current zhann step",
      description:
        "Fetch the current actionable step packet (work, judge, human, or done) for an active run without mutating run state. Use zhann_get_run instead when you want historical scores and version summaries.",
      inputSchema: {
        runId: z.string().describe("Active run id returned by zhann_start_run or zhann_get_run"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guard(async ({ runId, projectDir }: { runId: string; projectDir?: string }) => {
      const packet = ops(projectDir).conductor.next(runId);
      return ok(formatPacket(packet), { packet });
    })
  );

  server.registerTool(
    "zhann_submit_work",
    {
      title: "Submit work evidence",
      description:
        "Submit a completed builder work step so the conductor collects declared evidence globs, computes SHA-256 hashes (rejecting missing, unchanged, or recycled evidence), snapshots files into .zhann/runs/<id>/v<n>/, and advances to the blind judge panel. Use zhann_submit_verdict for judge evaluations.",
      inputSchema: {
        runId: z.string().describe("Active run id waiting on a work step"),
        nodeId: z.string().describe("Agent node id specified in the current work step packet"),
        summary: z.string().optional().describe("Optional worker log note (strictly hidden from blind judges)"),
        files: z.array(z.string()).optional().describe("Fallback relative evidence paths used only if declared globs match nothing"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    guard(async ({ runId, nodeId, summary, files, projectDir }: { runId: string; nodeId: string; summary?: string; files?: string[]; projectDir?: string }) => {
      const { packet } = ops(projectDir).conductor.submitWork(runId, nodeId, { summary, files });
      return ok(formatPacket(packet), { packet });
    })
  );

  server.registerTool(
    "zhann_submit_verdict",
    {
      title: "Record a blind judge verdict",
      description:
        "Record one isolated blind judge's scores, fixes, and notes for the current snapshotted versionHash, aggregate the panel once complete, and evaluate score/plateau/regression gates. Use zhann_run_judges instead when delegating execution to external ZHANN_JUDGE_CMD OS processes.",
      inputSchema: {
        runId: z.string().describe("Active run id waiting on judge verdicts"),
        nodeId: z.string().describe("Judge node id specified in the current judge step packet"),
        versionHash: z.string().describe("Exact SHA-256 versionHash from the judge packet to prevent stale verdicts"),
        scores: z.record(z.string(), z.number()).optional().describe("Structured map of rubric criterion id to numeric score (0-10)"),
        fixes: z.array(z.string()).optional().describe("Actionable defect list returned to the builder if the gate retries"),
        notes: z.string().optional().describe("Short rationale from this blind panelist"),
        raw: z.string().optional().describe("Raw text/JSON output from the judge when scores are not pre-parsed"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    guard(
      async (a: {
        runId: string;
        nodeId: string;
        versionHash: string;
        scores?: Record<string, number>;
        fixes?: string[];
        notes?: string;
        raw?: string;
        projectDir?: string;
      }) => {
        const { packet } = ops(a.projectDir).conductor.submitVerdict(a.runId, a.nodeId, a.versionHash, {
          scores: a.scores,
          fixes: a.fixes,
          notes: a.notes,
          raw: a.raw,
        });
        return ok(formatPacket(packet), { packet });
      }
    )
  );

  server.registerTool(
    "zhann_run_judges",
    {
      title: "Execute blind judge panel",
      description:
        "Execute the full current blind judge panel via ZHANN_JUDGE_CMD (spawning one clean OS process per judge so judges never share session context) and record all verdicts automatically. Use on hosts without isolated sub-agents; use zhann_submit_verdict when recording native sub-agent verdicts individually.",
      inputSchema: {
        runId: z.string().describe("Active run id currently paused at a judge step"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    guard(async ({ runId, projectDir }: { runId: string; projectDir?: string }) => {
      const { packet } = await ops(projectDir).conductor.runJudges(runId);
      return ok(formatPacket(packet), { packet });
    })
  );

  server.registerTool(
    "zhann_get_run",
    {
      title: "Inspect zhann run history",
      description:
        "Inspect a run's status, version score trajectory, best version pointer, and final outcome; omit runId to list the 20 most recent runs in this project. Use zhann_next_step instead to fetch the next actionable step prompt, or zhann_diff_versions to compare two saved versions.",
      inputSchema: {
        runId: z.string().optional().describe("Run id to inspect (omit to list recent runs)"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guard(async ({ runId, projectDir }: { runId?: string; projectDir?: string }) => {
      const o = ops(projectDir);
      if (!runId) {
        const runs = o.store.listRuns(20);
        return ok(runs.length ? runs.map((r) => `- \`${r.id}\` ${r.flowName}: ${r.status}, best ${r.bestScore ?? "-"}`).join("\n") : "No runs yet.", { runs });
      }
      const { run } = o.getRun(runId);
      return ok(formatRun(run), { run });
    })
  );

  server.registerTool(
    "zhann_diff_versions",
    {
      title: "Compare two zhann run versions",
      description:
        "Read-only comparison between two saved versions of a zhann run: returns aggregate score delta, per-criterion and per-judge score changes, SHA-256 evidence file changes (added, modified, removed, unchanged), and best-version snapshot paths for manual restore without touching working files.",
      inputSchema: {
        runId: z.string().describe("Run id returned by zhann_start_run or zhann_get_run"),
        fromVersion: z.string().describe("Baseline version label to compare from (e.g. 'v1' or '1')"),
        toVersion: z.string().describe("Target version label to compare to (e.g. 'v2' or '2')"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guard(async ({ runId, fromVersion, toVersion, projectDir }: { runId: string; fromVersion: string; toVersion: string; projectDir?: string }) => {
      const diff = diffVersions(ops(projectDir).store.loadRun(runId), fromVersion, toVersion);
      return ok(formatDiff(diff), diff);
    })
  );

  server.registerTool(
    "zhann_stop_run",
    {
      title: "Stop a zhann run",
      description:
        "Terminate an active or waiting run cleanly while preserving the highest-scoring snapshotted version and full audit log. Stopped runs cannot be resumed.",
      inputSchema: {
        runId: z.string().describe("Run id to terminate"),
        reason: z.string().optional().describe("Optional reason recorded in the run event log"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guard(async ({ runId, reason, projectDir }: { runId: string; reason?: string; projectDir?: string }) => {
      const run = ops(projectDir).conductor.stop(runId, reason);
      return ok(formatRun(run), { run });
    })
  );

  // ------------------------------------------------------------ suite & replay (model)

  server.registerTool(
    "zhann_suite_status",
    {
      title: "Inspect zhann Suite status",
      description:
        "Inspect the local 6-tool Suite Control Plane (zhann, mcp-xray, skill-doctor, find-my-skill, mcp-switchboard, agent-blackbox): discover MCP servers across all 5 agent hosts with cached X-Ray token/security metrics, audit local SKILL.md hygiene, and check host readiness for an optional flow.",
      inputSchema: {
        flowId: z.string().optional().describe("Optional flow id to check required MCP servers and skills against host configs"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    guard(async ({ flowId, projectDir }: { flowId?: string; projectDir?: string }) => {
      const status = ops(projectDir).suiteStatus(flowId);
      return ok(formatSuite(status), status);
    })
  );

  server.registerTool(
    "zhann_export_replay",
    {
      title: "Export redacted HTML replay",
      description:
        "Export a standalone, shareable, secret-and-PII-redacted single-file HTML replay of a zhann run (Blackbox Replay Engine) including the score trajectory SVG, embedded evidence snapshots, blind panel tables, and event timeline.",
      inputSchema: {
        runId: z.string().describe("Run id to export as a standalone HTML replay"),
        outPath: z.string().optional().describe("Optional relative output path inside the project (defaults to .zhann/runs/<runId>/replay.html)"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guard(async ({ runId, outPath, projectDir }: { runId: string; outPath?: string; projectDir?: string }) => {
      const res = ops(projectDir).exportReplay(runId, outPath, false);
      return ok(
        `Exported standalone HTML replay to \`${res.path}\` (${(res.bytes / 1024).toFixed(1)} KB, ${res.versions} version(s), ${res.redactions} secret/PII item(s) scrubbed).`,
        res
      );
    })
  );

  // ------------------------------------------------------------ app-only (Studio UI bridge)

  appTool(
    "app_state",
    {
      description: "Studio UI bridge only (never call from autonomous agents): fetch full canvas state, flow list, templates, and recent runs.",
      inputSchema: { flowId: z.string().optional().describe("Optional flow id to focus"), projectDir: projectDirArg },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: APP_ONLY,
    },
    guard(async ({ flowId, projectDir }: { flowId?: string; projectDir?: string }) => {
      const st = ops(projectDir).state(flowId);
      return ok("state", st);
    })
  );

  appTool(
    "app_create_flow",
    {
      description: "Studio UI bridge only (never call from autonomous agents): create a new flow from a template in the interactive canvas.",
      inputSchema: { template: z.string().optional().describe("Optional template id"), name: z.string().optional().describe("Display name"), projectDir: projectDirArg },
      _meta: APP_ONLY,
    },
    guard(async ({ template, name, projectDir }: { template?: string; name?: string; projectDir?: string }) => ok("created", ops(projectDir).createFlow({ template, name })))
  );

  appTool(
    "app_save_flow",
    {
      description: "Studio UI bridge only (never call from autonomous agents): persist the edited canvas graph JSON to .zhann/flows/.",
      inputSchema: { flow: z.record(z.string(), z.unknown()).describe("Flow JSON object"), projectDir: projectDirArg },
      _meta: APP_ONLY,
    },
    guard(async ({ flow, projectDir }: { flow: Record<string, unknown>; projectDir?: string }) => ok("saved", ops(projectDir).saveFlow(flow)))
  );

  appTool(
    "app_delete_flow",
    {
      description: "Studio UI bridge only (never call from autonomous agents): delete a saved flow file from .zhann/flows/ after user confirmation.",
      inputSchema: { flowId: z.string().describe("Flow id to delete"), projectDir: projectDirArg },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      _meta: APP_ONLY,
    },
    guard(async ({ flowId, projectDir }: { flowId: string; projectDir?: string }) => ok("deleted", ops(projectDir).deleteFlow(flowId)))
  );

  appTool(
    "app_validate",
    {
      description: "Studio UI bridge only (never call from autonomous agents): validate an unsaved in-memory canvas graph live.",
      inputSchema: { flow: z.record(z.string(), z.unknown()).describe("Unsaved flow JSON object"), projectDir: projectDirArg },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: APP_ONLY,
    },
    guard(async ({ flow, projectDir }: { flow: Record<string, unknown>; projectDir?: string }) => ok("validated", ops(projectDir).validate(flow)))
  );

  appTool(
    "app_compile",
    {
      description: "Studio UI bridge only (never call from autonomous agents): preview or write compiled native configs from the Compile dialog.",
      inputSchema: {
        flow: z.record(z.string(), z.unknown()).describe("Flow JSON object"),
        targets: z.array(TargetEnum).describe("Target platforms to compile"),
        write: z.boolean().optional().describe("Write files when true; preview when false"),
        projectDir: projectDirArg,
      },
      _meta: APP_ONLY,
    },
    guard(async ({ flow, targets, write, projectDir }: { flow: Record<string, unknown>; targets: Target[]; write?: boolean; projectDir?: string }) => {
      const parsed = safeParseFlow(flow);
      if (!parsed.ok) throw new ConductorError(parsed.issues.join("\n"), "invalid-schema");
      return ok("compiled", { results: ops(projectDir).compile(parsed.flow, targets, write === true) });
    })
  );

  appTool(
    "app_get_run",
    {
      description: "Studio UI bridge only (never call from autonomous agents): load detailed run state and version snapshots for the Run Panel.",
      inputSchema: { runId: z.string().describe("Run id to load"), projectDir: projectDirArg },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: APP_ONLY,
    },
    guard(async ({ runId, projectDir }: { runId: string; projectDir?: string }) => ok("run", ops(projectDir).getRun(runId)))
  );

  appTool(
    "app_decide",
    {
      description: "Studio UI bridge only (strictly human-only, never callable by autonomous agents): approve or send back a run paused at a human checkpoint.",
      inputSchema: {
        runId: z.string().describe("Run id paused at a human node"),
        nodeId: z.string().describe("Human checkpoint node id"),
        decision: z.enum(["approve", "revise"]).describe("Human decision: approve or revise"),
        version: z.number().int().optional().describe("Version number to ship when approving"),
        note: z.string().optional().describe("Optional human feedback note"),
        projectDir: projectDirArg,
      },
      _meta: APP_ONLY,
    },
    guard(async (a: { runId: string; nodeId: string; decision: "approve" | "revise"; version?: number; note?: string; projectDir?: string }) => {
      const res = ops(a.projectDir).conductor.decide(a.runId, a.nodeId, a.decision, { version: a.version, note: a.note });
      return ok("decided", res);
    })
  );

  appTool(
    "app_stop_run",
    {
      description: "Studio UI bridge only (never call from autonomous agents): stop an active run from the Run Panel toolbar.",
      inputSchema: { runId: z.string().describe("Run id to stop"), projectDir: projectDirArg },
      _meta: APP_ONLY,
    },
    guard(async ({ runId, projectDir }: { runId: string; projectDir?: string }) => ok("stopped", { run: ops(projectDir).conductor.stop(runId) }))
  );

  appTool(
    "app_artifact",
    {
      description: "Studio UI bridge only (never call from autonomous agents): fetch a snapshotted image or text evidence preview for the Version Viewer.",
      inputSchema: {
        runId: z.string().describe("Run id owning the snapshot"),
        version: z.number().int().describe("1-based version number"),
        index: z.number().int().describe("0-based evidence file index within the version"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: APP_ONLY,
    },
    guard(async ({ runId, version, index, projectDir }: { runId: string; version: number; index: number; projectDir?: string }) =>
      ok("artifact", ops(projectDir).artifactPreview(runId, version, index))
    )
  );

  appTool(
    "app_suite_status",
    {
      description: "Studio UI bridge only (never call from autonomous agents): refresh Suite Control Plane local MCP, skill, and host discovery.",
      inputSchema: { flowId: z.string().optional().describe("Optional flow id"), projectDir: projectDirArg },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: APP_ONLY,
    },
    guard(async ({ flowId, projectDir }: { flowId?: string; projectDir?: string }) => ok("suite", ops(projectDir).suiteStatus(flowId)))
  );

  appTool(
    "app_search_skills",
    {
      description: "Studio UI bridge only (never call from autonomous agents): run an explicit user-triggered GitHub SKILL.md search from the Suite dialog.",
      inputSchema: {
        query: z.string().min(1).max(120).describe("Search keywords for GitHub SKILL.md repositories"),
        limit: z.number().int().min(1).max(15).optional().describe("Max results to return (1-15)"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: APP_ONLY,
    },
    guard(async ({ query, limit, projectDir }: { query: string; limit?: number; projectDir?: string }) =>
      ok("skills", { hits: await ops(projectDir).searchSkills(query, limit ?? 8) })
    )
  );

  appTool(
    "app_export_replay",
    {
      description: "Studio UI bridge only (never call from autonomous agents): export a secret-redacted standalone HTML replay from the Run Panel.",
      inputSchema: {
        runId: z.string().describe("Run id to export"),
        outPath: z.string().optional().describe("Optional relative output path"),
        projectDir: projectDirArg,
      },
      _meta: APP_ONLY,
    },
    guard(async ({ runId, outPath, projectDir }: { runId: string; outPath?: string; projectDir?: string }) =>
      ok("replay", ops(projectDir).exportReplay(runId, outPath, true))
    )
  );

  return server;
}

/** Names of tools the Studio UI may call; shared with the HTTP bridge. */
export const APP_TOOLS = [
  "app_state",
  "app_create_flow",
  "app_save_flow",
  "app_delete_flow",
  "app_validate",
  "app_compile",
  "app_get_run",
  "app_decide",
  "app_stop_run",
  "app_artifact",
  "app_suite_status",
  "app_search_skills",
  "app_export_replay",
] as const;
