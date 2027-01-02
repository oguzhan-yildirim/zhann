import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TARGETS, type Target } from "../core/compile.js";
import { flowToMermaid } from "../core/mermaid.js";
import { safeParseFlow, type Flow } from "../shared/schema.js";
import { diffVersions, formatDiff } from "./diff.js";
import { createZhannServer } from "./mcp-server.js";
import { Ops, VERSION, formatRun, formatSuite } from "./ops.js";
import { startStudio } from "./studio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const VALUE_FLAGS = new Set(["project", "project-dir", "data-dir", "app-html", "target", "targets", "template", "name", "port", "version-n", "note", "out"]);

function parseArgs(argv: string[]) {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (VALUE_FLAGS.has(key) && next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else flags[key] = true;
      }
    } else if (a === "-h") flags.help = true;
    else if (a === "-v") flags.version = true;
    else positionals.push(a);
  }
  return { command: positionals[0], rest: positionals.slice(1), flags };
}

const C = process.stdout.isTTY && !process.env.NO_COLOR
  ? { dim: (s: string) => `\x1b[2m${s}\x1b[0m`, bold: (s: string) => `\x1b[1m${s}\x1b[0m`, red: (s: string) => `\x1b[31m${s}\x1b[0m`, yellow: (s: string) => `\x1b[33m${s}\x1b[0m`, green: (s: string) => `\x1b[32m${s}\x1b[0m`, violet: (s: string) => `\x1b[35m${s}\x1b[0m` }
  : { dim: (s: string) => s, bold: (s: string) => s, red: (s: string) => s, yellow: (s: string) => s, green: (s: string) => s, violet: (s: string) => s };

function help() {
  console.log(`${C.bold(`zhann ${VERSION}`)}  visual agent flows with blind judges, score gates and permission bubbles

${C.bold("Usage")}
  zhann                         Start the MCP server on stdio (what hosts run)
  zhann studio [flow]           Open the visual canvas in your browser
  zhann init [--template id]    Create a flow in .zhann/flows (templates: zhann templates)
  zhann templates               List built-in templates
  zhann validate <flow>         Lint a flow (flow id or path to a .json file)
  zhann compile <flow> --target ${TARGETS.join(",")}|all [--write]
  zhann mermaid <flow> [--lr] [--fence] [--out file.md]         Export flow as Mermaid diagram
  zhann runs                    List recent runs
  zhann run <runId>             Show a run's score history
  zhann diff <runId> <vA> <vB>  Compare scores and evidence between versions (e.g. v1 v2)
  zhann replay <runId> [--out file.html]                        Export redacted HTML replay
  zhann suite [flow]            Inspect 6-tool suite, MCP X-Ray, Skill Doctor & host readiness
  zhann approve <runId> <node> [--version-n N] [--note "..."]   Human checkpoint: approve
  zhann revise  <runId> <node> --note "..."                     Human checkpoint: send back
  zhann stop <runId>            Stop a run, keeping the best version

${C.bold("Options")}
  --project <dir>   Project directory holding .zhann/ (default: current directory)
  --port <n>        Studio port (default 4747)
  --no-open         Do not open a browser for studio
  --json            Machine-readable output
  -h, --help        Help        -v, --version   Version

${C.bold("Environment")}
  ZHANN_PROJECT_DIR      Default project directory for the MCP server
  ZHANN_JUDGE_CMD        Command that runs one blind judge (prompt on stdin, reply on stdout)
  ZHANN_JUDGE_TIMEOUT_MS Judge timeout (default 600000)
`);
}

function str(flags: Record<string, string | boolean>, ...keys: string[]): string | undefined {
  for (const k of keys) if (typeof flags[k] === "string" && (flags[k] as string).length) return flags[k] as string;
  return undefined;
}

function loadFlowArg(ops: Ops, arg: string | undefined): Flow {
  if (!arg) throw new Error("Which flow? Pass a flow id or a path to a .json file.");
  if (arg.endsWith(".json") && fs.existsSync(arg)) {
    const res = safeParseFlow(JSON.parse(fs.readFileSync(arg, "utf8")));
    if (!res.ok) throw new Error(`Invalid flow file:\n${res.issues.join("\n")}`);
    return res.flow;
  }
  return ops.store.loadFlow(arg);
}

async function main() {
  const { command, rest, flags } = parseArgs(process.argv.slice(2));
  if (flags.version) {
    console.log(VERSION);
    return;
  }
  if (flags.help || command === "help") {
    help();
    return;
  }

  const explicitProject = str(flags, "project", "project-dir") ?? process.env.ZHANN_PROJECT_DIR;
  const fallbackData = str(flags, "data-dir");
  const cwd = process.cwd();
  const isRootOrUnusable = path.resolve(cwd) === path.parse(path.resolve(cwd)).root || path.resolve(cwd) === path.resolve(os.homedir());
  const projectDir = path.resolve(explicitProject ?? (isRootOrUnusable && fallbackData ? fallbackData : cwd));
  const appHtmlPath = path.resolve(str(flags, "app-html") ?? path.join(__dirname, "studio.html"));
  const json = flags.json === true;

  if (!command || command === "mcp" || flags.stdio) {
    if (command && command !== "mcp") throw new Error(`Unknown command "${command}" with --stdio`);
    const server = createZhannServer({ projectDir, appHtmlPath });
    await server.connect(new StdioServerTransport());
    return;
  }

  const ops = new Ops(projectDir);

  switch (command) {
    case "studio": {
      const handle = await startStudio({
        projectDir,
        appHtmlPath,
        port: Number(str(flags, "port") ?? 4747),
        flowId: rest[0],
        open: flags["no-open"] !== true,
      });
      console.log(`${C.violet("zhann studio")}  ${handle.url}`);
      console.log(C.dim(`project: ${projectDir}  ·  Ctrl+C to stop`));
      const stop = async () => {
        await handle.close();
        process.exit(0);
      };
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
      return;
    }
    case "templates": {
      const st = ops.state();
      if (json) console.log(JSON.stringify(st.templates, null, 2));
      else for (const t of st.templates) console.log(`${C.bold(t.id.padEnd(22))} ${t.tagline}`);
      return;
    }
    case "init": {
      const res = ops.createFlow({ template: str(flags, "template") ?? "reference-to-3d", name: str(flags, "name"), id: rest[0] });
      if (json) console.log(JSON.stringify({ id: res.flow.id, file: res.file }, null, 2));
      else {
        console.log(`${C.green("created")} ${res.file}`);
        console.log(C.dim(`next: zhann studio ${res.flow.id}`));
      }
      return;
    }
    case "validate": {
      // Read flow files raw so schema errors are reported (exit 2) instead of crashing (exit 1).
      const arg = rest[0];
      const raw: unknown = arg?.endsWith(".json") && fs.existsSync(arg) ? JSON.parse(fs.readFileSync(arg, "utf8")) : loadFlowArg(ops, arg);
      const report = ops.validate(raw);
      const name = typeof (raw as { name?: unknown })?.name === "string" ? (raw as { name: string }).name : String(arg);
      if (json) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`${C.bold(name)}  ${report.ok ? C.green("valid") : C.red("invalid")}  ${report.errors} error(s), ${report.warnings} warning(s), ${report.infos} note(s)`);
        for (const i of report.issues) {
          const tag = i.severity === "error" ? C.red("error  ") : i.severity === "warning" ? C.yellow("warning") : C.dim("note   ");
          console.log(`  ${tag} ${i.message}`);
          if (i.hint) console.log(`          ${C.dim(i.hint)}`);
        }
      }
      process.exitCode = report.ok ? 0 : 2;
      return;
    }
    case "compile": {
      const flow = loadFlowArg(ops, rest[0]);
      const raw = str(flags, "target", "targets") ?? "all";
      const targets = (raw === "all" ? [...TARGETS] : raw.split(",").map((s) => s.trim())) as Target[];
      for (const t of targets) if (!(TARGETS as readonly string[]).includes(t)) throw new Error(`Unknown target "${t}". Use: ${TARGETS.join(", ")}, all`);
      const results = ops.compile(flow, targets, flags.write === true);
      if (json) {
        console.log(JSON.stringify(results.map((r) => ({ target: r.target, written: r.written, files: r.previews.map((p) => ({ path: p.path, exists: p.exists, changed: p.changed })) })), null, 2));
        return;
      }
      for (const r of results) {
        console.log(C.bold(r.targetName));
        for (const p of r.previews) {
          const w = r.written.find((x) => x.path === p.path);
          const state = w ? w.action : p.exists ? (p.changed ? "would update" : "unchanged") : "would create";
          console.log(`  ${state.padEnd(13)} ${p.path}`);
        }
        for (const n of r.notes) console.log(C.dim(`  · ${n}`));
      }
      if (flags.write !== true) console.log(C.dim("\npreview only, add --write to write the files"));
      return;
    }
    case "mermaid": {
      const flow = loadFlowArg(ops, rest[0]);
      const diagram = flowToMermaid(flow, {
        direction: flags.lr === true ? "LR" : "TD",
        fenced: flags.fence === true,
      });
      const outPath = str(flags, "out");
      if (outPath) {
        const abs = path.resolve(projectDir, outPath);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, diagram, "utf8");
        console.log(`${C.green("exported")} ${abs}`);
      } else {
        process.stdout.write(diagram);
      }
      return;
    }
    case "runs": {
      const runs = ops.store.listRuns(30);
      if (json) console.log(JSON.stringify(runs, null, 2));
      else if (!runs.length) console.log("No runs yet.");
      else for (const r of runs) console.log(`${r.id}  ${r.status.padEnd(13)} best ${String(r.bestScore ?? "-").padEnd(5)} ${r.flowName}`);
      return;
    }
    case "run": {
      const { run } = ops.getRun(need(rest[0], "run id"));
      console.log(json ? JSON.stringify(run, null, 2) : formatRun(run));
      return;
    }
    case "diff": {
      if (rest.length !== 3) throw new Error("Usage: zhann diff <runId> <vA> <vB> [--json]");
      const diff = diffVersions(ops.store.loadRun(rest[0]), rest[1], rest[2]);
      console.log(json ? JSON.stringify(diff, null, 2) : formatDiff(diff));
      return;
    }
    case "approve":
    case "revise": {
      const runId = need(rest[0], "run id");
      const nodeId = need(rest[1], "node id");
      const n = str(flags, "version-n");
      const res = ops.conductor.decide(runId, nodeId, command, { version: n ? Number(n) : undefined, note: str(flags, "note") });
      console.log(json ? JSON.stringify(res.packet, null, 2) : `${C.green(command === "approve" ? "approved" : "sent back")}  ${formatRun(res.run).split("\n")[1]}`);
      return;
    }
    case "stop": {
      const run = ops.conductor.stop(need(rest[0], "run id"));
      console.log(json ? JSON.stringify(run, null, 2) : formatRun(run));
      return;
    }
    case "suite": {
      const status = ops.suiteStatus(rest[0]);
      console.log(json ? JSON.stringify(status, null, 2) : formatSuite(status));
      return;
    }
    case "replay": {
      const res = ops.exportReplay(need(rest[0], "run id"), str(flags, "out"), false);
      if (json) console.log(JSON.stringify(res, null, 2));
      else console.log(`${C.green("exported")} ${res.path}  ${C.dim(`${(res.bytes / 1024).toFixed(1)} KB · ${res.versions} versions · ${res.redactions} secrets/PII scrubbed`)}`);
      return;
    }
    default:
      console.error(`Unknown command "${command}". Run zhann --help.`);
      process.exitCode = 1;
  }
}

function need(v: string | undefined, what: string): string {
  if (!v) throw new Error(`Missing ${what}.`);
  return v;
}

main().catch((err) => {
  console.error(C.red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
