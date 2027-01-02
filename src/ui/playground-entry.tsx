import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Check, Copy, ExternalLink, RotateCcw, Share2, Sparkles, UserRoundCheck } from "lucide-react";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import type { Flow } from "../shared/schema.js";
import { decodeFlowHash, encodeFlowHash } from "../core/share.js";
import { listTemplates } from "../core/templates.js";
import { Studio } from "./Studio.js";
import { createPlaygroundBridge, importSharedFlowIntoStorage, resetPlaygroundStorage } from "./playground.js";

const templateCount = listTemplates().length;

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
  const [initialFlowId, setInitialFlowId] = useState<string>("reference-to-3d");
  const [activeRunId, setActiveRunId] = useState<string | null>("run-tokamak-67");
  const [sharedNotice, setSharedNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);
  const [ready, setReady] = useState(() => !window.location.hash.includes("flow="));
  const currentFlowRef = useRef<Flow | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("zhann-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Decode shared `#flow=...` URL hash on initial load or hash change
  useEffect(() => {
    const loadFromHash = async () => {
      if (!window.location.hash.includes("flow=")) {
        setReady(true);
        return;
      }
      const decoded = await decodeFlowHash(window.location.hash);
      if (decoded) {
        const id = importSharedFlowIntoStorage(decoded);
        setInitialFlowId(id);
        setActiveRunId(null);
        setSharedNotice(`Loaded shared flow: ${decoded.name}`);
        setSeed((s) => s + 1);
      }
      setReady(true);
    };
    void loadFromHash();
    const onHash = () => void loadFromHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const bridge = useMemo(() => createPlaygroundBridge(), [seed]);

  const handleFlowChange = useCallback((f: Flow | null) => {
    currentFlowRef.current = f;
  }, []);

  const reset = () => {
    resetPlaygroundStorage();
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    setSharedNotice(null);
    setInitialFlowId("reference-to-3d");
    setActiveRunId("run-tokamak-67");
    setSeed((s) => s + 1);
  };

  const shareFlow = async () => {
    const flow = currentFlowRef.current;
    if (!flow) return;
    try {
      const hash = await encodeFlowHash(flow);
      const url = `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;
      window.history.replaceState(null, "", hash);
      await navigator.clipboard?.writeText(url);
      setShared(true);
      setSharedNotice(null);
      window.setTimeout(() => setShared(false), 2000);
    } catch {
      // ignore clipboard errors
    }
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
          LIVE PLAYGROUND · v1.7.0
        </span>
        <span className="pgbar__text">
          {sharedNotice ?? `100% in-browser · ${templateCount} templates, shareable #flow URLs, 7-host compiler & Mermaid export.`}
        </span>
        <div className="pgbar__acts">
          <button
            type="button"
            className="pgbar__link"
            onClick={() => void shareFlow()}
            title="Encode this workflow into a shareable URL and copy to clipboard"
          >
            {shared ? <Check size={12} /> : <Share2 size={12} />} {shared ? "Link copied!" : "Share URL"}
          </button>
          <button
            type="button"
            className="pgbar__link"
            onClick={() => {
              setSharedNotice(null);
              setInitialFlowId("reference-to-3d");
              setActiveRunId("run-tokamak-67");
              setSeed((s) => s + 1);
            }}
            title="Inspect the completed 67-revision Tokamak Arena run"
          >
            <Sparkles size={12} /> 67-Rev
          </button>
          <button
            type="button"
            className="pgbar__link"
            onClick={() => {
              setSharedNotice(null);
              setInitialFlowId("reference-to-3d");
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
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied!" : "npx zhann"}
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
      {ready && (
        <Studio
          key={`${seed}:${initialFlowId}:${activeRunId ?? "none"}`}
          bridge={bridge}
          projectDir="~/sandbox/tokamak-arena"
          initialFlowId={initialFlowId}
          initialRunId={activeRunId}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          onFlowChange={handleFlowChange}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PlaygroundApp />
  </StrictMode>
);
