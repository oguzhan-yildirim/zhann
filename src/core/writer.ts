import fs from "node:fs";
import path from "node:path";
import type { CompiledFile } from "./compile.js";
import { isInside } from "./glob.js";

export interface WriteOutcome {
  path: string;
  action: "created" | "updated" | "unchanged";
  mode: CompiledFile["mode"];
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Deep merge: objects merge by key, arrays union (keeping order), scalars from `incoming` win. */
export function mergeJson(base: Json, incoming: Json): Json {
  if (Array.isArray(base) && Array.isArray(incoming)) {
    const out = [...base];
    const keys = new Set(base.map((x) => JSON.stringify(x)));
    for (const item of incoming) {
      const k = JSON.stringify(item);
      if (!keys.has(k)) {
        keys.add(k);
        out.push(item);
      }
    }
    return out;
  }
  if (isObject(base) && isObject(incoming)) {
    const out: { [k: string]: Json } = { ...base };
    for (const [k, v] of Object.entries(incoming)) out[k] = k in base ? mergeJson(base[k], v) : v;
    return out;
  }
  return incoming;
}

function isObject(v: Json): v is { [k: string]: Json } {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function markerBlock(marker: string, body: string): string {
  return `<!-- zhann:${marker} start -->\n${body.trim()}\n<!-- zhann:${marker} end -->`;
}

const FRONTMATTER_RE = /^(---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))\s*/;

/** Replace the marked block in `existing`, or append it, keeping YAML frontmatter at line 1. */
export function mergeMarkers(existing: string, marker: string, body: string): string {
  const fmMatch = body.match(FRONTMATTER_RE);
  const esc = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<!-- zhann:${esc} start -->[\\s\\S]*?<!-- zhann:${esc} end -->`);

  if (fmMatch) {
    const fm = fmMatch[1].trimEnd();
    const rest = body.slice(fmMatch[0].length);
    const existingFm = existing.match(FRONTMATTER_RE);
    if (existing.trim().length === 0) {
      return `${fm}\n\n${markerBlock(marker, rest)}\n`;
    }
    if (existingFm && re.test(existing)) {
      const updated = existing.replace(re, () => markerBlock(marker, rest));
      return updated.replace(FRONTMATTER_RE, () => `${fm}\n\n`);
    }
  }

  const block = markerBlock(marker, body);
  // Function replacer: a string replacement would expand `$&`, `$$`, `$'` etc. inside the block.
  if (re.test(existing)) return existing.replace(re, () => block);
  const sep = existing.trim().length ? (existing.endsWith("\n") ? "\n" : "\n\n") : "";
  return `${existing}${sep}${block}\n`;
}

export function renderFile(projectDir: string, file: CompiledFile): { next: string; previous: string | null } {
  const abs = path.join(projectDir, file.path);
  const previous = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
  let next = file.content;
  if (file.mode === "merge-json" && previous !== null) {
    let base: Json;
    try {
      base = JSON.parse(previous) as Json;
    } catch {
      throw new Error(`${file.path} exists but is not valid JSON; refusing to overwrite it.`);
    }
    next = `${JSON.stringify(mergeJson(base, JSON.parse(file.content) as Json), null, 2)}\n`;
  } else if (file.mode === "merge-markers") {
    next = mergeMarkers(previous ?? "", file.marker ?? "zhann", file.content);
  }
  return { next, previous };
}

export function writeCompiled(projectDir: string, files: CompiledFile[], dryRun = false): WriteOutcome[] {
  // Render (and validate) every file first so one bad file cannot leave a half-written set.
  const planned = files.map((f) => {
    const abs = path.join(projectDir, f.path);
    if (!isInside(projectDir, abs)) throw new Error(`Refusing to write outside the project: ${f.path}`);
    const { next, previous } = renderFile(projectDir, f);
    const action: WriteOutcome["action"] = previous === null ? "created" : previous === next ? "unchanged" : "updated";
    return { f, abs, next, action };
  });
  const out: WriteOutcome[] = [];
  for (const { f, abs, next, action } of planned) {
    if (!dryRun && action !== "unchanged") {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, next, "utf8");
    }
    out.push({ path: f.path, action, mode: f.mode });
  }
  return out;
}
