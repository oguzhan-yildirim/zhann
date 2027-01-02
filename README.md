<div align="center">
  <img src="assets/logo.svg" alt="zhann logo" width="84" height="84" />
  <h1>zhann</h1>
  <p><strong>Design multi-agent workflows on a visual canvas. Let a blind jury decide when it ships.</strong></p>
  <p>
    Permission bubbles · Blind judges · Score gates with plateau &amp; regression detection · Human-only checkpoints<br/>
    Compiles to <strong>Claude Code</strong>, <strong>Codex</strong>, <strong>Cursor</strong>, <strong>Antigravity</strong>, <strong>Gemini CLI</strong>, <strong>Cline / Roo Code</strong>, and <strong>GitHub Copilot</strong> — zero API keys, zero telemetry.
  </p>

  <p>
    <a href="https://github.com/oguzhan-yildirim/zhann/actions/workflows/ci.yml"><img src="https://github.com/oguzhan-yildirim/zhann/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://www.npmjs.com/package/zhann"><img src="https://img.shields.io/npm/v/zhann?color=9b8cff&label=npm" alt="npm" /></a>
    <a href="https://github.com/oguzhan-yildirim/zhann/releases"><img src="https://img.shields.io/github/v/release/oguzhan-yildirim/zhann?color=7c8cff&label=release" alt="Release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3dd6c4" alt="MIT License" /></a>
    <a href="https://glama.ai/mcp/servers/oguzhan-yildirim/zhann"><img src="https://glama.ai/mcp/servers/oguzhan-yildirim/zhann/badges/score.svg" alt="zhann MCP server on Glama" /></a>
    <a href="https://www.tensorblock.co/mcp/servers/github-oguzhan-yildirim-zhann-db61e444"><img src="https://mcp-index.tensorblock.co/v1/servers/github-oguzhan-yildirim-zhann-db61e444/badge.svg" alt="Indexed on TensorBlock MCP Index" /></a>
    <a href="https://github.com/sponsors/oguzhan-yildirim"><img src="https://img.shields.io/badge/sponsor-GitHub%20Sponsors-ff6b8b?logo=githubsponsors&logoColor=white" alt="Sponsor" /></a>
  </p>
  <p>
    <a href="https://oguzhan-yildirim.github.io/zhann/"><img src="https://img.shields.io/badge/%E2%96%B6%20Try%20zhann%20Studio%20Live%20in%20Browser-No%20Install%20%C2%B7%20Shareable%20%23flow%20URLs-9b8cff?style=for-the-badge" alt="Try zhann Studio Live in Browser" /></a>
  </p>
</div>

<br/>

<p align="center">
  <a href="https://oguzhan-yildirim.github.io/zhann/">
    <img src="assets/preview.svg" alt="zhann Studio visual canvas, permission bubble, blind judge, score gate and live run panel" width="100%" />
  </a>
</p>

---

## Why zhann exists

Most visual agent builders ship their own LLM runtime and ask for API keys. They turn your coding agent into a second-class citizen.

**zhann** was born from a real production problem: modeling a game arena from concept art in Blender. The first attempts looked terrible — the same agent that built the model kept grading its own work and calling it "good enough." The breakthrough came from spawning a **fresh, zero-context critic** that only saw the renders and reference art, calibrated against a real benchmark (`8.8/10`), looping until it cleared `8.5/10`. It took **67 iterations**, and along the way exposed every failure mode of agent loops ([read the full 67-revision story on X](https://x.com/claudenciaga/article/2130545147335020750)):

| Failure mode in real runs | First-class feature in zhann |
| --- | --- |
| The builder grades its own output and flatters itself | **Blind wall (`evidence only` wire)** — judges never see the conversation, worker notes, or prior scores |
| One critic scores the same version `7.8` then `8.9` | **Multi-judge panel** (`×3`, `×5`) with median/mean/min aggregation, disagreement alarms, and optional **`escalateOnDisagreement`** human routing |
| A fluent output passes on style points despite a fatal defect | **Hard pass/fail rubric gates (`minScore`)** — any criterion can set a hard floor (even zero-weight) that blocks passing regardless of weighted total |
| Scores drift between runs | **Calibration anchor** — give the jury one concrete reference piece with a known score |
| Critics penalize deliberate project constraints | **Canon vs. rubric** — fixed requirements are separated so judges grade execution, not existence |
| Version 64 breaks what worked in version 63 | **Snapshot every version + regression detector** — keeps the best and tells the worker which version to restore |
| Forty revisions spin between `6.8` and `7.6` | **Plateau detector** — escalates to a human when `N` iterations gain less than `ε` |
| Worker quietly skips checks or resubmits old files | **Conductor owns state** — hashes evidence with SHA-256 and rejects missing, unchanged, or recycled bytes |
| Batch outputs devolve into copy-paste templates | **Series audit mode** — judges an entire batch together to catch repetition |
| An agent approves its own checkpoint | **Human-only gates** — `app_decide` is gated off on terminal hosts; only a person can approve or send back |

---

## What makes the canvas different

Inspired by architectural bubble diagrams and Grasshopper's spatial clarity:

- **Six crisp blocks:** `Brief` · `Agent` · `Evidence` · `Blind judge` · `Gate` · `Human`
- **Permission bubbles:** Wrap any agent in an organic visual bubble to declare exactly which paths it may write, which shell commands or hosts it may touch, git commit/push limits, and which MCP servers it may call. Drag a node into or out of a bubble to change its permissions.
- **Explicit context walls:** Every wire declares what crosses it — `full context`, `evidence only` (dashed teal), or `verdict only` (dotted amber). The validator refuses any graph that leaks conversation history into a judge or creates an unguarded loop.
- **Live run drawer, side-by-side version diff, version viewer & Blackbox HTML replay:** Watch the score trajectory climb against the gate threshold and anchor, spot regressions and plateaus instantly, compare any two versions via the built-in **Diff** modal (`zhann diff` / `zhann_diff_versions`), inspect snapshotted images side-by-side with judge sub-scores, approve or send back directly, and export a **secret-redacted standalone HTML replay** in one click.
- **Shareable `#flow=` URLs, `.zhann.json` Import/Export & 8 built-in templates:** Compress any canvas workflow straight into a `#flow=z1...` share link in the browser playground, export/import `.zhann.json` files directly in Studio, or start from 8 production templates (`reference-to-3d`, `code-change-review`, `pr-security-audit`, `ui-design-to-code`, `ui-visual-qa`, `citation-gated-research`, `series-audit`, `research-fact-check`).
- **Unified Suite Control Plane (`Suite` button):** Integrates the 5 sibling tools organically into the canvas — **MCP X-Ray** token/security posture on Permission Bubbles, **Skill Doctor** & **Find My Skill** `SKILL.md` attachments and hygiene checks on Agent nodes, **MCP Switchboard** 5-host readiness inside the Compile Dialog, and **Agent Blackbox** redacted HTML replays in the Run Panel.

---

## One canvas, seven compiler targets

`zhann` uses **your existing AI coding agent** — no duplicate runtime, no extra API keys. Draw once, compile to native files (JSON files are merged safely; `AGENTS.md`/`GEMINI.md` sections update cleanly between markers):

| Platform | Generated files | Blind judges | Agent tool limits | Canvas |
| --- | --- | --- | --- | --- |
| **Claude Code** | `.claude/agents/*.md`, `.claude/commands/zhann-*.md`, `.claude/settings.json`, `.mcp.json` | Native sub-agents | Native `tools:` + allow/deny | Browser (`zhann studio`) |
| **Antigravity** | `.agents/plugins/zhann/` (`plugin.json`, `mcp_config.json`, `skills/zhann-*/SKILL.md`) | Native sub-agents | Native sub-agent flags | Inline MCP App (`+ → zhann`) |
| **Codex** | `AGENTS.md` (marked section), `.zhann/out/codex/config.toml`, custom prompt | External runner (`ZHANN_JUDGE_CMD`) | Sandbox mode | Browser (`zhann studio`) |
| **Cursor** | `.cursor/rules/zhann-*.mdc`, `.cursor/mcp.json` | External runner (`ZHANN_JUDGE_CMD`) | Prompted | Browser (`zhann studio`) |
| **Gemini CLI** | `GEMINI.md` (marked section), `.gemini/commands/zhann/*.toml`, `.gemini/settings.json` | External runner (`ZHANN_JUDGE_CMD`) | Prompted | Browser (`zhann studio`) |
| **Cline / Roo Code** | `.clinerules/zhann-*.md` (marked section), `.zhann/out/cline/mcp.json` (snippet) | External runner (`ZHANN_JUDGE_CMD`) | Prompted | Browser (`zhann studio`) |
| **GitHub Copilot** | `.github/instructions/zhann-*.instructions.md` (line-1 YAML frontmatter + markers), `.vscode/mcp.json` | External runner (`ZHANN_JUDGE_CMD`) | Prompted | Browser (`zhann studio`) |

Run `zhann compile <flow> --target cline --write` to generate a [Cline workspace rule](https://docs.cline.bot/customization/cline-rules). For [Roo Code](https://github.com/RooCodeInc/Roo-Code/blob/main/apps/docs/docs/features/custom-instructions.md), copy the generated Markdown file into `.roo/rules/`. Copy only the `zhann` entry from `.zhann/out/cline/mcp.json` into `mcpServers` in the extension’s [MCP settings](https://docs.cline.bot/mcp/mcp-overview). The compiler leaves those settings untouched. If `.clinerules` is a single file, move its contents into a Markdown file in a `.clinerules/` directory before compiling.

> **Honest fallback:** Hosts without isolated sub-agents never fake blindness in the same chat. Set `ZHANN_JUDGE_CMD` (for example `claude -p`, `codex exec --sandbox read-only -`, or `gemini -p`) and `zhann_run_judges` runs each judge in its own clean process.

---

## Quickstart

Requires **Node.js >= 20**. Live on npm (`zhann@1.7.0`) and Official MCP Registry — zero API keys required.

### 1. Instant try in any project (via `npx`)

```bash
# Create a flow from a built-in template
npx -y zhann init --template reference-to-3d

# Open the visual canvas in your browser (127.0.0.1, token-authenticated)
npx -y zhann studio reference-to-3d

# Validate blind walls, loops, and permissions
npx -y zhann validate reference-to-3d

# Preview or write native configs for all targets
npx -y zhann compile reference-to-3d --target all
npx -y zhann compile reference-to-3d --target claude --write

# Inspect the 6-tool Suite Control Plane (MCP X-Ray, Skill Doctor, Host Sync)
npx -y zhann suite reference-to-3d

# Compare two saved versions, including each judge's scores and evidence hashes
npx -y zhann diff <runId> v63 v64
npx -y zhann diff <runId> v63 v64 --json

# Export a secret-redacted standalone HTML replay of any run
npx -y zhann replay <runId>
```

`diff` compares saved scores and SHA-256 hashes from the first version to the second.
It lists added, modified, removed and unchanged files and shows how to restore the
best version from its snapshots. It leaves your files untouched. Use `--json` for
full hashes and score deltas. Missing scores and deltas are `null`.

### 2. From source / Antigravity plugin install

```bash
git clone https://github.com/oguzhan-yildirim/zhann.git
cd zhann
npm ci
npm run build
npm test
```

Install directly into **Antigravity** (adds **zhann** to your side pane `+` menu and sidebar immediately):

```bash
npm run install:antigravity
```

### 3. Built-in templates

Run `zhann templates` for the full list. Examples include the following workflows.

- **`reference-to-3d`** — Concept art in, game-ready asset out; 4-angle render snapshots, 3 blind art directors, calibration anchor, ship at `8.5`.
- **`code-change-review`** — Implementer plus 3 blind PR reviewers who only see the diff and raw test output; merge at `8.0`.
- **`ui-visual-qa`** — Compare desktop light and dark, mobile and interaction states with an approved set. Three blind critics flag visual defects before a human checks the live controls.
- **`series-audit`** — Batch production audited all at once to catch copy-paste templates across a set.
- **`research-fact-check`** — Sourced report checked by a blind fact-checker who never saw the drafting thread.

Start with `zhann init --template ui-visual-qa`. Put four approved captures in `benchmark/` and set their known score on the jury’s calibration anchor (default `8.5`). For each pass the implementer replaces the matching files in `screenshots/current/`.

| Capture | Browser view at 1× |
| --- | --- |
| `desktop-dark.png` and `desktop-light.png` | The same screen at 1440×900 in each theme |
| `mobile.png` | Light theme at 390×844 |
| `states.png` | Two 1440×900 light frames side by side, with keyboard focus on the primary action and the result of clicking it |

A contrast score below `8` blocks a visual pass even if the weighted score reaches `8.5`. At the human checkpoint, measure contrast and exercise controls with both pointer and keyboard. A screenshot alone cannot confirm that a control works.

---

## MCP server setup

Add **zhann** as a standard stdio MCP server:

```bash
# Claude Code
claude mcp add zhann -- npx -y zhann --stdio
```

Or in `.mcp.json` / `.cursor/mcp.json` / `.gemini/settings.json`:

```json
{
  "mcpServers": {
    "zhann": {
      "command": "npx",
      "args": ["-y", "zhann", "--stdio"]
    }
  }
}
```

### Exposed MCP tools

| Tool | Purpose |
| --- | --- |
| `zhann_open_studio` | Opens the interactive MCP App canvas (or directs terminal hosts to `npx zhann studio`) |
| `zhann_list_flows` / `zhann_create_flow` / `zhann_get_flow` / `zhann_save_flow` | Manage `.zhann/flows/*.zhann.json` graphs |
| `zhann_validate_flow` | Lint blind-judge leaks, unguarded loops, privileged judges, missing anchors, and bubble mismatches |
| `zhann_compile_flow` | Preview or write native files for any subset of targets |
| `zhann_start_run` / `zhann_next_step` | Start or resume a conductor-owned run |
| `zhann_submit_work` | Collect declared evidence globs, verify SHA-256 freshness, snapshot files, advance to judge |
| `zhann_submit_verdict` | Record one blind judge verdict bound to `versionHash`, aggregate panel, evaluate gate |
| `zhann_run_judges` | Execute the judge panel in separate OS processes via `ZHANN_JUDGE_CMD` |
| `zhann_get_run` / `zhann_stop_run` | Inspect score history or stop a run while preserving the best version |
| `zhann_diff_versions` | Read-only diff of scores, per-judge verdicts, SHA-256 evidence hashes, and restore paths between two versions |
| `zhann_suite_status` | Inspect the 6-tool suite, MCP X-Ray token/security lens, Skill Doctor hygiene, and 5-host readiness |
| `zhann_export_replay` | Export a secret-and-PII-redacted standalone HTML replay of a run |

Human checkpoints (`zhann approve <runId> <nodeId>` / `zhann revise <runId> <nodeId> --note "..."` or the Studio UI decision card) are intentionally excluded from terminal model tool lists.

---

## Security & zero telemetry

- **Zero telemetry, zero cloud calls, zero API keys.** Everything lives locally under `<project>/.zhann/`.
- **Strict localhost Studio:** binds only to `127.0.0.1`, validates `Host` and `Origin` (blocking DNS rebinding), requires a per-session random token, and restricts `/api/call` to the `app_*` allowlist.
- **Project boundary enforcement:** `resolveProjectDir` rejects `/` and `$HOME` and requires a real project marker (`.git`, `package.json`, `AGENTS.md`, `.zhann`, etc.). Set `ZHANN_LOCK_PROJECT=1` to pin every call strictly to one folder.
- **Automated tests** cover schema/validation, scoring math, full conductor lifecycles, all compiler targets, safe JSON/marker writers, Suite discovery, Blackbox replay redaction, project boundaries, MCP protocol E2E, HTTP bridge security, and the compiled CLI.

See [SECURITY.md](SECURITY.md) for the full threat model.

---

## Support & Creator

Built by **[Oğuzhan Yıldırım](https://oguzhan-yildirim.github.io)** as part of an open-source MCP & AI-agent tooling suite ([MCP X-Ray](https://github.com/oguzhan-yildirim/mcp-xray) · [Skill Doctor](https://github.com/oguzhan-yildirim/skill-doctor) · [Agent Blackbox](https://github.com/oguzhan-yildirim/agent-blackbox) · [Find My Skill](https://github.com/oguzhan-yildirim/find-my-skill) · [MCP Switchboard](https://github.com/oguzhan-yildirim/mcp-switchboard)).

**zhann** is MIT-licensed and free forever. If it saves you hours of blind-review loops or helps your team ship cleaner work, you can support ongoing development:

- [Sponsor on GitHub](https://github.com/sponsors/oguzhan-yildirim)
- [Portfolio & projects](https://oguzhan-yildirim.github.io)

---

<p align="center"><sub>MIT © 2026 Oğuzhan Yıldırım</sub></p>
