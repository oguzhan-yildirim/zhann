# Changelog

All notable changes to **zhann** are documented here.

## [1.7.0] - 2027-01-02

### Added
- **GitHub Copilot compiler target (`--target copilot`)** by [@rajatkolhapure](https://github.com/rajatkolhapure) ([#19](https://github.com/oguzhan-yildirim/zhann/pull/19), closes [#16](https://github.com/oguzhan-yildirim/zhann/issues/16)): Compiles workflows into `.github/instructions/zhann-<flow>.instructions.md` and registers the zhann MCP server in `.vscode/mcp.json`, bringing zhann to **7 compiler targets** across CLI, MCP, Studio, and the live browser playground.
- **Mermaid Flowchart Export (`zhann mermaid <flow>` & Studio 1-click Copy Mermaid):** Export any visual canvas workflow into GitHub-Flavored Mermaid (`flowchart TD` / `--lr`, `--fence`, `--out`) preserving permission-zone subgraphs, blind-judge panels, hard rubric floor counts, score gates, and context-policy edge labels.

### Fixed
- **Frontmatter-preserving marker merges (`mergeMarkers`):** Keeps YAML frontmatter (`---\napplyTo: "**"\n---`) at line 1 of newly generated `.github/instructions/*.instructions.md` files while still preserving user notes and updating marker sections cleanly on recompile.

## [1.6.0] - 2027-01-01

### Added
- **Cline / Roo Code compiler target (`--target cline`)** by [@Pybsama](https://github.com/Pybsama) ([#15](https://github.com/oguzhan-yildirim/zhann/pull/15), closes [#4](https://github.com/oguzhan-yildirim/zhann/issues/4)): Compiles workflows into `.clinerules/zhann-<flow>.md` plus a ready-to-import MCP server snippet at `.zhann/out/cline/mcp.json` (with Roo Code `.roo/rules/` notes), bringing zhann to **6 compiler targets** across CLI, MCP, Studio, and the live browser playground.
- **Calibrated four-capture UI Visual QA template (`ui-visual-qa`)** by [@Pybsama](https://github.com/Pybsama) ([#14](https://github.com/oguzhan-yildirim/zhann/pull/14), closes [#6](https://github.com/oguzhan-yildirim/zhann/issues/6)): Ships an 8th built-in template for desktop/mobile/focus/dark-mode visual regression QA with a blind judge, calibration anchor, and hard accessibility floor.
- **227 Automated Tests** across 10 test files.

## [1.5.0] - 2026-12-25

### Added
- **Shareable Flow URLs (`#flow=z1...` / `src/core/share.ts`)**: Click **Share URL** in the live browser playground to DEFLATE-compress any workflow (nodes, Permission Bubbles, blind rubrics, hard gates, and edges) directly into a `#flow=...` URL hash. Opening the link decodes, Zod-validates (with a 128 KB safety cap), and opens the exact workflow on the canvas with zero backend.
- **One-click `.zhann.json` Export & Import in Studio**: Export any workflow straight from the Flow menu or import a local `.zhann.json` file with strict schema validation.
- **3 New Production Templates (7 built-in total)**:
  - `pr-security-audit` — Zero-network repo audit bubble + 3 blind AppSec judges with a hard `>= 8.0` vulnerability gate and disagreement-to-Human escalation.
  - `ui-design-to-code` — Responsive desktop/tablet/mobile screenshot QA graded by blind design critics with a hard `>= 7.5` accessibility & contrast floor.
  - `citation-gated-research` — Separates knockout factual integrity (zero-weight `>= 9.0` hard gate on fabricated citations) from style and clarity weights.

## [1.4.0] - 2026-12-23

### Added
- **Hard pass/fail rubric gates (`minScore` on rubric criteria)**: Any rubric criterion can now declare an optional `minScore` floor (`0..10`) — including zero-weight pure knockout checks. If the panel's aggregated score for that criterion falls below `minScore`, the conductor marks the version `hard-fail`, logs `gate.hard_fail`, blocks the gate from passing even when the weighted total clears `threshold`, keeps clean versions ahead of `hard-fail` versions in `bestVersion`, and returns the exact missed floors in worker feedback.
- **Disagreement-to-Human routing (`escalateOnDisagreement` on Gate nodes)**: Optionally route wide panel disagreement (`spread > judge.disagreement`) straight to the `escalate` (Human checkpoint) port instead of silently averaging or auto-shipping a split verdict (`gate.disagreement` event + feedback banner in Studio).
- **Evidence-cited judge prompt rule**: Blind judge prompts now display `[HARD GATE >= X]` beside floored criteria and instruct judges to cite concrete evidence (file, line, or visual region) for every deduction.
- **Studio Version Diff modal & zero-install Browser Playground**: Built-in side-by-side `Diff` modal in `RunPanel` (`zhann_diff_versions`) plus `npm run build:playground` powering the live browser sandbox at `oguzhan-yildirim.github.io/zhann/`.
- **208 Automated Tests** across 9 test files.

## [1.3.0] - 2026-12-20

### Added
- **Read-only MCP version diff tool (`zhann_diff_versions`)**: Exposes `diffVersions()` directly over MCP so Claude Code, Cursor, Antigravity, Codex, and Gemini CLI agents can inspect aggregate score deltas, per-criterion and per-judge changes, SHA-256 evidence file statuses, and best-version restore paths inside active evaluation loops (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`).
- Added end-to-end MCP protocol tests covering multi-version score/evidence diffs and unknown-version errors (`203/203` tests passing across 17 public MCP tools).

## [1.2.0] - 2026-12-20

### Added
- **Read-only run version diffing (`zhann diff <runId> <vA> <vB> [--json]`)** by [@Pybsama](https://github.com/Pybsama) ([#11](https://github.com/oguzhan-yildirim/zhann/pull/11), closes [#8](https://github.com/oguzhan-yildirim/zhann/issues/8)): Compare aggregate scores, per-criterion breakdowns, individual blind-judge verdicts, and SHA-256 evidence hashes (`added`, `modified`, `removed`, `unchanged`) between any two saved versions — plus manual snapshot restore paths — without touching working files.

### Changed
- **Official MCP Registry manifest (`server.json`)**: Tightened description to meet the 100-character registry cap and validated cleanly against `mcp-publisher validate`.
- **Dependencies**: Updated `esbuild` (`0.28.2`) and `lucide-react` (`0.577.0`) ([#1](https://github.com/oguzhan-yildirim/zhann/pull/1)).

## [1.1.1] - 2026-12-09

### Changed & Hardened
- **Strict default-deny gating for internal `app_*` Studio UI bridge tools**: Replaced the hardcoded terminal-client denylist with capability-based default-deny (`io.modelcontextprotocol/ui` extension check + explicit Antigravity / `zhann-studio` allowlist). Every headless or terminal MCP client (Claude Code, Codex, Cursor, Windsurf, Cline, Goose, MCP Inspector, registry scanners, or unknown agents) now receives only the 16 clean `zhann_*` conductor tools — eliminating `app_decide` exposure on unknown non-UI hosts and cutting per-turn tool schema context bloat by ~45%.
- **Polished MCP Tool Definitions (TDQS)**: Upgraded descriptions, parameter schemas, and `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) across all 16 `zhann_*` tools and 13 `app_*` UI bridge tools for crisp disambiguation and lower model tool-selection errors.
- **Glama Maintainer Manifest**: Added `glama.json` at repository root and Glama score badge in `README.md`.

## [1.1.0] - 2026-12-08

### Added
- **zhann Suite Control Plane (`SuiteDialog` + `src/core/suite.ts`)**: Unifies the entire 6-tool open-source suite right inside zhann Studio without turning it into a monolith:
  - **MCP X-Ray Lens**: Discovers configured MCP servers across Antigravity, Claude Code, Cursor, Codex, and Gemini CLI, reads cached `mcp-xray` probe metrics (token tax, tool count, latency, poisoning alerts), highlights posture directly on Permission Bubble pills, and adds a 1-click local MCP server picker in the Bubble Inspector.
  - **Skill Doctor & Find My Skill Lens**: Scans installed local `SKILL.md` skills across project and global agent folders, checks for duplicates, missing descriptions, broken local refs, oversized skills, and risky shell patterns; adds `skills: string[]` to Agent nodes (compiled into prompts across all 5 hosts) plus an opt-in GitHub `SKILL.md` search right inside Studio.
  - **MCP Switchboard Lens**: Computes a 5-platform Host Readiness Matrix comparing flow requirements against each host's detected MCP config, surfaced both in the Suite Control Center and inside the Compile Dialog.
  - **Agent Blackbox Replay Engine (`src/core/replay.ts`)**: Exports any run as a standalone, shareable, dark/light-themed single-file HTML replay (`.zhann/runs/<id>/replay.html`) with automatic secret & PII redaction (tokens, bearer headers, env secrets, emails, home paths, PEM keys), embedded evidence snapshots, score trajectory SVG, blind panel tables, and conductor timeline.
- **New MCP tools & CLI commands**: `zhann_suite_status`, `zhann_export_replay`, `zhann suite [flow] [--json]`, and `zhann replay <runId> [--out file.html]`.
- **192 Automated Tests** across 9 test files.

## [1.0.0] - 2026-12-08

### Added
- **Visual Studio Canvas (`dist/studio.html`)**: React Flow node editor with 6 first-class block types (`brief`, `agent`, `artifact`, `judge`, `gate`, `human`), organic convex-hull **Permission Bubbles** (drag nodes in/out to assign permissions), **Context-Policy Wires** (`full`, `artifact`, `verdict`), live **Gate Gauges**, dark & light themes, undo/redo, autosave, and keyboard shortcuts.
- **Blind Jury Conductor (`src/core/conductor.ts`)**: Deterministic state machine over MCP and CLI with evidence glob verification, SHA-256 hashing (rejects missing, byte-identical, or previously submitted evidence), per-version artifact snapshots under `.zhann/runs/<id>/v<n>/`, multi-judge panel aggregation (`median` / `mean` / `min`), disagreement flagging, calibration anchors, intentional canon separation, plateau escalation, regression detection with restore pointers, `shippedVersion` tracking, and human-only checkpoints.
- **5-Platform Compiler (`src/core/compile.ts`)**: Compiles one `.zhann.json` graph into native project configuration for **Claude Code**, **Codex**, **Cursor**, **Antigravity**, and **Gemini CLI**, with non-destructive JSON merging and marker-scoped Markdown updates.
- **Live Run Panel & Version Viewer**: Real-time score trajectory SVG chart (threshold, calibration anchor, running best, spread whiskers, regression markers, plateau bands), event log, inline human approve/revise decision card, and multi-angle evidence inspector.
- **4 Built-in Templates**: `reference-to-3d`, `code-change-review`, `series-audit`, and `research-fact-check`.
- **Standalone Local Studio (`zhann studio`)**: Token-authenticated `127.0.0.1` HTTP bridge for terminal hosts without native MCP App rendering, plus full MCP App `aux_pane` and `global` support in Antigravity.
- **187 Automated Tests**: Full unit, validator, scoring, conductor, compiler/writer, glob/store, project-boundary, MCP protocol E2E, HTTP bridge, and compiled CLI tests.
