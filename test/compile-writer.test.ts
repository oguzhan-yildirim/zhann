import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TARGETS, compileAll, compileFlow, type CompiledFile, type Target } from "../src/core/compile.js";
import { getTemplate } from "../src/core/templates.js";
import { markerBlock, mergeJson, mergeMarkers, writeCompiled } from "../src/core/writer.js";
import { node, reference, rmrf, tmpProject } from "./helpers.js";

const dirs: string[] = [];
afterAll(() => dirs.forEach(rmrf));
function project() {
  const d = tmpProject("zhann-compile-");
  dirs.push(d);
  return d;
}

const file = (files: CompiledFile[], p: string) => {
  const f = files.find((x) => x.path === p);
  if (!f) throw new Error(`missing ${p}; have ${files.map((x) => x.path).join(", ")}`);
  return f;
};

/** Parse the `key: value` lines of a markdown frontmatter block. */
function frontmatter(md: string): Record<string, string> {
  const m = md.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) throw new Error("no frontmatter");
  return Object.fromEntries(
    m[1].split("\n").map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    })
  );
}

describe("compileFlow paths per target", () => {
  const expected: Record<Target, string[]> = {
    claude: [
      ".claude/agents/reference-to-3d-modeler.md",
      ".claude/agents/reference-to-3d-jury.md",
      ".claude/commands/zhann-reference-to-3d.md",
      ".claude/settings.json",
      ".mcp.json",
    ],
    codex: ["AGENTS.md", ".zhann/out/codex/config.toml", ".zhann/out/codex/prompts/zhann-reference-to-3d.md"],
    cursor: [".cursor/rules/zhann-reference-to-3d.mdc", ".cursor/mcp.json"],
    antigravity: [".agents/plugins/zhann/plugin.json", ".agents/plugins/zhann/mcp_config.json", ".agents/plugins/zhann/skills/zhann-reference-to-3d/SKILL.md"],
    gemini: ["GEMINI.md", ".gemini/commands/zhann/reference-to-3d.toml", ".gemini/settings.json"],
    cline: [".clinerules/zhann-reference-to-3d.md", ".zhann/out/cline/mcp.json"],
    aider: ["CONVENTIONS.md"],
    copilot: [".github/instructions/zhann-reference-to-3d.instructions.md", ".vscode/mcp.json"],
  };

  it.each([...TARGETS])("%s", (target) => {
    const r = compileFlow(reference(), target);
    expect(r.target).toBe(target);
    expect(r.files.map((f) => f.path)).toEqual(expected[target]);
    expect(r.notes.length).toBeGreaterThan(0);
    for (const f of r.files) {
      expect(f.path.startsWith("/")).toBe(false);
      expect(f.path.split("/")).not.toContain("..");
      if (f.mode === "merge-json") expect(() => JSON.parse(f.content)).not.toThrow();
      if (f.mode === "merge-markers") expect(f.marker).toBe("flow:reference-to-3d");
    }
  });

  it("compileAll covers every target", () => {
    expect(compileAll(reference()).map((r) => r.target)).toEqual([...TARGETS]);
  });

  it("every JSON registration points at the zhann server, honouring a custom command", () => {
    const server = { command: "node", args: ["/opt/zhann/dist/server.js", "--stdio"] };
    for (const t of TARGETS) {
      for (const f of compileFlow(reference(), t, { server }).files) {
        if (!f.path.endsWith("mcp.json") && !f.path.endsWith("mcp_config.json") && f.path !== ".gemini/settings.json") continue;
        const parsed = JSON.parse(f.content);
        if (t === "copilot") {
          expect(parsed.servers.zhann).toEqual({ type: "stdio", ...server });
        } else {
          expect(parsed.mcpServers.zhann).toEqual(server);
        }
      }
    }
    const toml = file(compileFlow(reference(), "codex", { server }).files, ".zhann/out/codex/config.toml").content;
    expect(toml).toContain('command = "node"');
    expect(toml).toContain('args = ["/opt/zhann/dist/server.js", "--stdio"]');
  });
});

describe("GitHub Copilot output", () => {
  const instructions = ".github/instructions/zhann-reference-to-3d.instructions.md";
  const mcpConfig = ".vscode/mcp.json";

  it("writes applyTo instructions and VS Code stdio MCP server config", () => {
    const { files, notes } = compileFlow(reference(), "copilot");
    const text = file(files, instructions).content;
    expect(text).toContain('applyTo: "**"');
    expect(text).toContain("zhann_run_judges");
    expect(text).toContain("ZHANN_JUDGE_CMD");
    expect(notes.join(" ")).toContain(".vscode/mcp.json");

    const dir = project();
    expect(writeCompiled(dir, files, true).map((o) => o.action)).toEqual(["created", "created"]);
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(writeCompiled(dir, files).map((o) => o.action)).toEqual(["created", "created"]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, mcpConfig), "utf8")).servers.zhann).toEqual({
      type: "stdio",
      command: "npx",
      args: ["-y", "zhann", "--stdio"],
    });
    expect(writeCompiled(dir, files).every((o) => o.action === "unchanged")).toBe(true);
  });

  it("preserves existing instructions and MCP servers on recompile", () => {
    const dir = project();
    fs.mkdirSync(path.dirname(path.join(dir, instructions)), { recursive: true });
    fs.writeFileSync(path.join(dir, instructions), "Local notes\n");
    fs.mkdirSync(path.dirname(path.join(dir, mcpConfig)), { recursive: true });
    fs.writeFileSync(path.join(dir, mcpConfig), JSON.stringify({ servers: { other: { command: "other" } } }));

    const flow = reference();
    writeCompiled(dir, compileFlow(flow, "copilot").files);
    flow.name = "Updated flow";
    writeCompiled(dir, compileFlow(flow, "copilot").files);

    const text = fs.readFileSync(path.join(dir, instructions), "utf8");
    expect(text.startsWith("Local notes\n")).toBe(true);
    expect(text.match(/# zhann flow:/g)).toHaveLength(1);
    expect(text).toContain("# zhann flow: Updated flow");
    expect(JSON.parse(fs.readFileSync(path.join(dir, mcpConfig), "utf8")).servers.other).toEqual({ command: "other" });
  });
});

describe("Cline output", () => {
  const rule = ".clinerules/zhann-reference-to-3d.md";
  const snippet = ".zhann/out/cline/mcp.json";

  it("keeps judges outside the conversation and leaves MCP registration to the user", () => {
    const { files, notes } = compileFlow(reference(), "cline");
    const text = file(files, rule).content;
    expect(text).toContain("zhann_run_judges");
    expect(text).toContain("ZHANN_JUDGE_CMD");
    expect(text).toContain("Never tell a judge about earlier attempts or scores");
    expect(text).toContain("permission bubble");
    expect(notes.join(" ")).toContain(".roo/rules/");
    const dir = project();
    expect(writeCompiled(dir, files, true).map((o) => o.action)).toEqual(["created", "created"]);
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(writeCompiled(dir, files).map((o) => o.action)).toEqual(["created", "created"]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, snippet), "utf8")).mcpServers.zhann).toEqual({
      command: "npx", args: ["-y", "zhann", "--stdio"],
    });
    expect(writeCompiled(dir, files).every((o) => o.action === "unchanged")).toBe(true);
  });

  it("leaves a legacy single-file .clinerules intact and writes no partial snippet", () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, ".clinerules"), "Existing rules");
    expect(() => writeCompiled(dir, compileFlow(reference(), "cline").files)).toThrow();
    expect(fs.readFileSync(path.join(dir, ".clinerules"), "utf8")).toBe("Existing rules");
    expect(fs.existsSync(path.join(dir, snippet))).toBe(false);
  });

  it("rejects an invalid snippet before writing the rule", () => {
    const dir = project();
    fs.mkdirSync(path.dirname(path.join(dir, snippet)), { recursive: true });
    fs.writeFileSync(path.join(dir, snippet), "{ broken");
    expect(() => writeCompiled(dir, compileFlow(reference(), "cline").files)).toThrow(/not valid JSON/);
    expect(fs.readFileSync(path.join(dir, snippet), "utf8")).toBe("{ broken");
    expect(fs.existsSync(path.join(dir, rule))).toBe(false);
  });

  it("preserves adjacent rules, hand-written text and other servers on recompile", () => {
    const dir = project();
    fs.mkdirSync(path.join(dir, ".clinerules"));
    fs.writeFileSync(path.join(dir, ".clinerules/team.md"), "Team rules");
    fs.writeFileSync(path.join(dir, rule), "Local notes\n");
    fs.mkdirSync(path.dirname(path.join(dir, snippet)), { recursive: true });
    fs.writeFileSync(path.join(dir, snippet), JSON.stringify({ mcpServers: { other: { command: "other" } } }));
    const flow = reference();
    writeCompiled(dir, compileFlow(flow, "cline").files);
    flow.name = "Updated flow";
    writeCompiled(dir, compileFlow(flow, "cline").files);
    const text = fs.readFileSync(path.join(dir, rule), "utf8");
    expect(text.startsWith("Local notes\n")).toBe(true);
    expect(text.match(/# zhann flow:/g)).toHaveLength(1);
    expect(text).toContain("# zhann flow: Updated flow");
    expect(fs.readFileSync(path.join(dir, ".clinerules/team.md"), "utf8")).toBe("Team rules");
    expect(JSON.parse(fs.readFileSync(path.join(dir, snippet), "utf8")).mcpServers.other).toEqual({ command: "other" });
  });
});

describe("Claude Code output", () => {
  const files = compileFlow(reference(), "claude").files;

  it("agent with MCP servers omits tools so MCP stays reachable; strong maps to opus", () => {
    const md = file(files, ".claude/agents/reference-to-3d-modeler.md").content;
    const fm = frontmatter(md);
    expect(fm.name).toBe("reference-to-3d-modeler");
    expect(fm.model).toBe("opus");
    expect(fm.tools).toBeUndefined();
    expect(JSON.parse(fm.description)).toContain("modeler");
    expect(md).toContain("Never edit anything under `.zhann/`.");
    expect(md).toContain("May write: `assets/**`, `renders/**`");
  });

  it("judges are read-only sub-agents", () => {
    const fm = frontmatter(file(files, ".claude/agents/reference-to-3d-jury.md").content);
    expect(fm.name).toBe("reference-to-3d-jury");
    expect(fm.tools).toBe("Read, Glob, Grep");
    expect(fm.model).toBe("inherit");
  });

  it("maps capabilities to tools for agents without MCP servers", () => {
    const code = compileFlow(getTemplate("code-change-review"), "claude").files;
    const impl = frontmatter(file(code, ".claude/agents/code-change-review-implementer.md").content);
    expect(impl.tools).toBe("Read, Glob, Grep, Edit, Write, Bash");
    expect(impl.model).toBe("inherit");

    const research = compileFlow(getTemplate("research-fact-check"), "claude").files;
    const r = frontmatter(file(research, ".claude/agents/research-fact-check-researcher.md").content);
    expect(r.tools).toBe("Read, Glob, Grep, Edit, Write, WebFetch, WebSearch");
    expect(r.model).toBe("opus");

    const fast = reference();
    const m = node(fast, "modeler", "agent");
    m.data.model = "fast";
    m.data.mcpServers = [];
    const fm = frontmatter(file(compileFlow(fast, "claude").files, ".claude/agents/reference-to-3d-modeler.md").content);
    expect(fm.model).toBe("haiku");
    expect(fm.tools).toBe("Read, Glob, Grep, Edit, Write, Bash");
  });

  it("settings derive allow/deny from bubbles and deny git push unless a zone allows it", () => {
    const s = JSON.parse(file(files, ".claude/settings.json").content);
    expect(file(files, ".claude/settings.json").mode).toBe("merge-json");
    expect(s.permissions.deny).toEqual(expect.arrayContaining(["Bash(git push:*)", "Edit(./.zhann/**)", "Write(./.zhann/**)", "Read(./.env)"]));
    expect(s.permissions.allow).toEqual(expect.arrayContaining(["mcp__zhann", "Edit(./assets/**)", "Write(./renders/**)", "Bash(blender:*)", "mcp__blender"]));

    const pushy = reference();
    pushy.zones[0].permissions.git = "push";
    const p = JSON.parse(file(compileFlow(pushy, "claude").files, ".claude/settings.json").content);
    expect(p.permissions.deny).not.toContain("Bash(git push:*)");
    expect(p.permissions.deny).toContain("Edit(./.zhann/**)");

    // "*" is not turned into an mcp__* rule.
    const series = JSON.parse(file(compileFlow(getTemplate("series-audit"), "claude").files, ".claude/settings.json").content);
    expect(series.permissions.allow.some((a: string) => a.includes("*") && a.startsWith("mcp__"))).toBe(false);
  });

  it("slash command embeds the playbook", () => {
    const cmd = file(files, ".claude/commands/zhann-reference-to-3d.md").content;
    expect(frontmatter(cmd)["argument-hint"]).toBe("[run input or run id]");
    expect(cmd).toContain('`zhann_start_run` with `flowId: "reference-to-3d"`');
    expect(cmd).toContain("$ARGUMENTS");
  });
});

describe("Codex, Gemini, Cursor and Antigravity output", () => {
  it("Codex sandbox follows the bubbles", () => {
    const toml = (flow = reference()) => file(compileFlow(flow, "codex").files, ".zhann/out/codex/config.toml").content;
    expect(toml()).toContain('sandbox_mode = "workspace-write"');
    expect(toml()).toContain("[mcp_servers.zhann]");

    const ro = reference();
    Object.assign(ro.zones[0].permissions, { write: [], shell: "allowlist", network: "none" });
    expect(toml(ro)).toContain('sandbox_mode = "read-only"');

    const net = reference();
    Object.assign(net.zones[0].permissions, { write: [], network: "allowlist" });
    expect(toml(net)).toContain('sandbox_mode = "workspace-write"');

    const agents = file(compileFlow(reference(), "codex").files, "AGENTS.md");
    expect(agents.mode).toBe("merge-markers");
    expect(agents.content).toContain("zhann_run_judges");
  });

  it("Gemini command is TOML-shaped with a multiline prompt", () => {
    const flow = reference();
    flow.description = 'Tricky """ quotes and a back\\slash';
    const toml = file(compileFlow(flow, "gemini").files, ".gemini/commands/zhann/reference-to-3d.toml").content;
    expect(toml.startsWith('description = "Run the zhann flow')).toBe(true);
    expect(toml).toContain('prompt = """\n');
    expect(toml.trimEnd().endsWith('"""')).toBe(true);
    expect(toml).toContain("{{args}}");
    // The only unescaped triple quotes are the opening and closing delimiters.
    const body = toml.slice(toml.indexOf('prompt = """') + 12, toml.trimEnd().length - 3);
    expect(body).not.toMatch(/(^|[^\\])"""/);
    expect(body).toContain("back\\\\slash");
  });

  it("Cursor rule is agent-requested", () => {
    const files = compileFlow(reference(), "cursor").files;
    const rule = file(files, ".cursor/rules/zhann-reference-to-3d.mdc").content;
    expect(frontmatter(rule).alwaysApply).toBe("false");
  });

  it("Antigravity skill defines read-only judges", () => {
    const skill = file(compileFlow(reference(), "antigravity").files, ".agents/plugins/zhann/skills/zhann-reference-to-3d/SKILL.md").content;
    expect(frontmatter(skill).name).toBe("zhann-reference-to-3d");
    expect(skill).toMatch(/`reference-to-3d-jury` \(blind judge\)\n- EnableWriteTools: false/);
    expect(skill).toContain("Invoke it 3 time(s)");
  });
});

describe("writer", () => {
  it("mergeJson unions arrays, merges objects, lets incoming scalars win", () => {
    expect(mergeJson({ a: [1, 2], b: { c: 1, d: "keep" }, e: 1 }, { a: [2, 3], b: { c: 2 }, e: "x", f: true })).toEqual({
      a: [1, 2, 3],
      b: { c: 2, d: "keep" },
      e: "x",
      f: true,
    });
    expect(mergeJson([{ x: 1 }], [{ x: 1 }, { x: 2 }])).toEqual([{ x: 1 }, { x: 2 }]);
  });

  it("merge-json preserves existing keys and unions arrays on disk", () => {
    const dir = project();
    fs.mkdirSync(path.join(dir, ".claude"));
    fs.writeFileSync(
      path.join(dir, ".claude/settings.json"),
      JSON.stringify({ model: "sonnet", permissions: { allow: ["Bash(ls:*)"], deny: ["Read(./secrets/**)"] }, hooks: { x: 1 } })
    );
    const files = compileFlow(reference(), "claude").files;
    const out = writeCompiled(dir, files);
    expect(out.find((o) => o.path === ".claude/settings.json")?.action).toBe("updated");
    expect(out.find((o) => o.path === ".mcp.json")?.action).toBe("created");
    const s = JSON.parse(fs.readFileSync(path.join(dir, ".claude/settings.json"), "utf8"));
    expect(s.model).toBe("sonnet");
    expect(s.hooks).toEqual({ x: 1 });
    expect(s.permissions.allow[0]).toBe("Bash(ls:*)");
    expect(s.permissions.allow).toContain("mcp__zhann");
    expect(s.permissions.deny).toEqual(expect.arrayContaining(["Read(./secrets/**)", "Bash(git push:*)"]));
    // Idempotent.
    expect(writeCompiled(dir, files).every((o) => o.action === "unchanged")).toBe(true);
  });

  it("refuses to merge into invalid JSON and leaves it untouched", () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, ".mcp.json"), "{ not json");
    expect(() => writeCompiled(dir, compileFlow(reference(), "claude").files)).toThrow(/not valid JSON/);
    expect(fs.readFileSync(path.join(dir, ".mcp.json"), "utf8")).toBe("{ not json");
    // All-or-nothing: none of the other files were written either.
    expect(fs.readdirSync(dir)).toEqual([".mcp.json"]);
  });

  it.each([
    ["codex", "AGENTS.md"],
    ["aider", "CONVENTIONS.md"],
  ] as const)("%s appends its playbook once, then replaces the block in place", (target, filename) => {
    const dir = project();
    const agentsPath = path.join(dir, filename);
    fs.writeFileSync(agentsPath, "# My project\n\nHand-written rules.\n");
    const flow = reference();
    const compiled = compileFlow(flow, target);
    expect(file(compiled.files, filename).mode).toBe("merge-markers");
    expect(writeCompiled(dir, compiled.files).find((o) => o.path === filename)?.action).toBe("updated");
    fs.appendFileSync(agentsPath, "\n## Footer written later\n");

    flow.name = "Renamed flow";
    writeCompiled(dir, compileFlow(flow, target).files);
    const text = fs.readFileSync(agentsPath, "utf8");
    expect(text.startsWith("# My project\n\nHand-written rules.\n")).toBe(true);
    expect(text.match(/<!-- zhann:flow:reference-to-3d start -->/g)).toHaveLength(1);
    expect(text.match(/<!-- zhann:flow:reference-to-3d end -->/g)).toHaveLength(1);
    expect(text).toContain("# zhann flow: Renamed flow");
    expect(text).not.toContain("Reference to 3D, blind jury");
    expect(text.indexOf("Footer written later")).toBeGreaterThan(text.indexOf("zhann:flow:reference-to-3d end"));

    const again = writeCompiled(dir, compileFlow(flow, target).files);
    expect(again.find((o) => o.path === filename)?.action).toBe("unchanged");
    expect(fs.readFileSync(agentsPath, "utf8")).toBe(text);
  });

  it("merge-markers keeps blocks of different flows apart", () => {
    let doc = mergeMarkers("", "flow:a", "A1");
    doc = mergeMarkers(doc, "flow:b", "B1");
    doc = mergeMarkers(doc, "flow:a", "A2");
    expect(doc).toBe(`${markerBlock("flow:a", "A2")}\n\n${markerBlock("flow:b", "B1")}\n`);
  });

  it("merge-markers inserts replacement text literally, including $ patterns", () => {
    const body = "Costs $$5 and $& and $' and $1";
    const once = mergeMarkers("intro\n", "m", "old");
    const twice = mergeMarkers(once, "m", body);
    expect(twice).toContain(body);
    expect(mergeMarkers(twice, "m", body)).toBe(twice);
  });

  it("refuses paths outside the project and supports dry runs", () => {
    const dir = project();
    expect(() => writeCompiled(dir, [{ path: "../escape.txt", content: "x", mode: "replace", description: "" }])).toThrow(/outside the project/);
    expect(fs.existsSync(path.join(dir, "..", "escape.txt"))).toBe(false);

    const dry = writeCompiled(dir, compileFlow(reference(), "gemini").files, true);
    expect(dry.map((o) => o.action)).toEqual(["created", "created", "created"]);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
