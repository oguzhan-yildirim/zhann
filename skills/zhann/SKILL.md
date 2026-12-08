---
name: zhann
description: >-
  Visual multi-agent workflow canvas, compiler, and MCP conductor with permission
  bubbles, blind judges, score gates (plateau & regression detection), and human
  checkpoints across Claude Code, Codex, Cursor, Antigravity, and Gemini CLI. Use
  whenever the user wants to design an agent diagram, enforce blind evaluation
  loops until a target score, configure agent permissions visually, or run/inspect
  a zhann flow.
---

# zhann

`zhann` separates **designing** a multi-agent workflow from **running** it:

- **Visual canvas (`zhann_open_studio`)**: bubble diagrams for permissions, explicit context-wall wires (`full`, `artifact`, `verdict`), blind judge panels with calibration anchors and canon, score gates with plateau/regression detection, and human-only checkpoints.
- **Compiler (`zhann_compile_flow`)**: generates native config for **Claude Code**, **Codex**, **Cursor**, **Antigravity**, and **Gemini CLI** without clobbering existing JSON or Markdown.
- **MCP conductor (`zhann_start_run`, `zhann_next_step`, `zhann_submit_work`, `zhann_submit_verdict`, `zhann_run_judges`)**: owns state, evidence hashes, snapshots, score aggregation, and gates so a worker agent cannot waive its own quality bar.

## When to use which tool

1. **Open the canvas**: call `zhann_open_studio` (optional `flowId`, `runId`, `projectDir`). On terminal hosts without MCP App rendering, tell the user to run `npx zhann studio`.
2. **Create or edit flows**: use `zhann_list_flows`, `zhann_create_flow` (templates: `reference-to-3d`, `code-change-review`, `series-audit`, `research-fact-check`), `zhann_get_flow`, `zhann_save_flow`, and `zhann_validate_flow`.
3. **Compile for any host**: call `zhann_compile_flow` (dry-run preview by default; pass `write: true` once confirmed).
4. **Run a flow**: call `zhann_start_run` and follow every packet strictly:
   - `work`: perform the task inside the node's permission bubble, write the declared evidence files, and call `zhann_submit_work`.
   - `judge`: spawn `panel` fresh isolated read-only sub-agents with **only** the packet's `prompt` verbatim (never share conversation history, worker notes, or previous scores), then call `zhann_submit_verdict` once per judge with `versionHash`. If the host cannot spawn isolated sub-agents, call `zhann_run_judges` (requires `ZHANN_JUDGE_CMD`).
   - `human`: stop immediately and notify the user. Only a person may approve or revise (via zhann Studio or `zhann approve` / `zhann revise`).
   - `done`: report the outcome, `shippedVersion`, and `shippedFiles`.

## Non-negotiable rules

- Never edit files inside `.zhann/`.
- Never paraphrase, soften, or add context to a blind judge prompt.
- Never fake or bypass missing/unchanged evidence rejections — fix the actual output and resubmit.
