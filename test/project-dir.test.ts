import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ConductorError } from "../src/core/conductor.js";
import { createZhannServer } from "../src/server/mcp-server.js";
import { resolveProjectDir } from "../src/server/ops.js";
import { rmrf, tmpProject } from "./helpers.js";

const MARKERS = [".zhann", ".git", "package.json", "AGENTS.md", "GEMINI.md", "CLAUDE.md", ".agents", ".claude", ".cursor", "pyproject.toml", "Cargo.toml", "go.mod"];

const dirs: string[] = [];
afterAll(() => dirs.forEach(rmrf));
afterEach(() => vi.unstubAllEnvs());
function dir(prefix = "zhann-pd-") {
  const d = tmpProject(prefix);
  dirs.push(d);
  return d;
}

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ConductorError);
    return (e as ConductorError).code;
  }
  return undefined;
}

describe("resolveProjectDir", () => {
  const fallback = dir();

  it("no request means the fallback", () => {
    expect(resolveProjectDir(undefined, fallback)).toBe(fallback);
    expect(resolveProjectDir("", fallback)).toBe(fallback);
  });

  it("the fallback itself is always fine, even without markers or written differently", () => {
    expect(resolveProjectDir(fallback, fallback)).toBe(fallback);
    expect(resolveProjectDir(`${fallback}/./`, fallback)).toBe(fallback);
  });

  it("rejects missing directories and plain files", () => {
    expect(code(() => resolveProjectDir(path.join(fallback, "does-not-exist"), fallback))).toBe("bad-project");
    const file = path.join(dir(), "package.json");
    fs.writeFileSync(file, "{}");
    expect(code(() => resolveProjectDir(file, fallback))).toBe("bad-project");
  });

  it("rejects the filesystem root and the home directory", () => {
    expect(code(() => resolveProjectDir(path.parse(fallback).root, fallback))).toBe("bad-project");
    expect(code(() => resolveProjectDir(os.homedir(), fallback))).toBe("bad-project");
  });

  it("rejects a directory with no project marker", () => {
    const bare = dir();
    fs.writeFileSync(path.join(bare, "notes.txt"), "hello");
    expect(code(() => resolveProjectDir(bare, fallback))).toBe("bad-project");
  });

  it.each(MARKERS)("accepts a directory marked by %s", (marker) => {
    const d = dir();
    if (marker.startsWith(".") && !marker.includes(".", 1)) fs.mkdirSync(path.join(d, marker));
    else fs.writeFileSync(path.join(d, marker), "");
    expect(resolveProjectDir(d, fallback)).toBe(d);
    // Relative paths resolve against the cwd.
    expect(resolveProjectDir(path.relative(process.cwd(), d), fallback)).toBe(d);
  });

  it("ZHANN_LOCK_PROJECT=1 always returns the fallback", () => {
    const marked = dir();
    fs.mkdirSync(path.join(marked, ".git"));
    vi.stubEnv("ZHANN_LOCK_PROJECT", "1");
    expect(resolveProjectDir(marked, fallback)).toBe(fallback);
    expect(resolveProjectDir("/definitely/not/here", fallback)).toBe(fallback);
    expect(resolveProjectDir(os.homedir(), fallback)).toBe(fallback);
  });
});

describe("projectDir through MCP tools", () => {
  const fallback = dir("zhann-pd-mcp-");
  const htmlDir = dir("zhann-pd-html-");
  const appHtmlPath = path.join(htmlDir, "studio.html");
  fs.writeFileSync(appHtmlPath, "<html><head></head><body></body></html>");
  let client: Client;
  let close: () => Promise<void>;
  type R = { isError?: boolean; structuredContent?: Record<string, any>; content: { text?: string }[] };
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as R;

  beforeAll(async () => {
    const server = createZhannServer({ projectDir: fallback, appHtmlPath });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    client = new Client(
      { name: "zhann-test", version: "0.0.0" },
      { capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } } as Record<string, unknown> }
    );
    await client.connect(ct);
    close = async () => {
      await client.close();
      await server.close();
    };
  });
  afterAll(async () => close?.());

  it("rejects unmarked, missing, root and home directories with bad-project", async () => {
    const bare = dir();
    for (const projectDir of [bare, path.join(bare, "missing"), path.parse(bare).root, os.homedir()]) {
      const r = await call("zhann_create_flow", { template: "series-audit", projectDir });
      expect(r.isError, projectDir).toBe(true);
      expect(r.structuredContent?.code).toBe("bad-project");
    }
    for (const tool of ["zhann_list_flows", "zhann_get_run", "zhann_open_studio", "app_state"]) {
      expect((await call(tool, { projectDir: bare })).structuredContent?.code, tool).toBe("bad-project");
    }
    expect(fs.readdirSync(bare)).toEqual([]);
  });

  it("uses a marked project directory when asked", async () => {
    const other = dir();
    fs.writeFileSync(path.join(other, "AGENTS.md"), "# other\n");
    const r = await call("zhann_create_flow", { template: "series-audit", projectDir: other });
    expect(r.isError).toBeFalsy();
    expect(fs.existsSync(path.join(other, ".zhann/flows/series-audit.zhann.json"))).toBe(true);
    expect(fs.existsSync(path.join(fallback, ".zhann"))).toBe(false);
    const listed = await call("zhann_list_flows", { projectDir: other });
    expect(listed.structuredContent!.flows.map((f: { id: string }) => f.id)).toEqual(["series-audit"]);
  });

  it("ZHANN_LOCK_PROJECT=1 pins every call to the server's project", async () => {
    vi.stubEnv("ZHANN_LOCK_PROJECT", "1");
    const other = dir();
    fs.mkdirSync(path.join(other, ".git"));
    const r = await call("zhann_create_flow", { template: "research-fact-check", projectDir: other });
    expect(r.isError).toBeFalsy();
    expect(fs.existsSync(path.join(fallback, ".zhann/flows/research-fact-check.zhann.json"))).toBe(true);
    expect(fs.existsSync(path.join(other, ".zhann"))).toBe(false);
    const unmarked = await call("zhann_list_flows", { projectDir: "/definitely/not/here" });
    expect(unmarked.isError).toBeFalsy();
  });
});
