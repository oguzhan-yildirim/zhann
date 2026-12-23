import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Check, Copy, ExternalLink, RotateCcw, Sparkles, UserRoundCheck } from "lucide-react";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import { Studio } from "./Studio.js";
import { createPlaygroundBridge, resetPlaygroundStorage } from "./playground.js";

function initialTheme(): "light" | "dark" {
  try {
    const saved = localStorage.getItem("zhann-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore
  }
  return "dark";
}

function PlaygroundApp() {
  const [theme, setTheme] = useState<"light" | "dark">(initialTheme);
  const [seed, setSeed] = useState(0);
  const [activeRunId, setActiveRunId] = useState<string>("run-tokamak-67");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("zhann-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const bridge = useMemo(() => createPlaygroundBridge(), [seed]);

  const reset = () => {
    resetPlaygroundStorage();
    setActiveRunId("run-tokamak-67");
    setSeed((s) => s + 1);
  };

  const copyInstall = () => {
    void navigator.clipboard?.writeText("npx zhann studio").then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="pgwrap">
      <div className="pgbar" role="banner">
        <span className="pgbar__badge">
          <span className="pgbar__dot" />
          LIVE PLAYGROUND · v1.4.0
        </span>
        <span className="pgbar__text">
          100% in-browser · Drag bubbles, compile for 5 hosts, or inspect &amp; diff the 67-rev run.
        </span>
        <div className="pgbar__acts">
          <button
            type="button"
            className="pgbar__link"
            onClick={() => {
              setActiveRunId("run-tokamak-67");
              setSeed((s) => s + 1);
            }}
            title="Inspect the completed 67-revision Tokamak Arena run"
          >
            <Sparkles size={12} /> 67-Rev Run
          </button>
          <button
            type="button"
            className="pgbar__link"
            onClick={() => {
              setActiveRunId("run-human-gate");
              setSeed((s) => s + 1);
            }}
            title="Test an interactive Human Checkpoint (Approve or Send back)"
          >
            <UserRoundCheck size={12} /> Human Gate
          </button>
          <button type="button" className="pgbar__link" onClick={reset} title="Reset sandbox edits and demo runs">
            <RotateCcw size={12} /> Reset
          </button>
          <button type="button" className="pgbar__link" onClick={copyInstall} title="Copy local launch command">
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied!" : "npx zhann studio"}
          </button>
          <a className="pgbar__link" href="../" title="Back to Oğuzhan Yıldırım Portfolio">
            Portfolio
          </a>
          <a
            className="pgbar__link pgbar__link--cta"
            href="https://github.com/oguzhan-yildirim/zhann"
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub <ExternalLink size={11} />
          </a>
        </div>
      </div>
      <Studio
        key={`${seed}:${activeRunId}`}
        bridge={bridge}
        projectDir="~/sandbox/tokamak-arena"
        initialFlowId="reference-to-3d"
        initialRunId={activeRunId}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PlaygroundApp />
  </StrictMode>
);
