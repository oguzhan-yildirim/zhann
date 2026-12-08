# Security Policy

## Architecture & threat model

**zhann** runs entirely locally on your machine with zero telemetry, zero remote API calls, and no embedded LLM API keys.

Key boundaries enforced in code:

- **Localhost-only Studio bridge:** `zhann studio` binds strictly to `127.0.0.1`, validates the `Host` and `Origin` headers (rejecting DNS-rebinding attempts with HTTP 421/403), requires a per-session random bearer token, and restricts `/api/call` exclusively to the `app_*` allowlist.
- **Human-only checkpoint gating:** On non-UI terminal hosts (`claude-code`, `codex`, `cursor`, `gemini-cli`, `opencode`, `aider`, `continue`, `cline`, `zed`) that do not advertise the MCP Apps UI extension (`io.modelcontextprotocol/ui`), `app_*` tools (including `app_decide`) are disabled after `initialize` so models cannot approve their own work.
- **Project directory boundary:** `resolveProjectDir` refuses filesystem roots, `$HOME`, and non-project directories (requiring an explicit project marker such as `.git`, `package.json`, `AGENTS.md`, or `.zhann`), and can be pinned strictly via `ZHANN_LOCK_PROJECT=1`. Compiled writes verify `isInside(projectDir, target)` before touching disk.
- **CSP-safe single-file UI:** `dist/studio.html` bundles all JS and CSS inline with zero external network fetches, fonts, or scripts.
- **Shell execution scope:** zhann only spawns an external command when the user explicitly configures `ZHANN_JUDGE_CMD` and invokes `zhann_run_judges`, with a strict timeout (`ZHANN_JUDGE_TIMEOUT_MS`).

## Supported versions

| Version | Supported |
| --- | --- |
| `1.x` | Yes |

## Reporting a vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities. Use GitHub's private Security Advisory tab (`Security → Advisories → Report a vulnerability`) on [oguzhan-yildirim/zhann](https://github.com/oguzhan-yildirim/zhann/security/advisories/new). You will receive an acknowledgement within 48 hours.
