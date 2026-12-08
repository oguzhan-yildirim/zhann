import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EdgeSchema, NodeSchema, ZoneSchema, type Flow, type FlowEdge, type FlowNode, type NodeOf, type NodeType, type Zone } from "../src/shared/schema.js";
import { getTemplate } from "../src/core/templates.js";

export const REPO_ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

/** Fresh temporary project directory. Never inside the repo. */
export function tmpProject(prefix = "zhann-test-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function rmrf(dir: string) {
  fs.rmSync(dir, { recursive: true, force: true });
}

export function reference(): Flow {
  return getTemplate("reference-to-3d");
}

export function node<T extends NodeType>(flow: Flow, id: string, type?: T): NodeOf<T> {
  const n = flow.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`no node ${id}`);
  if (type && n.type !== type) throw new Error(`node ${id} is ${n.type}, not ${type}`);
  return n as NodeOf<T>;
}

export function edge(flow: Flow, id: string): FlowEdge {
  const e = flow.edges.find((x) => x.id === id);
  if (!e) throw new Error(`no edge ${id}`);
  return e;
}

export function addNode(flow: Flow, raw: unknown): FlowNode {
  const n = NodeSchema.parse(raw);
  flow.nodes.push(n);
  return n;
}

export function addEdge(flow: Flow, raw: unknown): FlowEdge {
  const e = EdgeSchema.parse(raw);
  flow.edges.push(e);
  return e;
}

export function addZone(flow: Flow, raw: unknown): Zone {
  const z = ZoneSchema.parse(raw);
  flow.zones.push(z);
  return z;
}

export function removeEdge(flow: Flow, id: string) {
  flow.edges = flow.edges.filter((e) => e.id !== id);
}

export const RUBRIC_IDS = ["silhouette", "materials", "lighting", "detail", "cleanliness"] as const;

/** Every rubric criterion of the reference template at one value. */
export function allScores(v: number): Record<string, number> {
  return Object.fromEntries(RUBRIC_IDS.map((id) => [id, v]));
}

export const RENDER_NAMES = ["close", "hero", "side", "top"] as const;

/** Write the four renders the reference template expects. `tag` makes the bytes distinct per version. */
export function writeRenders(dir: string, tag: string, names: readonly string[] = RENDER_NAMES) {
  const out = path.join(dir, "renders", "current");
  fs.mkdirSync(out, { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(out, `${n}.png`), Buffer.from(`png:${tag}:${n}`));
}
