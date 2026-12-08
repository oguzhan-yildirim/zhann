import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { safeParseFlow, type Flow } from "../shared/schema.js";
import type { RunState, RunSummary } from "../shared/run.js";

export const ZHANN_DIR = ".zhann";

function atomicWrite(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, file);
}

export interface FlowListing {
  id: string;
  name: string;
  description: string;
  nodes: number;
  updatedAt?: string;
  file: string;
}

/** File-backed storage for flows and runs under <project>/.zhann */
export class Store {
  readonly projectDir: string;
  readonly root: string;

  constructor(projectDir: string) {
    this.projectDir = path.resolve(projectDir);
    this.root = path.join(this.projectDir, ZHANN_DIR);
  }

  get flowsDir() {
    return path.join(this.root, "flows");
  }

  get runsDir() {
    return path.join(this.root, "runs");
  }

  flowFile(id: string) {
    return path.join(this.flowsDir, `${safeId(id)}.zhann.json`);
  }

  listFlows(): FlowListing[] {
    if (!fs.existsSync(this.flowsDir)) return [];
    const out: FlowListing[] = [];
    for (const f of fs.readdirSync(this.flowsDir)) {
      if (!f.endsWith(".zhann.json")) continue;
      const file = path.join(this.flowsDir, f);
      try {
        const res = safeParseFlow(JSON.parse(fs.readFileSync(file, "utf8")));
        if (!res.ok) continue;
        out.push({
          id: res.flow.id,
          name: res.flow.name,
          description: res.flow.description,
          nodes: res.flow.nodes.length,
          updatedAt: res.flow.meta.updatedAt,
          file: path.relative(this.projectDir, file),
        });
      } catch {
        // skip unreadable files
      }
    }
    return out.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }

  loadFlow(id: string): Flow {
    const file = this.flowFile(id);
    if (!fs.existsSync(file)) throw new Error(`Flow "${id}" not found in ${path.relative(this.projectDir, this.flowsDir) || "."}`);
    const res = safeParseFlow(JSON.parse(fs.readFileSync(file, "utf8")));
    if (!res.ok) throw new Error(`Flow "${id}" is invalid:\n${res.issues.join("\n")}`);
    return res.flow;
  }

  saveFlow(flow: Flow): string {
    const stamped: Flow = { ...flow, meta: { ...flow.meta, updatedAt: new Date().toISOString() } };
    const file = this.flowFile(flow.id);
    atomicWrite(file, `${JSON.stringify(stamped, null, 2)}\n`);
    return file;
  }

  deleteFlow(id: string): boolean {
    const file = this.flowFile(id);
    if (!fs.existsSync(file)) return false;
    fs.rmSync(file);
    return true;
  }

  runDir(id: string) {
    return path.join(this.runsDir, safeId(id));
  }

  saveRun(state: RunState) {
    atomicWrite(path.join(this.runDir(state.id), "run.json"), `${JSON.stringify(state, null, 2)}\n`);
  }

  saveRunFlow(runId: string, flow: Flow) {
    atomicWrite(path.join(this.runDir(runId), "flow.json"), `${JSON.stringify(flow, null, 2)}\n`);
  }

  loadRunFlow(runId: string): Flow {
    const file = path.join(this.runDir(runId), "flow.json");
    const res = safeParseFlow(JSON.parse(fs.readFileSync(file, "utf8")));
    if (!res.ok) throw new Error(`Run "${runId}" has an invalid flow snapshot.`);
    return res.flow;
  }

  loadRun(id: string): RunState {
    const file = path.join(this.runDir(id), "run.json");
    if (!fs.existsSync(file)) throw new Error(`Run "${id}" not found.`);
    return JSON.parse(fs.readFileSync(file, "utf8")) as RunState;
  }

  listRuns(limit = 50): RunSummary[] {
    if (!fs.existsSync(this.runsDir)) return [];
    const out: RunSummary[] = [];
    for (const d of fs.readdirSync(this.runsDir)) {
      const file = path.join(this.runsDir, d, "run.json");
      if (!fs.existsSync(file)) continue;
      try {
        const s = JSON.parse(fs.readFileSync(file, "utf8")) as RunState;
        const best = s.bestVersion ? s.versions.find((v) => v.n === s.bestVersion) : undefined;
        out.push({
          id: s.id,
          flowId: s.flowId,
          flowName: s.flowName,
          status: s.status,
          iteration: s.iteration,
          bestScore: best?.score,
          bestVersion: s.bestVersion,
          versions: s.versions.length,
          updatedAt: s.updatedAt,
        });
      } catch {
        // skip
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);
  }
}

export function safeId(id: string): string {
  const clean = id.toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/^-+/, "").slice(0, 64);
  if (!clean) throw new Error(`Invalid id "${id}"`);
  return clean;
}
