import fs from "node:fs";
import path from "node:path";
import { McpServer, type RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getUiCapability } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { TARGETS, type Target } from "../core/compile.js";
import { ConductorError } from "../core/conductor.js";
import { safeParseFlow } from "../shared/schema.js";
import { Ops, VERSION, formatPacket, formatRun, formatSuite, resolveProjectDir } from "./ops.js";

/** Terminal agents that list every tool to the model and never render MCP Apps. */
const NON_UI_CLIENTS = /\b(?:claude-code|codex|cursor|gemini-cli|opencode|aider|continue|cline|zed)\b/i;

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

  // App-only tools are hidden from the model by hosts that render MCP Apps. Hosts that do not
  // (terminal agents) would show them to the model, including the human-only app_decide. Turn
  // them off there; the standalone Studio talks to its own in-process server instead.
  server.server.oninitialized = () => {
    if (process.env.ZHANN_FORCE_APP_TOOLS === "1") return;
    const caps = server.server.getClientCapabilities();
    if (getUiCapability(caps)) return;
    const name = server.server.getClientVersion()?.name ?? "";
    if (NON_UI_CLIENTS.test(name)) for (const t of appTools) t.disable();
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
      title: "zhann Studio",
      description:
        "Open the zhann visual canvas. Design agent flows as a bubble diagram: agents inside permission bubbles, blind judges that only see evidence, score gates with plateau and regression detection, and human checkpoints. Also shows live runs with score history and every version's evidence.",
      inputSchema: {
        flowId: z.string().optional().describe("Flow to open"),
        runId: z.string().optional().describe("Run to show in the run panel"),
        projectDir: projectDirArg,
      },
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
      description: "List the flows saved in this project and the built-in templates.",
      inputSchema: { projectDir: projectDirArg },
      annotations: { readOnlyHint: true },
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
      description: "Create a flow from a template (reference-to-3d, code-change-review, series-audit, research-fact-check) or a blank one.",
      inputSchema: {
        template: z.string().optional(),
        id: z.string().optional().describe("Flow id (lowercase, - and _)"),
        name: z.string().optional(),
        projectDir: projectDirArg,
      },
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
      description: "Return a flow's JSON and its validation report.",
      inputSchema: { flowId: z.string(), projectDir: projectDirArg },
      annotations: { readOnlyHint: true },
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
        "Create or replace a flow from JSON (zhann format 1). Nodes: brief, agent, artifact, judge, gate, human. Edges carry a context policy: full, artifact (only evidence files), verdict (only scores and fixes). Judges may only receive artifact edges from artifact nodes. Gates output pass/retry/escalate; human nodes output approve/revise.",
      inputSchema: { flow: z.record(z.string(), z.unknown()).describe("The full flow object"), projectDir: projectDirArg },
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
      description: "Lint a flow: blind-judge leaks, unguarded loops, privileged judges, missing anchors, permission mismatches.",
      inputSchema: { flowId: z.string(), projectDir: projectDirArg },
      annotations: { readOnlyHint: true },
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
        "Compile a flow into native config for Claude Code, Codex, Cursor, Antigravity and Gemini CLI: sub-agents, permission rules, playbooks and MCP registration. Previews by default; set write=true to write the files (JSON files are merged, AGENTS.md/GEMINI.md sections are replaced between markers).",
      inputSchema: {
        flowId: z.string(),
        targets: z.array(TargetEnum).optional().describe("Default: all five"),
        write: z.boolean().optional(),
        projectDir: projectDirArg,
      },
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
      description: "Start running a flow. Returns the first step packet. The conductor owns the state and the gates; follow the packets.",
      inputSchema: { flowId: z.string(), input: z.string().optional().describe("Optional run input from the user"), projectDir: projectDirArg },
    },
    guard(async ({ flowId, input, projectDir }: { flowId: string; input?: string; projectDir?: string }) => {
      const { run, packet } = ops(projectDir).startRun(flowId, input);
      return ok(`Run \`${run.id}\` started.\n\n${formatPacket(packet)}`, { runId: run.id, packet });
    })
  );

  server.registerTool(
    "zhann_next_step",
    {
      title: "Current zhann step",
      description: "Return the packet for the run's current step (work, judge, human or done).",
      inputSchema: { runId: z.string(), projectDir: projectDirArg },
      annotations: { readOnlyHint: true },
    },
    guard(async ({ runId, projectDir }: { runId: string; projectDir?: string }) => {
      const packet = ops(projectDir).conductor.next(runId);
      return ok(formatPacket(packet), { packet });
    })
  );

  server.registerTool(
    "zhann_submit_work",
    {
      title: "Submit work to zhann",
      description:
        "Submit the result of a work step. The conductor collects the evidence files from the paths the flow declares, hashes them, rejects missing or unchanged evidence, snapshots the version and moves on.",
      inputSchema: {
        runId: z.string(),
        nodeId: z.string(),
        summary: z.string().optional().describe("Short note for the run log. Judges never see it."),
        files: z.array(z.string()).optional().describe("Explicit evidence files, used only if the declared globs match nothing"),
        projectDir: projectDirArg,
      },
    },
    guard(async ({ runId, nodeId, summary, files, projectDir }: { runId: string; nodeId: string; summary?: string; files?: string[]; projectDir?: string }) => {
      const { packet } = ops(projectDir).conductor.submitWork(runId, nodeId, { summary, files });
      return ok(formatPacket(packet), { packet });
    })
  );

  server.registerTool(
    "zhann_submit_verdict",
    {
      title: "Submit a blind verdict",
      description:
        "Submit one blind judge's verdict for the current version. Pass the judge's JSON as scores/fixes/notes, or the raw reply text as raw. versionHash must match the evidence the judge reviewed.",
      inputSchema: {
        runId: z.string(),
        nodeId: z.string(),
        versionHash: z.string(),
        scores: z.record(z.string(), z.number()).optional(),
        fixes: z.array(z.string()).optional(),
        notes: z.string().optional(),
        raw: z.string().optional(),
        projectDir: projectDirArg,
      },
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
      title: "Run blind judges in separate processes",
      description:
        "Run the current judge panel through ZHANN_JUDGE_CMD, one separate process per judge, so judges never share this session's context. Use this on hosts without isolated sub-agents.",
      inputSchema: { runId: z.string(), projectDir: projectDirArg },
    },
    guard(async ({ runId, projectDir }: { runId: string; projectDir?: string }) => {
      const { packet } = await ops(projectDir).conductor.runJudges(runId);
      return ok(formatPacket(packet), { packet });
    })
  );

  server.registerTool(
    "zhann_get_run",
    {
      title: "zhann run status",
      description: "Show a run's status, score history, best version and outcome. Without runId, lists recent runs.",
      inputSchema: { runId: z.string().optional(), projectDir: projectDirArg },
      annotations: { readOnlyHint: true },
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
    "zhann_stop_run",
    {
      title: "Stop a zhann run",
      description: "Stop a run. The best version so far is kept.",
      inputSchema: { runId: z.string(), reason: z.string().optional(), projectDir: projectDirArg },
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
      title: "zhann Suite status",
      description:
        "Inspect the unified 6-tool suite (zhann, mcp-xray, skill-doctor, find-my-skill, mcp-switchboard, agent-blackbox), discover configured MCP servers across all 5 hosts with cached X-Ray token metrics, audit local SKILL.md skills, and check host readiness for a flow.",
      inputSchema: {
        flowId: z.string().optional().describe("Optional flow id to check MCP server and skill readiness against"),
        projectDir: projectDirArg,
      },
      annotations: { readOnlyHint: true },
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
        "Export a standalone, shareable, secret-and-PII-redacted HTML replay of a zhann run (Blackbox Replay Engine) containing the score trajectory, version snapshots, blind panel tables, and event timeline.",
      inputSchema: {
        runId: z.string(),
        outPath: z.string().optional().describe("Relative output path inside the project (default: .zhann/runs/<runId>/replay.html)"),
        projectDir: projectDirArg,
      },
    },
    guard(async ({ runId, outPath, projectDir }: { runId: string; outPath?: string; projectDir?: string }) => {
      const res = ops(projectDir).exportReplay(runId, outPath, false);
      return ok(
        `Exported standalone HTML replay to \`${res.path}\` (${(res.bytes / 1024).toFixed(1)} KB, ${res.versions} version(s), ${res.redactions} secret/PII item(s) scrubbed).`,
        res
      );
    })
  );

  // ------------------------------------------------------------ app-only

  appTool(
    "app_state",
    { description: "Studio state", inputSchema: { flowId: z.string().optional(), projectDir: projectDirArg }, _meta: APP_ONLY },
    guard(async ({ flowId, projectDir }: { flowId?: string; projectDir?: string }) => {
      const st = ops(projectDir).state(flowId);
      return ok("state", st);
    })
  );

  appTool(
    "app_create_flow",
    { description: "Create flow", inputSchema: { template: z.string().optional(), name: z.string().optional(), projectDir: projectDirArg }, _meta: APP_ONLY },
    guard(async ({ template, name, projectDir }: { template?: string; name?: string; projectDir?: string }) => ok("created", ops(projectDir).createFlow({ template, name })))
  );

  appTool(
    "app_save_flow",
    { description: "Save flow", inputSchema: { flow: z.record(z.string(), z.unknown()), projectDir: projectDirArg }, _meta: APP_ONLY },
    guard(async ({ flow, projectDir }: { flow: Record<string, unknown>; projectDir?: string }) => ok("saved", ops(projectDir).saveFlow(flow)))
  );

  appTool(
    "app_delete_flow",
    { description: "Delete flow", inputSchema: { flowId: z.string(), projectDir: projectDirArg }, _meta: APP_ONLY },
    guard(async ({ flowId, projectDir }: { flowId: string; projectDir?: string }) => ok("deleted", ops(projectDir).deleteFlow(flowId)))
  );

  appTool(
    "app_validate",
    { description: "Validate unsaved flow", inputSchema: { flow: z.record(z.string(), z.unknown()), projectDir: projectDirArg }, _meta: APP_ONLY },
    guard(async ({ flow, projectDir }: { flow: Record<string, unknown>; projectDir?: string }) => ok("validated", ops(projectDir).validate(flow)))
  );

  appTool(
    "app_compile",
    {
      description: "Compile preview or write",
      inputSchema: { flow: z.record(z.string(), z.unknown()), targets: z.array(TargetEnum), write: z.boolean().optional(), projectDir: projectDirArg },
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
    { description: "Run state", inputSchema: { runId: z.string(), projectDir: projectDirArg }, _meta: APP_ONLY },
    guard(async ({ runId, projectDir }: { runId: string; projectDir?: string }) => ok("run", ops(projectDir).getRun(runId)))
  );

  appTool(
    "app_decide",
    {
      description: "Human decision at a checkpoint. App only: agents cannot call this.",
      inputSchema: {
        runId: z.string(),
        nodeId: z.string(),
        decision: z.enum(["approve", "revise"]),
        version: z.number().int().optional(),
        note: z.string().optional(),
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
    { description: "Stop run", inputSchema: { runId: z.string(), projectDir: projectDirArg }, _meta: APP_ONLY },
    guard(async ({ runId, projectDir }: { runId: string; projectDir?: string }) => ok("stopped", { run: ops(projectDir).conductor.stop(runId) }))
  );

  appTool(
    "app_artifact",
    {
      description: "Evidence preview",
      inputSchema: { runId: z.string(), version: z.number().int(), index: z.number().int(), projectDir: projectDirArg },
      _meta: APP_ONLY,
    },
    guard(async ({ runId, version, index, projectDir }: { runId: string; version: number; index: number; projectDir?: string }) =>
      ok("artifact", ops(projectDir).artifactPreview(runId, version, index))
    )
  );

  appTool(
    "app_suite_status",
    {
      description: "Suite control plane discovery",
      inputSchema: { flowId: z.string().optional(), projectDir: projectDirArg },
      _meta: APP_ONLY,
    },
    guard(async ({ flowId, projectDir }: { flowId?: string; projectDir?: string }) => ok("suite", ops(projectDir).suiteStatus(flowId)))
  );

  appTool(
    "app_search_skills",
    {
      description: "Search GitHub for SKILL.md repos (explicit user action)",
      inputSchema: { query: z.string().min(1).max(120), limit: z.number().int().min(1).max(15).optional(), projectDir: projectDirArg },
      _meta: APP_ONLY,
    },
    guard(async ({ query, limit, projectDir }: { query: string; limit?: number; projectDir?: string }) =>
      ok("skills", { hits: await ops(projectDir).searchSkills(query, limit ?? 8) })
    )
  );

  appTool(
    "app_export_replay",
    {
      description: "Export redacted HTML replay of a run",
      inputSchema: { runId: z.string(), outPath: z.string().optional(), projectDir: projectDirArg },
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
