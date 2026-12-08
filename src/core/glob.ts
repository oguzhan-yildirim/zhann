import fs from "node:fs";
import path from "node:path";

const IGNORED = new Set(["node_modules", ".git", ".zhann", ".DS_Store"]);

/** Convert a glob (supports **, *, ?, {a,b}) into an anchored RegExp over posix paths. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  let i = 0;
  let inBrace = false;
  while (i < glob.length) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        const slashAfter = glob[i + 2] === "/";
        re += slashAfter ? "(?:.*/)?" : ".*";
        i += slashAfter ? 3 : 2;
        continue;
      }
      re += "[^/]*";
    } else if (c === "?") {
      re += "[^/]";
    } else if (c === "{") {
      inBrace = true;
      re += "(?:";
    } else if (c === "}" && inBrace) {
      inBrace = false;
      re += ")";
    } else if (c === "," && inBrace) {
      re += "|";
    } else if ("\\^$.|+()[]".includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
    i++;
  }
  return new RegExp(`^${re}$`);
}

function staticPrefix(glob: string): string {
  const parts = glob.split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (/[*?{]/.test(p)) break;
    out.push(p);
  }
  // If the whole pattern is static, the prefix is its directory.
  if (out.length === parts.length) out.pop();
  return out.join("/");
}

/** Resolve a glob relative to root. Returns posix paths relative to root, sorted. Never escapes root. */
export function resolveGlob(root: string, glob: string, limit = 2000): string[] {
  const clean = glob.replace(/\\/g, "/").replace(/^\.\//, "");
  if (path.isAbsolute(clean) || clean.split("/").includes("..")) return [];
  const re = globToRegExp(clean);
  const prefix = staticPrefix(clean);
  const start = path.join(root, prefix);
  const out: string[] = [];
  if (!fs.existsSync(start)) return out;

  const walk = (dir: string, depth: number) => {
    if (out.length >= limit || depth > 24) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (IGNORED.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join("/");
      if (e.isDirectory()) walk(abs, depth + 1);
      else if (e.isFile() && re.test(rel)) out.push(rel);
      if (out.length >= limit) return;
    }
  };

  const st = fs.statSync(start);
  if (st.isFile()) {
    const rel = path.relative(root, start).split(path.sep).join("/");
    if (re.test(rel)) out.push(rel);
  } else {
    walk(start, 0);
  }
  return out.sort();
}

/** True when `target` is inside `root` (after resolving). */
export function isInside(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
