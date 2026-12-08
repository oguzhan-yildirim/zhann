# Changelog

All notable changes to **zhann** are documented here.

## [1.0.0] - 2026-12-08

### Added
- **Visual Studio Canvas (`dist/studio.html`)**: React Flow node editor with 6 first-class block types (`brief`, `agent`, `artifact`, `judge`, `gate`, `human`), organic convex-hull **Permission Bubbles** (drag nodes in/out to assign permissions), **Context-Policy Wires** (`full`, `artifact`, `verdict`), live **Gate Gauges**, dark & light themes, undo/redo, autosave, and keyboard shortcuts.
- **Blind Jury Conductor (`src/core/conductor.ts`)**: Deterministic state machine over MCP and CLI with evidence glob verification, SHA-256 hashing (rejects missing, byte-identical, or previously submitted evidence), per-version artifact snapshots under `.zhann/runs/<id>/v<n>/`, multi-judge panel aggregation (`median` / `mean` / `min`), disagreement flagging, calibration anchors, intentional canon separation, plateau escalation, regression detection with restore pointers, `shippedVersion` tracking, and human-only checkpoints.
- **5-Platform Compiler (`src/core/compile.ts`)**: Compiles one `.zhann.json` graph into native project configuration for **Claude Code**, **Codex**, **Cursor**, **Antigravity**, and **Gemini CLI**, with non-destructive JSON merging and marker-scoped Markdown updates.
- **Live Run Panel & Version Viewer**: Real-time score trajectory SVG chart (threshold, calibration anchor, running best, spread whiskers, regression markers, plateau bands), event log, inline human approve/revise decision card, and multi-angle evidence inspector.
- **4 Built-in Templates**: `reference-to-3d`, `code-change-review`, `series-audit`, and `research-fact-check`.
- **Standalone Local Studio (`zhann studio`)**: Token-authenticated `127.0.0.1` HTTP bridge for terminal hosts without native MCP App rendering, plus full MCP App `aux_pane` and `global` support in Antigravity.
- **187 Automated Tests**: Full unit, validator, scoring, conductor, compiler/writer, glob/store, project-boundary, MCP protocol E2E, HTTP bridge, and compiled CLI tests.
