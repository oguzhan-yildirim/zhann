import { useEffect, useMemo, useState } from "react";
import { Check, Copy, FilePlus2, FileCode2, FilePen, FileCheck2, Play, Sparkles, X, Boxes, Code2, Layers3, SearchCheck } from "lucide-react";
import type { Capability, Target } from "../../core/compile.js";
import { flowToMermaid } from "../../core/mermaid.js";
import type { TemplateInfo } from "../../core/templates.js";
import type { Flow } from "../../shared/schema.js";
import type { Bridge, CompileTargetResult, SuiteStatus } from "../bridge.js";

export function Logo({ size = 22, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="logo">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
        <defs>
          <linearGradient id="zl-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#b48cff" />
            <stop offset="0.55" stopColor="#7c8cff" />
            <stop offset="1" stopColor="#3dd6c4" />
          </linearGradient>
        </defs>
        <rect x="1" y="1" width="30" height="30" rx="9" fill="var(--logo-bg)" />
        <path d="M7.5 23 V14.5 a4.25 4.25 0 0 1 8.5 0 V23 M16 14.5 a4.25 4.25 0 0 1 8.5 0 V23" fill="none" stroke="url(#zl-g)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="7.5" cy="23.2" r="2.3" fill="#b48cff" />
        <circle cx="24.5" cy="23.2" r="2.3" fill="#3dd6c4" />
      </svg>
      {word && <span className="logo__word">zhann</span>}
    </span>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ghostbtn ghostbtn--sm"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1400);
        });
      }}
    >
      {done ? <Check size={12} /> : <Copy size={12} />} {done ? "Copied" : label}
    </button>
  );
}

// ---------------------------------------------------------------- compile

export function CompileDialog({
  bridge,
  flow,
  capabilities,
  suite,
  onClose,
  toast,
}: {
  bridge: Bridge;
  flow: Flow;
  capabilities: Capability[];
  suite?: SuiteStatus | null;
  onClose: () => void;
  toast: (m: string, e?: boolean) => void;
}) {
  const [target, setTarget] = useState<Target>("claude");
  const [results, setResults] = useState<Record<string, CompileTargetResult>>({});
  const [file, setFile] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setError(null);
    bridge
      .call<{ results: CompileTargetResult[] }>("app_compile", { flow, targets: [target], write: false })
      .then((r) => alive && (setResults((m) => ({ ...m, [target]: r.results[0] })), setFile(0)))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [bridge, flow, target]);

  const res = results[target];
  const cap = capabilities.find((c) => c.target === target);
  const readiness = suite?.hostReadiness.find((h) => h.target === target);
  const write = async (all: boolean) => {
    setBusy(true);
    try {
      const targets = all ? capabilities.map((c) => c.target) : [target];
      const r = await bridge.call<{ results: CompileTargetResult[] }>("app_compile", { flow, targets, write: true });
      const n = r.results.reduce((a, x) => a + x.written.filter((w) => w.action !== "unchanged").length, 0);
      setResults((m) => {
        const next = { ...m };
        for (const x of r.results) next[x.target] = x;
        return next;
      });
      toast(n ? `Wrote ${n} file(s) for ${targets.length} platform(s)` : "Everything was already up to date");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
    } finally {
      setBusy(false);
    }
  };

  const preview = res?.previews[file];
  return (
    <div className="modal" role="dialog" aria-modal onClick={onClose}>
      <div className="modal__card modal__card--wide compile" onClick={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <span className="modal__kind">COMPILE</span>
            <h3>Compile for {capabilities.length} agents</h3>
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <nav className="tabs">
          {capabilities.map((c) => (
            <button key={c.target} type="button" className={`tab ${c.target === target ? "is-on" : ""}`} onClick={() => setTarget(c.target)}>
              {c.name}
            </button>
          ))}
        </nav>
        {cap && <p className="compile__summary">{cap.summary}</p>}
        {readiness && (
          <div className="compile__ready">
            <span className={`flag ${readiness.configDetected ? "flag--best" : ""}`}>
              {readiness.configDetected ? `${readiness.name} config detected` : `${readiness.name} config not yet detected`}
            </span>
            <span className={`flag ${readiness.hasZhann ? "flag--best" : "flag--plateau"}`}>
              {readiness.hasZhann ? "zhann MCP registered" : "zhann MCP will be added on write"}
            </span>
            {readiness.requiredServers.length > 0 &&
              (readiness.missingServers.length === 0 ? (
                <span className="flag flag--best">all {readiness.requiredServers.length} flow MCP server(s) ready</span>
              ) : (
                <span className="flag flag--plateau">missing on {readiness.name}: {readiness.missingServers.join(", ")}</span>
              ))}
          </div>
        )}
        {error ? (
          <div className="callout callout--error">{error}</div>
        ) : !res ? (
          <div className="compile__loading">Compiling…</div>
        ) : (
          <div className="compile__body">
            <ul className="compile__files">
              {res.previews.map((p, i) => {
                const w = res.written.find((x) => x.path === p.path);
                const state = w ? w.action : p.exists ? (p.changed ? "update" : "same") : "new";
                return (
                  <li key={p.path}>
                    <button type="button" className={i === file ? "is-on" : ""} onClick={() => setFile(i)}>
                      {state === "new" || state === "created" ? <FilePlus2 size={14} /> : state === "same" || state === "unchanged" ? <FileCheck2 size={14} /> : <FilePen size={14} />}
                      <span className="compile__path">{p.path}</span>
                      <em className={`fstate fstate--${state}`}>{state}</em>
                    </button>
                    <small>{p.description}</small>
                  </li>
                );
              })}
              <li className="compile__notes">
                {res.notes.map((n, i) => (
                  <p key={i}>{n}</p>
                ))}
              </li>
            </ul>
            <div className="compile__code">
              {preview && (
                <>
                  <div className="compile__codehead">
                    <FileCode2 size={13} />
                    <code>{preview.path}</code>
                    <span className="muted small">
                      {preview.mode === "merge-json"
                        ? "merged into existing JSON"
                        : preview.mode === "merge-markers"
                          ? "section between zhann markers"
                          : preview.exists
                            ? "updated on compile"
                            : "written fresh"}
                    </span>
                    <CopyButton text={preview.rendered} />
                  </div>
                  <pre>{preview.rendered}</pre>
                </>
              )}
            </div>
          </div>
        )}
        <footer className="modal__foot">
          <span className="muted small">Writes into {bridge.mode === "http" ? "this project" : "the project folder"}. JSON is merged, never clobbered.</span>
          <CopyButton text={flowToMermaid(flow, { fenced: true })} label="Copy Mermaid" />
          <button type="button" className="btn btn--ghost" disabled={busy || !!error} onClick={() => write(true)}>
            Write all ({capabilities.length})
          </button>
          <button type="button" className="btn btn--primary" disabled={busy || !!error} onClick={() => write(false)}>
            <Check size={14} /> Write {cap?.name} files
          </button>
        </footer>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- run

const HOST_RUN: { name: string; setup: (id: string) => string; start: (id: string) => string }[] = [
  { name: "Claude Code", setup: () => "claude mcp add zhann -- npx -y zhann --stdio", start: (id) => `/zhann-${id}` },
  { name: "Codex", setup: () => "# paste .zhann/out/codex/config.toml into ~/.codex/config.toml", start: (id) => `Run the zhann flow "${id}"` },
  { name: "Cursor", setup: () => "# .cursor/mcp.json is written by Compile", start: (id) => `Run the zhann flow "${id}"` },
  { name: "Antigravity", setup: () => "# .agents/plugins/zhann is written by Compile", start: (id) => `Run the zhann flow "${id}"` },
  {
    name: "Cline / Roo Code",
    setup: () => "# copy the zhann entry from .zhann/out/cline/mcp.json into your extension's mcpServers",
    start: (id) => `Run the zhann flow "${id}"`,
  },
  {
    name: "GitHub Copilot",
    setup: () => "# .vscode/mcp.json is written by Compile",
    start: (id) => `Run the zhann flow "${id}"`,
  },
  {
    name: "Aider",
    setup: () => "# Set ZHANN_JUDGE_CMD in the zhann server environment, then launch Aider\naider --read CONVENTIONS.md",
    start: (id) => `Follow the playbook for the zhann flow "${id}" in CONVENTIONS.md`,
  },
  { name: "Gemini CLI", setup: () => "# .gemini/settings.json is written by Compile", start: (id) => `/zhann:${id}` },
];

export function RunDialog({ bridge, flow, onClose }: { bridge: Bridge; flow: Flow; onClose: () => void }) {
  const [host, setHost] = useState(0);
  const h = HOST_RUN[host];
  const prompt = `Run the zhann flow "${flow.id}": call zhann_start_run with flowId "${flow.id}" and follow every packet until it is done or waiting for me.`;
  return (
    <div className="modal" role="dialog" aria-modal onClick={onClose}>
      <div className="modal__card" onClick={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <span className="modal__kind">RUN</span>
            <h3>Your agent does the work. zhann keeps score.</h3>
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <div className="runhelp">
          {bridge.canMessage && bridge.sendMessage && (
            <div className="callout callout--brand">
              <Sparkles size={15} />
              <div>
                <b>Start it from this conversation</b>
                <span>Sends a message asking the agent to run the flow with the zhann conductor.</span>
              </div>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  void bridge.sendMessage!(prompt);
                  onClose();
                }}
              >
                <Play size={14} /> Run now
              </button>
            </div>
          )}
          <nav className="tabs tabs--sm">
            {HOST_RUN.map((x, i) => (
              <button key={x.name} type="button" className={`tab ${i === host ? "is-on" : ""}`} onClick={() => setHost(i)}>
                {x.name}
              </button>
            ))}
          </nav>
          <ol className="steps">
            <li>
              <b>Compile</b> the flow for {h.name} (top bar → Compile → Write).
            </li>
            <li>
              <b>Register</b> the conductor once:
              <div className="cmd">
                <code>{h.setup(flow.id)}</code>
                <CopyButton text={h.setup(flow.id)} />
              </div>
            </li>
            <li>
              <b>Start</b> it:
              <div className="cmd">
                <code>{h.start(flow.id)}</code>
                <CopyButton text={h.start(flow.id)} />
              </div>
            </li>
            <li>
              <b>Watch</b> the score climb here. Human checkpoints wait for you in the run panel.
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- templates

const TEMPLATE_ART: Record<string, React.ReactNode> = {
  "reference-to-3d": <Boxes size={20} />,
  "code-change-review": <Code2 size={20} />,
  "series-audit": <Layers3 size={20} />,
  "research-fact-check": <SearchCheck size={20} />,
};

export function TemplateGrid({ templates, onPick, onBlank }: { templates: TemplateInfo[]; onPick: (id: string) => void; onBlank: () => void }) {
  return (
    <div className="tgrid">
      {templates.map((t, i) => (
        <button key={t.id} type="button" className="tcard" style={{ ["--i" as string]: i }} onClick={() => onPick(t.id)}>
          <span className="tcard__art">{TEMPLATE_ART[t.id] ?? <Sparkles size={20} />}</span>
          <b>{t.name}</b>
          <span>{t.tagline}</span>
        </button>
      ))}
      <button type="button" className="tcard tcard--blank" onClick={onBlank}>
        <span className="tcard__art">
          <FilePlus2 size={20} />
        </span>
        <b>Blank canvas</b>
        <span>Start from nothing and wire it yourself.</span>
      </button>
    </div>
  );
}

export function Welcome({ templates, onPick, onBlank, version }: { templates: TemplateInfo[]; onPick: (id: string) => void; onBlank: () => void; version: string }) {
  const lines = useMemo(
    () => [
      ["Bubbles", "Agents live inside permission bubbles: what they may write, run and reach."],
      ["Blind judges", "Reviewers that only ever see the evidence, never the conversation."],
      ["Gates", "Loop until the panel says 8.5, with plateau and regression checks."],
      ["Everywhere", "Compile to 7 hosts: Claude Code, Codex, Cursor, Antigravity, Gemini CLI, Cline / Roo Code and GitHub Copilot."],
    ],
    []
  );
  return (
    <div className="welcome">
      <div className="welcome__hero">
        <Logo size={46} word={false} />
        <h1>
          Draw how your agents work.
          <br />
          <span>Let a blind jury decide when it's done.</span>
        </h1>
        <p className="muted">zhann {version} · a visual conductor for agent workflows</p>
      </div>
      <ul className="welcome__points">
        {lines.map(([a, b]) => (
          <li key={a}>
            <b>{a}</b>
            <span>{b}</span>
          </li>
        ))}
      </ul>
      <TemplateGrid templates={templates} onPick={onPick} onBlank={onBlank} />
    </div>
  );
}

export function TemplatesDialog({ templates, onPick, onBlank, onClose }: { templates: TemplateInfo[]; onPick: (id: string) => void; onBlank: () => void; onClose: () => void }) {
  return (
    <div className="modal" role="dialog" aria-modal onClick={onClose}>
      <div className="modal__card modal__card--wide" onClick={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <span className="modal__kind">NEW FLOW</span>
            <h3>Start from a proven shape</h3>
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <TemplateGrid templates={templates} onPick={onPick} onBlank={onBlank} />
      </div>
    </div>
  );
}
