import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_MIME_TYPE, APP_TOOLS, APP_URI, createZhannServer } from "../src/server/mcp-server.js";
import { startStudio, type StudioHandle } from "../src/server/studio.js";
import { allScores, rmrf, tmpProject, writeRenders } from "./helpers.js";

const HTML = "<!doctype html><html><head><title>zhann test studio</title></head><body><div id=root></div></body></html>";

const dirs: string[] = [];
afterAll(() => dirs.forEach(rmrf));
function fixture() {
  const dir = tmpProject("zhann-mcp-");
  const htmlDir = tmpProject("zhann-html-");
  dirs.push(dir, htmlDir);
  const appHtmlPath = path.join(htmlDir, "studio.html");
  fs.writeFileSync(appHtmlPath, HTML);
  return { dir, appHtmlPath };
}

type ToolResult = { isError?: boolean; structuredContent?: Record<string, any>; content: { type: string; text?: string }[] };

describe("MCP server over an in-memory transport", () => {
  const { dir, appHtmlPath } = fixture();
  let client: Client;
  let close: () => Promise<void>;
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as ToolResult;

  beforeAll(async () => {
    const server = createZhannServer({ projectDir: dir, appHtmlPath });
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await server.connect(serverT);
    client = new Client(
      { name: "zhann-test", version: "0.0.0" },
      { capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [APP_MIME_TYPE] } } } as Record<string, unknown> }
    );
    await client.connect(clientT);
    close = async () => {
      await client.close();
      await server.close();
    };
  });
  afterAll(async () => close?.());

  it("lists model tools and app-only tools with the right _meta", async () => {
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const name of [
      "zhann_open_studio",
      "zhann_list_flows",
      "zhann_create_flow",
      "zhann_get_flow",
      "zhann_save_flow",
      "zhann_validate_flow",
      "zhann_compile_flow",
      "zhann_start_run",
      "zhann_next_step",
      "zhann_submit_work",
      "zhann_submit_verdict",
      "zhann_run_judges",
      "zhann_get_run",
      "zhann_diff_versions",
      "zhann_stop_run",
    ]) {
      expect(byName.has(name), name).toBe(true);
      expect((byName.get(name)!._meta as any)?.ui?.visibility).toBeUndefined();
    }
    for (const name of APP_TOOLS) {
      expect(byName.has(name), name).toBe(true);
      expect((byName.get(name)!._meta as any)?.ui?.visibility).toEqual(["app"]);
    }
    expect((byName.get("zhann_open_studio")!._meta as any).ui.resourceUri).toBe(APP_URI);
    expect(APP_URI).toBe("ui://zhann/studio.html");
    expect(byName.get("zhann_list_flows")!.annotations?.readOnlyHint).toBe(true);
  });

  it("serves the studio as an MCP App resource", async () => {
    const { resources } = await client.listResources();
    expect(resources.find((r) => r.uri === APP_URI)?.mimeType).toBe(APP_MIME_TYPE);
    const res = await client.readResource({ uri: APP_URI });
    expect(res.contents[0].mimeType).toBe("text/html;profile=mcp-app");
    expect((res.contents[0] as { text: string }).text).toBe(HTML);
  });

  it("opens the studio", async () => {
    const r = await call("zhann_open_studio", { flowId: "nope" });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ view: "studio", projectDir: dir, flowId: null, runId: null });
  });

  it("drives a run through tools to a passing score", async () => {
    const created = await call("zhann_create_flow", { template: "reference-to-3d" });
    expect(created.structuredContent?.flow.id).toBe("reference-to-3d");
    expect((await call("zhann_list_flows")).structuredContent?.flows).toHaveLength(1);
    const validated = await call("zhann_validate_flow", { flowId: "reference-to-3d" });
    expect(validated.structuredContent?.ok).toBe(true);

    const started = await call("zhann_start_run", { flowId: "reference-to-3d", input: "go" });
    expect(started.isError).toBeFalsy();
    const runId = started.structuredContent!.runId as string;
    expect(started.structuredContent!.packet.kind).toBe("work");
    expect(started.content[0].text).toContain("Work step");

    const early = await call("zhann_submit_work", { runId, nodeId: "modeler" });
    expect(early.isError).toBe(true);
    expect(early.structuredContent?.code).toBe("missing-evidence");

    writeRenders(dir, "mcp");
    const submitted = await call("zhann_submit_work", { runId, nodeId: "modeler", summary: "first pass" });
    const judge = submitted.structuredContent!.packet;
    expect(judge.kind).toBe("judge");
    expect(submitted.content[0].text).toContain("Judge prompt (pass verbatim");

    const stale = await call("zhann_submit_verdict", { runId, nodeId: "jury", versionHash: "ffffffffffffffff", scores: allScores(9) });
    expect(stale).toMatchObject({ isError: true, structuredContent: { code: "stale-verdict" } });

    let last: ToolResult | undefined;
    for (const v of [9, 8.8, 8.6]) {
      last = await call("zhann_submit_verdict", { runId, nodeId: "jury", versionHash: judge.versionHash, scores: allScores(v), fixes: [] });
      expect(last.isError).toBeFalsy();
    }
    expect(last!.structuredContent!.packet).toMatchObject({ kind: "done", status: "passed", bestScore: 8.8 });

    const run = await call("zhann_get_run", { runId });
    expect(run.structuredContent!.run.status).toBe("passed");
    expect(run.content[0].text).toContain("Status: **passed**");
    const runs = await call("zhann_get_run");
    expect(runs.structuredContent!.runs[0].id).toBe(runId);
    expect((await call("zhann_next_step", { runId })).structuredContent!.packet.kind).toBe("done");

    const art = await call("app_artifact", { runId, version: 1, index: 0 });
    expect(art.structuredContent).toMatchObject({ kind: "image", path: "renders/current/close.png" });
    expect(art.structuredContent!.dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it("compares two saved run versions read-only via zhann_diff_versions", async () => {
    const started = await call("zhann_start_run", { flowId: "reference-to-3d", input: "diff check" });
    const runId = started.structuredContent!.runId as string;

    writeRenders(dir, "diff-v1");
    const sub1 = await call("zhann_submit_work", { runId, nodeId: "modeler", summary: "v1" });
    const h1 = sub1.structuredContent!.packet.versionHash as string;
    for (const score of [7.2, 7.4, 7.0]) {
      const r = await call("zhann_submit_verdict", { runId, nodeId: "jury", versionHash: h1, scores: allScores(score) });
      expect(r.isError).toBeFalsy();
    }

    writeRenders(dir, "diff-v2");
    const sub2 = await call("zhann_submit_work", { runId, nodeId: "modeler", summary: "v2" });
    const h2 = sub2.structuredContent!.packet.versionHash as string;
    for (const score of [8.6, 8.8, 9.0]) {
      const r = await call("zhann_submit_verdict", { runId, nodeId: "jury", versionHash: h2, scores: allScores(score) });
      expect(r.isError).toBeFalsy();
    }

    const diffRes = await call("zhann_diff_versions", { runId, fromVersion: "v1", toVersion: "v2" });
    expect(diffRes.isError).toBeFalsy();
    expect(diffRes.content[0].text).toContain("7.2 → 8.8 (+1.6)");
    expect(diffRes.structuredContent).toMatchObject({
      runId,
      from: 1,
      to: 2,
      bestVersion: 2,
      score: { from: 7.2, to: 8.8, delta: 1.6 },
    });

    const bad = await call("zhann_diff_versions", { runId, fromVersion: "v99", toVersion: "v2" });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain("v99 not found");
  });

  it("compiles as a preview without writing", async () => {
    const r = await call("zhann_compile_flow", { flowId: "reference-to-3d", targets: ["claude"] });
    expect(r.isError).toBeFalsy();
    const files = r.structuredContent!.results[0].files.map((f: { path: string }) => f.path);
    expect(files).toContain(".claude/agents/reference-to-3d-jury.md");
    expect(r.structuredContent!.results[0].written).toEqual([]);
    expect(fs.existsSync(path.join(dir, ".claude"))).toBe(false);
    expect(r.content[0].text).toContain("Preview only");

    const w = await call("zhann_compile_flow", { flowId: "reference-to-3d", targets: ["cursor"], write: true });
    expect(w.structuredContent!.results[0].written.map((x: { action: string }) => x.action)).toEqual(["created", "created"]);
    expect(fs.existsSync(path.join(dir, ".cursor/mcp.json"))).toBe(true);
  });

  it("returns errors as isError with a code", async () => {
    const missing = await call("zhann_get_flow", { flowId: "does-not-exist" });
    expect(missing.isError).toBe(true);
    expect(missing.structuredContent).toMatchObject({ code: "error" });
    expect(missing.content[0].text).toMatch(/not found/);

    const schema = await call("zhann_save_flow", { flow: { id: "Bad Id", name: "x", nodes: [], edges: [] } });
    expect(schema).toMatchObject({ isError: true, structuredContent: { code: "invalid-schema" } });

    const leaky = await call("zhann_get_flow", { flowId: "reference-to-3d" });
    const flow = leaky.structuredContent!.flow;
    flow.id = "leaky";
    flow.edges.find((e: { id: string }) => e.id === "e-renders-jury").context = "full";
    const saved = await call("zhann_save_flow", { flow });
    expect(saved.isError).toBeFalsy();
    expect(saved.structuredContent!.validation.ok).toBe(false);
    const start = await call("zhann_start_run", { flowId: "leaky" });
    expect(start).toMatchObject({ isError: true, structuredContent: { code: "invalid-flow" } });
    const compile = await call("zhann_compile_flow", { flowId: "leaky" });
    expect(compile).toMatchObject({ isError: true, structuredContent: { code: "invalid-flow" } });

    const noRun = await call("zhann_next_step", { runId: "r-nope" });
    expect(noRun.isError).toBe(true);
  });

  it("app tools: validate unsaved flows and decide at a human checkpoint", async () => {
    const v = await call("app_validate", { flow: { id: "x", name: "x", nodes: [], edges: [] } });
    expect(v.structuredContent).toMatchObject({ ok: true });

    const created = await call("app_create_flow", { template: "reference-to-3d", name: "Escalating" });
    const flow = created.structuredContent!.flow;
    flow.nodes.find((n: { id: string }) => n.id === "gate").data.maxIterations = 1;
    await call("app_save_flow", { flow });
    const started = await call("zhann_start_run", { flowId: flow.id });
    const runId = started.structuredContent!.runId;
    writeRenders(dir, "escalate");
    const judge = (await call("zhann_submit_work", { runId, nodeId: "modeler" })).structuredContent!.packet;
    let packet: any;
    for (let i = 0; i < 3; i++) packet = (await call("zhann_submit_verdict", { runId, nodeId: "jury", versionHash: judge.versionHash, scores: allScores(5) })).structuredContent!.packet;
    expect(packet.kind).toBe("human");

    const blocked = await call("zhann_submit_work", { runId, nodeId: "modeler" });
    expect(blocked.structuredContent?.code).toBe("waiting-human");

    const decided = await call("app_decide", { runId, nodeId: "director", decision: "approve" });
    expect(decided.structuredContent!.packet).toMatchObject({ kind: "done", status: "passed" });
    expect(decided.structuredContent!.run.versions[0].flags).toContain("human-approved");
  });
});

describe("app-only tools are gated by client", () => {
  const { dir, appHtmlPath } = fixture();
  const UI_EXT = "io.modelcontextprotocol/ui";
  const open: (() => Promise<void>)[] = [];
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    for (const c of open) await c();
  });

  async function connect(name: string, capabilities: Record<string, unknown> = {}) {
    const server = createZhannServer({ projectDir: dir, appHtmlPath });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    const client = new Client({ name, version: "1.0.0" }, { capabilities });
    await client.connect(ct);
    open.push(async () => {
      await client.close();
      await server.close();
    });
    // Round-trip once so the server has processed notifications/initialized.
    await client.ping();
    return { client, server };
  }
  const appNames = async (client: Client) => (await client.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("app_"));

  /** A disabled tool may surface as a thrown McpError or an isError result depending on the SDK. */
  async function callOutcome(client: Client, name: string, args: Record<string, unknown>) {
    try {
      const r = (await client.callTool({ name, arguments: args })) as ToolResult;
      return { isError: r.isError === true, text: r.content.map((c) => c.text ?? "").join("\n") };
    } catch (e) {
      return { isError: true, text: e instanceof Error ? e.message : String(e) };
    }
  }

  it.each(["claude-code", "Codex", "cursor-agent", "gemini-cli-mcp-client", "opencode", "zed", "windsurf", "glama-scanner", "unknown-agent"])("non-UI host %s gets no app tools by default", async (name) => {
    const { client } = await connect(name);
    expect(await appNames(client)).toEqual([]);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("zhann_start_run");
    expect(names).toContain("zhann_diff_versions");
    expect(names).toContain("zhann_open_studio");
    expect(names).toHaveLength(17);
  });

  it("an unknown or terminal non-UI host cannot call app_decide or app_state", async () => {
    for (const host of ["claude-code", "glama-scanner", "unknown-agent"]) {
      const { client } = await connect(host);
      const decide = await callOutcome(client, "app_decide", { runId: "r-x", nodeId: "director", decision: "approve" });
      expect(decide.isError).toBe(true);
      expect(decide.text).toMatch(/disabled/);
      const state = await callOutcome(client, "app_state", {});
      expect(state).toMatchObject({ isError: true });
      // Model tools still work.
      expect((await callOutcome(client, "zhann_list_flows", {})).isError).toBe(false);
    }
  });

  it.each(["antigravity", "zhann-studio"])("known MCP App host %s keeps the app tools", async (name) => {
    const { client } = await connect(name);
    expect((await appNames(client)).sort()).toEqual([...APP_TOOLS].sort());
  });

  it("the SDK client forwards the MCP Apps extension capability", async () => {
    const { server } = await connect("claude-code", { extensions: { [UI_EXT]: { mimeTypes: [APP_MIME_TYPE] } } });
    expect(server.server.getClientCapabilities()?.extensions?.[UI_EXT]).toEqual({ mimeTypes: [APP_MIME_TYPE] });
  });

  it("a terminal-named host that advertises MCP Apps support keeps the app tools", async () => {
    const { client } = await connect("claude-code", { extensions: { [UI_EXT]: { mimeTypes: [APP_MIME_TYPE] } } });
    expect((await appNames(client)).sort()).toEqual([...APP_TOOLS].sort());
    const state = await callOutcome(client, "app_state", {});
    expect(state.isError).toBe(false);
  });

  it("ZHANN_FORCE_APP_TOOLS=1 keeps app tools for terminal hosts", async () => {
    vi.stubEnv("ZHANN_FORCE_APP_TOOLS", "1");
    const { client } = await connect("codex");
    expect((await appNames(client)).sort()).toEqual([...APP_TOOLS].sort());
  });
});

describe("Studio HTTP bridge", () => {
  const { dir, appHtmlPath } = fixture();
  let studio: StudioHandle;
  let base = "";

  beforeAll(async () => {
    studio = await startStudio({ projectDir: dir, appHtmlPath, port: 0, open: false });
    base = `http://127.0.0.1:${studio.port}`;
  });
  afterAll(async () => studio?.close());

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}/api/call`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  function rawRequest(opts: http.RequestOptions): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port: studio.port, ...opts }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", reject);
      req.end();
    });
  }

  it("binds a random port and builds a tokenised URL", () => {
    expect(studio.port).toBeGreaterThan(0);
    expect(studio.token).toMatch(/^[0-9a-f]{36}$/);
    expect(studio.url).toBe(`${base}/?token=${studio.token}`);
  });

  it("GET / requires the token", async () => {
    const denied = await fetch(`${base}/`);
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain(studio.token);
    expect((await fetch(`${base}/?token=wrong`)).status).toBe(403);
  });

  it("GET / with the token serves the studio with the boot object", async () => {
    const res = await fetch(studio.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html = await res.text();
    expect(html).toContain("window.__ZHANN__=");
    expect(html).toContain("zhann test studio");
    const boot = JSON.parse(html.match(/window\.__ZHANN__=(\{.*?\})<\/script>/)![1]);
    expect(boot).toMatchObject({ bridge: "http", token: studio.token, projectDir: dir, flowId: null });
  });

  it("POST /api/call requires the token header", async () => {
    expect((await post({ name: "app_state" })).status).toBe(401);
    expect((await post({ name: "app_state" }, { "x-zhann-token": "nope" })).status).toBe(401);
  });

  it("POST /api/call with the token runs app tools, pinned to the studio's project", async () => {
    const res = await post({ name: "app_state", arguments: { projectDir: "/somewhere/else" } }, { "x-zhann-token": studio.token });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ToolResult;
    expect(body.isError).toBeFalsy();
    expect(body.structuredContent).toMatchObject({ projectDir: dir, version: "1.4.0" });

    const created = (await (await post({ name: "app_create_flow", arguments: { template: "series-audit" } }, { "x-zhann-token": studio.token })).json()) as ToolResult;
    expect(created.structuredContent!.flow.id).toBe("series-audit");
    expect(fs.existsSync(path.join(dir, ".zhann/flows/series-audit.zhann.json"))).toBe(true);
  });

  it("refuses model tools through the bridge", async () => {
    const res = await post({ name: "zhann_start_run", arguments: { flowId: "series-audit" } }, { "x-zhann-token": studio.token });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toContain("zhann_start_run");
    expect(fs.existsSync(path.join(dir, ".zhann/runs"))).toBe(false);
  });

  it("refuses foreign origins", async () => {
    const res = await post({ name: "app_state" }, { "x-zhann-token": studio.token, origin: "http://evil.example" });
    expect(res.status).toBe(403);
    const ok = await post({ name: "app_state" }, { "x-zhann-token": studio.token, origin: `http://localhost:${studio.port}` });
    expect(ok.status).toBe(200);
  });

  it("rejects a wrong Host header (DNS rebinding) with 421", async () => {
    expect(await rawRequest({ path: `/?token=${studio.token}`, headers: { host: "evil.example" } })).toBe(421);
    expect(await rawRequest({ path: `/?token=${studio.token}`, headers: { host: `evil.example:${studio.port}` } })).toBe(421);
    expect(await rawRequest({ path: `/?token=${studio.token}`, headers: { host: `localhost:${studio.port}` } })).toBe(200);
  });

  it("returns 404 for unknown paths and 500 for malformed bodies", async () => {
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    const bad = await fetch(`${base}/api/call`, { method: "POST", headers: { "x-zhann-token": studio.token }, body: "{not json" });
    expect(bad.status).toBe(500);
  });
});
