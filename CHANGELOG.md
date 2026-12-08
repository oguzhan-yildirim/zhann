# Changelog

All notable changes to **zhann** are documented here.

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
