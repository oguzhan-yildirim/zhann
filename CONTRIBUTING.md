# Contributing to zhann

Thanks for taking an interest in **zhann**. Bug reports, new compiler targets, templates grounded in real workflows, and UI polish are all welcome.

## Local development

Requires Node.js >= 20.

```bash
git clone https://github.com/oguzhan-yildirim/zhann.git
cd zhann
npm ci
npm run typecheck
npm run build
npm test
```

To open the visual canvas against a sample project:

```bash
mkdir -p /tmp/zhann-sandbox && cd /tmp/zhann-sandbox && git init
node /path/to/zhann/dist/server.js init --template reference-to-3d
node /path/to/zhann/dist/server.js studio reference-to-3d
```

## Design principles to preserve

1. **Zero telemetry and zero API keys.** zhann does not call LLMs directly and does not phone home. Your host agent does the inference; zhann holds the graph, evidence hashes, scores, and gates.
2. **Real blindness.** Judges must never receive conversation history, worker notes, or prior scores. Any change that softens the `artifact`-only wire rule will be rejected.
3. **Human checkpoints stay human.** `app_decide` is gated off on terminal hosts and never exposed to worker models.
4. **Honest capability matrix.** When a host does not support a feature natively (such as isolated sub-agents), compile cleanly to a fallback and say so plainly in the notes.
5. **Non-destructive compilation.** Merging into `settings.json`, `.mcp.json`, `AGENTS.md`, or `GEMINI.md` must never overwrite unrelated user settings.

## Pull request checklist

- `npm run typecheck` passes with zero errors
- `npm run build` builds both `dist/studio.html` and `dist/server.js` cleanly
- `npm test` passes (add unit or MCP E2E tests for new behavior)
- `npm run pack:check` produces a clean tarball
- No hardcoded tokens, credentials, or external runtime dependencies in `dist/studio.html` (CSP-safe single-file bundle)
