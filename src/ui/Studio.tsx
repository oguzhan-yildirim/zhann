import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import {
  Blocks,
  ChevronDown,
  CircleDashed,
  Code2,
  Download,
  FolderOpen,
  History,
  Moon,
  Play,
  Plus,
  Redo2,
  Sun,
  Trash2,
  Undo2,
  Upload,
  CircleCheck,
  CircleX,
  TriangleAlert,
  LoaderCircle,
  Cloud,
  Activity,
} from "lucide-react";
import type { Flow, NodeType } from "../shared/schema.js";
import type { RunSummary } from "../shared/run.js";
import { exportFlowJson, importFlowJson } from "../core/share.js";
import { validateFlow, type Issue } from "../core/validate.js";
import type { Bridge, RunPayload, StudioState, ArtifactPreview, SuiteStatus } from "./bridge.js";
import { Canvas, type Selection } from "./canvas/Canvas.js";
import type { NodeRunOverlay } from "./canvas/nodes.js";
import { Inspector } from "./panels/Inspector.js";
import { RunPanel } from "./panels/RunPanel.js";
import { SuiteDialog, type SuiteTab } from "./panels/SuiteDialog.js";
import { CompileDialog, Logo, RunDialog, TemplatesDialog, Welcome } from "./panels/dialogs.js";
import { PALETTE_ORDER, TYPE_META, ZONE_COLORS, createNode, fmtScore, timeAgo, uniqueId } from "./meta.js";

interface StudioProps {
  bridge: Bridge;
  projectDir: string;
  initialFlowId: string | null;
  initialRunId: string | null;
  theme: "light" | "dark";
  onToggleTheme?: () => void;
  onFlowChange?: (flow: Flow | null) => void;
}

export function Studio(props: StudioProps) {
  return (
    <ReactFlowProvider>
      <StudioInner {...props} />
    </ReactFlowProvider>
  );
}

interface Toast {
  id: number;
  msg: string;
  error?: boolean;
}

const ACTIVE = new Set(["running", "waiting_human"]);

function StudioInner({ bridge, projectDir, initialFlowId, initialRunId, theme, onToggleTheme, onFlowChange }: StudioProps) {
  const rf = useReactFlow();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [st, setSt] = useState<StudioState | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [selection, setSelection] = useState<Selection>(null);
  const [runPayload, setRunPayload] = useState<RunPayload | null>(null);
  const [suite, setSuite] = useState<SuiteStatus | null>(null);
  const [suiteIntent, setSuiteIntent] = useState<{ tab: SuiteTab; skillMode: "local" | "github" }>({ tab: "overview", skillMode: "local" });
  const [dialog, setDialog] = useState<null | "compile" | "run" | "templates" | "suite">(null);
  const [menu, setMenu] = useState<null | "flows" | "runs">(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [fitKey, setFitKey] = useState("init");
  const [thumb, setThumb] = useState<{ key: string; url: string } | null>(null);

  const savedJson = useRef<string>("");
  const past = useRef<Flow[]>([]);
  const future = useRef<Flow[]>([]);
  const lastPush = useRef(0);
  const knownRuns = useRef<Set<string>>(new Set());
  const [, force] = useState(0);

  const toast = useCallback((msg: string, error?: boolean) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg, error }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 6000 : 3200);
  }, []);

  // ------------------------------------------------------------ loading

  const loadSuite = useCallback(
    async (flowId?: string | null) => {
      try {
        const res = await bridge.call<SuiteStatus>("app_suite_status", flowId ? { flowId } : {});
        setSuite(res);
      } catch {
        // non-blocking
      }
    },
    [bridge]
  );

  const loadState = useCallback(
    async (flowId?: string | null) => {
      const s = await bridge.call<StudioState>("app_state", flowId ? { flowId } : {});
      setSt(s);
      setFlow(s.flow);
      savedJson.current = s.flow ? JSON.stringify(s.flow) : "";
      setSaveState("saved");
      past.current = [];
      future.current = [];
      setSelection(null);
      setFitKey(`${s.flow?.id ?? "none"}-${Date.now()}`);
      s.runs.forEach((r) => knownRuns.current.add(r.id));
      void loadSuite(s.flow?.id ?? null);
      return s;
    },
    [bridge, loadSuite]
  );

  useEffect(() => {
    loadState(initialFlowId).catch((e) => toast(e instanceof Error ? e.message : String(e), true));
  }, [loadState, initialFlowId, toast]);

  const openRun = useCallback(
    async (runId: string) => {
      try {
        const p = await bridge.call<RunPayload>("app_get_run", { runId });
        setRunPayload(p);
        setMenu(null);
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), true);
      }
    },
    [bridge, toast]
  );

  useEffect(() => {
    if (initialRunId) void openRun(initialRunId);
  }, [initialRunId, openRun]);

  // ------------------------------------------------------------ editing + history

  const change = useCallback((updater: (f: Flow) => Flow) => {
    setFlow((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      if (next === prev) return prev;
      const now = Date.now();
      if (now - lastPush.current > 650) {
        past.current = [...past.current.slice(-99), prev];
        future.current = [];
      }
      lastPush.current = now;
      return next;
    });
  }, []);

  const undo = useCallback(() => {
    setFlow((cur) => {
      const prev = past.current.pop();
      if (!prev || !cur) return cur;
      future.current.push(cur);
      lastPush.current = 0;
      return prev;
    });
    force((x) => x + 1);
  }, []);

  const redo = useCallback(() => {
    setFlow((cur) => {
      const next = future.current.pop();
      if (!next || !cur) return cur;
      past.current.push(cur);
      lastPush.current = 0;
      return next;
    });
    force((x) => x + 1);
  }, []);

  // ------------------------------------------------------------ autosave

  const save = useCallback(
    async (f: Flow) => {
      const json = JSON.stringify(f);
      if (json === savedJson.current) return;
      setSaveState("saving");
      try {
        await bridge.call("app_save_flow", { flow: f });
        savedJson.current = json;
        setSaveState("saved");
      } catch (e) {
        setSaveState("error");
        toast(e instanceof Error ? e.message : String(e), true);
      }
    },
    [bridge, toast]
  );

  useEffect(() => {
    onFlowChange?.(flow);
  }, [flow, onFlowChange]);

  const exportCurrentFlow = useCallback(() => {
    if (!flow) return;
    setMenu(null);
    const json = exportFlowJson(flow);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${flow.id}.zhann.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Exported ${flow.id}.zhann.json`);
  }, [flow, toast]);

  const importJsonFile = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text();
        const parsed = importFlowJson(raw);
        await bridge.call("app_save_flow", { flow: parsed });
        await loadState(parsed.id);
        toast(`Imported "${parsed.name}"`);
      } catch (e) {
        toast(`Import failed: ${e instanceof Error ? e.message : String(e)}`, true);
      }
    },
    [bridge, loadState, toast]
  );

  useEffect(() => {
    if (!flow) return;
    if (JSON.stringify(flow) === savedJson.current) return;
    setSaveState("dirty");
    const t = window.setTimeout(() => void save(flow), 700);
    return () => window.clearTimeout(t);
  }, [flow, save]);

  // ------------------------------------------------------------ keyboard

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea, select, [contenteditable]");
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (flow) void save(flow);
      } else if (mod && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (e.key === "Escape") {
        setMenu(null);
        setDialog(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flow, save, undo, redo]);

  // ------------------------------------------------------------ polling: runs + external edits

  useEffect(() => {
    if (!st) return;
    const t = window.setInterval(async () => {
      try {
        const s = await bridge.call<StudioState>("app_state", flow ? { flowId: flow.id } : {});
        setSt((prev) => (prev ? { ...prev, runs: s.runs, flows: s.flows } : s));
        for (const r of s.runs) {
          if (!knownRuns.current.has(r.id)) {
            knownRuns.current.add(r.id);
            if (ACTIVE.has(r.status) && flow && r.flowId === flow.id) {
              toast("Your agent started a run");
              void openRun(r.id);
            }
          }
        }
        // The agent may edit the flow through zhann_save_flow; pick that up when nothing is pending here.
        if (s.flow && flow && s.flow.id === flow.id && JSON.stringify(flow) === savedJson.current) {
          const remote = JSON.stringify(s.flow);
          if (remote !== savedJson.current && (s.flow.meta.updatedAt ?? "") > (flow.meta.updatedAt ?? "")) {
            savedJson.current = remote;
            setFlow(s.flow);
            toast("Flow updated by your agent");
          }
        }
      } catch {
        // transient
      }
    }, 3000);
    return () => window.clearInterval(t);
  }, [st, bridge, flow, toast, openRun]);

  const runActive = runPayload ? ACTIVE.has(runPayload.run.status) : false;
  useEffect(() => {
    if (!runPayload || !runActive) return;
    const id = runPayload.run.id;
    const t = window.setInterval(async () => {
      try {
        setRunPayload(await bridge.call<RunPayload>("app_get_run", { runId: id }));
      } catch {
        // transient
      }
    }, 1500);
    return () => window.clearInterval(t);
  }, [runPayload?.run.id, runActive, bridge]);

  // ------------------------------------------------------------ derived

  const validation = useMemo(() => (flow ? validateFlow(flow) : null), [flow]);

  const issuesByNode = useMemo(() => {
    const m = new Map<string, { errors: number; warnings: number }>();
    for (const i of validation?.issues ?? []) {
      if (!i.nodeId || i.severity === "info") continue;
      const cur = m.get(i.nodeId) ?? { errors: 0, warnings: 0 };
      if (i.severity === "error") cur.errors++;
      else cur.warnings++;
      m.set(i.nodeId, cur);
    }
    return m;
  }, [validation]);

  const issuesByEdge = useMemo(() => {
    const m = new Map<string, "error" | "warning">();
    for (const i of validation?.issues ?? []) if (i.edgeId && i.severity !== "info") m.set(i.edgeId, i.severity === "error" ? "error" : m.get(i.edgeId) ?? "warning");
    return m;
  }, [validation]);

  const run = runPayload && flow && runPayload.run.flowId === flow.id ? runPayload.run : null;

  // Latest evidence thumbnail for the canvas.
  const latest = run?.versions[run.versions.length - 1];
  useEffect(() => {
    if (!run || !latest) return;
    const idx = latest.files.findIndex((f) => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.path));
    if (idx < 0) return;
    const key = `${run.id}:${latest.n}`;
    if (thumb?.key === key) return;
    bridge
      .call<ArtifactPreview>("app_artifact", { runId: run.id, version: latest.n, index: idx })
      .then((a) => a.kind === "image" && setThumb({ key, url: a.dataUrl }))
      .catch(() => undefined);
  }, [run?.id, latest?.n, bridge]); // eslint-disable-line react-hooks/exhaustive-deps

  const overlay = useMemo(() => {
    const m = new Map<string, NodeRunOverlay>();
    if (!run || !flow) return m;
    const scored = run.versions.filter((v) => typeof v.score === "number");
    const best = run.versions.find((v) => v.n === run.bestVersion);
    for (const n of flow.nodes) {
      const o: NodeRunOverlay = { active: run.cursor === n.id, waiting: run.cursor === n.id && run.status === "waiting_human", versions: 0, thumbs: [] };
      if (n.type === "agent") o.versions = run.versions.length;
      if (n.type === "artifact" && thumb && latest && thumb.key === `${run.id}:${latest.n}`) o.thumbs = [thumb.url];
      if (n.type === "gate") {
        o.lastScore = scored[scored.length - 1]?.score;
        o.bestScore = best?.score;
      }
      m.set(n.id, o);
    }
    return m;
  }, [run, flow, thumb, latest]);

  const flowingEdges = useMemo(() => new Set(run && run.cursor && ACTIVE.has(run.status) && flow ? flow.edges.filter((e) => e.target === run.cursor).map((e) => e.id) : []), [run, flow]);

  const edgeCounts = useMemo(() => {
    const m = new Map<string, number>();
    if (!run || !flow) return m;
    const retries = run.events.filter((e) => e.type === "gate.retry").length;
    const revises = run.events.filter((e) => e.type === "human.decided" && e.data?.decision === "revise").length;
    for (const e of flow.edges) {
      if (e.port === "retry") m.set(e.id, retries);
      if (e.port === "revise") m.set(e.id, revises);
    }
    return m;
  }, [run, flow]);

  // ------------------------------------------------------------ actions

  const canvasCenter = () => {
    const el = document.querySelector(".canvas");
    const r = el?.getBoundingClientRect();
    const p = rf.screenToFlowPosition({ x: r ? r.left + r.width / 2 : window.innerWidth / 2, y: r ? r.top + r.height / 2 : window.innerHeight / 2 });
    return { x: Math.round(p.x - 120 + (Math.random() - 0.5) * 60), y: Math.round(p.y - 60 + (Math.random() - 0.5) * 60) };
  };

  const addNode = (type: NodeType) => {
    if (!flow) return;
    const node = createNode(type, flow, canvasCenter());
    change((f) => ({ ...f, nodes: [...f.nodes, node] }));
    setSelection({ kind: "node", id: node.id });
  };

  const addBubble = () => {
    if (!flow) return;
    const id = uniqueId("bubble", new Set(flow.zones.map((z) => z.id)));
    const color = ZONE_COLORS[flow.zones.length % ZONE_COLORS.length];
    const zone = { id, label: `Bubble ${flow.zones.length + 1}`, color, permissions: { write: [], shell: "none" as const, shellAllow: [], network: "none" as const, networkAllow: [], git: "none" as const, mcpServers: [] } };
    const sel = selection?.kind === "node" ? flow.nodes.find((n) => n.id === selection.id) : undefined;
    if (sel && (sel.type === "agent" || sel.type === "human")) {
      change((f) => ({ ...f, zones: [...f.zones, zone], nodes: f.nodes.map((n) => (n.id === sel.id ? { ...n, zone: id } : n)) }));
    } else {
      const agent = { ...createNode("agent", flow, canvasCenter()), zone: id };
      change((f) => ({ ...f, zones: [...f.zones, zone], nodes: [...f.nodes, agent] }));
    }
    setSelection({ kind: "zone", id });
  };

  const createFlow = async (template?: string) => {
    setDialog(null);
    try {
      if (flow) await save(flow);
      const res = await bridge.call<{ flow: Flow }>("app_create_flow", template ? { template } : { name: "Untitled flow" });
      await loadState(res.flow.id);
      setRunPayload(null);
      toast(`Created "${res.flow.name}"`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
    }
  };

  const switchFlow = async (id: string) => {
    setMenu(null);
    if (flow) await save(flow);
    await loadState(id);
    setRunPayload(null);
  };

  const deleteFlow = async () => {
    if (!flow) return;
    if (!window.confirm(`Delete "${flow.name}"? Runs are kept.`)) return;
    setMenu(null);
    await bridge.call("app_delete_flow", { flowId: flow.id });
    savedJson.current = "";
    await loadState(null);
    toast("Flow deleted");
  };

  const openSuite = useCallback((tab: SuiteTab = "overview", skillMode: "local" | "github" = "local") => {
    setSuiteIntent({ tab, skillMode });
    setDialog("suite");
    void loadSuite(flow?.id ?? null);
  }, [flow?.id, loadSuite]);

  const attachSkillToFlow = useCallback(
    (skillName: string) => {
      if (!flow) return;
      const targetId =
        selection?.kind === "node" && flow.nodes.find((n) => n.id === selection.id)?.type === "agent"
          ? selection.id
          : flow.nodes.find((n) => n.type === "agent")?.id;
      if (!targetId) {
        toast("Add an Agent node first to attach a skill.", true);
        return;
      }
      change((f) => ({
        ...f,
        nodes: f.nodes.map((n) =>
          n.id === targetId && n.type === "agent" && !n.data.skills.includes(skillName)
            ? { ...n, data: { ...n.data, skills: [...n.data.skills, skillName] } }
            : n
        ),
      }));
      toast(`Attached skill "${skillName}"`);
    },
    [flow, selection, change, toast]
  );

  const allowServerInFlow = useCallback(
    (serverName: string) => {
      if (!flow) return;
      const targetZoneId =
        selection?.kind === "zone" ? selection.id : flow.zones[0]?.id;
      if (!targetZoneId) {
        toast("Create a Permission Bubble first to allow an MCP server.", true);
        return;
      }
      change((f) => ({
        ...f,
        zones: f.zones.map((z) =>
          z.id === targetZoneId && !z.permissions.mcpServers.includes(serverName)
            ? { ...z, permissions: { ...z.permissions, mcpServers: [...z.permissions.mcpServers, serverName] } }
            : z
        ),
      }));
      toast(`Allowed MCP server "${serverName}" in bubble`);
    },
    [flow, selection, change, toast]
  );

  const focusIssue = (i: Issue) => {
    if (i.nodeId) {
      setSelection({ kind: "node", id: i.nodeId });
      rf.fitView({ nodes: [{ id: i.nodeId }], duration: 400, maxZoom: 1.15, padding: 0.6 });
    } else if (i.edgeId) setSelection({ kind: "edge", id: i.edgeId });
    else if (i.zoneId) setSelection({ kind: "zone", id: i.zoneId });
  };

  // ------------------------------------------------------------ render

  if (!st) {
    return (
      <div className="boot">
        <div className="boot__mark" />
        <span>Loading flows…</span>
      </div>
    );
  }

  const flowRuns: RunSummary[] = st.runs.filter((r) => !flow || r.flowId === flow.id);

  return (
    <div className={`studio ${runPayload ? "has-run" : ""}`}>
      <header className="topbar">
        <Logo />
        <span className="topbar__sep" />
        <div className="menuwrap">
          <button type="button" className="flowpick" onClick={() => setMenu(menu === "flows" ? null : "flows")}>
            <FolderOpen size={14} />
            <span>{flow ? flow.name : "No flow"}</span>
            <ChevronDown size={13} />
          </button>
          {menu === "flows" && (
            <div className="menu" onMouseLeave={() => setMenu(null)}>
              <div className="menu__label">Flows in {projectDir.split(/[\\/]/).slice(-2).join("/")}</div>
              {st.flows.map((f) => (
                <button key={f.id} type="button" className={`menu__item ${flow?.id === f.id ? "is-on" : ""}`} onClick={() => void switchFlow(f.id)}>
                  <span>{f.name}</span>
                  <small>{f.nodes} nodes</small>
                </button>
              ))}
              <div className="menu__sep" />
              <button type="button" className="menu__item" onClick={() => (setMenu(null), setDialog("templates"))}>
                <Plus size={13} /> New flow…
              </button>
              <button type="button" className="menu__item" onClick={() => (setMenu(null), importInputRef.current?.click())}>
                <Upload size={13} /> Import .zhann.json…
              </button>
              {flow && (
                <button type="button" className="menu__item" onClick={exportCurrentFlow}>
                  <Download size={13} /> Export .zhann.json
                </button>
              )}
              {flow && (
                <button type="button" className="menu__item menu__item--danger" onClick={() => void deleteFlow()}>
                  <Trash2 size={13} /> Delete this flow
                </button>
              )}
            </div>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.zhann.json,application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importJsonFile(file);
            }}
          />
        </div>
        {flow && (
          <span className={`savestate savestate--${saveState}`} title={saveState === "error" ? "Save failed" : undefined}>
            {saveState === "saving" ? <LoaderCircle size={12} className="spin" /> : <Cloud size={12} />}
            {saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving" : saveState === "dirty" ? "Editing" : "Not saved"}
          </span>
        )}
        <div className="topbar__spacer" />
        {flow && (
          <>
            <button type="button" className="iconbtn" title="Undo (⌘Z)" onClick={undo} disabled={!past.current.length}>
              <Undo2 size={15} />
            </button>
            <button type="button" className="iconbtn" title="Redo (⇧⌘Z)" onClick={redo} disabled={!future.current.length}>
              <Redo2 size={15} />
            </button>
            {validation && (
              <button type="button" className={`vpill ${validation.errors ? "is-err" : validation.warnings ? "is-warn" : "is-ok"}`} onClick={() => setSelection(null)} title="Show checks">
                {validation.errors ? <CircleX size={13} /> : validation.warnings ? <TriangleAlert size={13} /> : <CircleCheck size={13} />}
                {validation.errors ? `${validation.errors} error${validation.errors > 1 ? "s" : ""}` : validation.warnings ? `${validation.warnings} warning${validation.warnings > 1 ? "s" : ""}` : "Ready"}
                <span className="vpill__blind">
                  {validation.stats.blindJudges}/{validation.stats.judges} blind
                </span>
              </button>
            )}
            <div className="menuwrap">
              <button type="button" className={`btn btn--ghost ${run && ACTIVE.has(run.status) ? "is-live" : ""}`} onClick={() => setMenu(menu === "runs" ? null : "runs")}>
                {run && ACTIVE.has(run.status) ? <Activity size={14} /> : <History size={14} />} Runs
                {flowRuns.length > 0 && <span className="count">{flowRuns.length}</span>}
              </button>
              {menu === "runs" && (
                <div className="menu menu--right" onMouseLeave={() => setMenu(null)}>
                  <div className="menu__label">Runs of this flow</div>
                  {flowRuns.length ? (
                    flowRuns.map((r) => (
                      <button key={r.id} type="button" className="menu__item" onClick={() => void openRun(r.id)}>
                        <span className={`rdot rdot--${r.status}`} />
                        <span>
                          {r.status.replace("_", " ")} · best {fmtScore(r.bestScore)}
                        </span>
                        <small>{timeAgo(r.updatedAt)}</small>
                      </button>
                    ))
                  ) : (
                    <div className="menu__empty">No runs yet. Press Run.</div>
                  )}
                </div>
              )}
            </div>
            <button type="button" className="btn btn--ghost" onClick={() => openSuite("overview")} title="zhann Suite Control Plane (X-Ray, Skill Doctor, Find My Skill, Switchboard, Blackbox)">
              <Blocks size={14} /> Suite
              {suite && (
                <span className="count">
                  {suite.summary.installedTools}/{suite.summary.totalTools}
                </span>
              )}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setDialog("compile")} disabled={!validation?.ok} title={validation?.ok ? "Generate native config" : "Fix errors first"}>
              <Code2 size={14} /> Compile
            </button>
            <button type="button" className="btn btn--primary" onClick={() => setDialog("run")} disabled={!validation?.ok}>
              <Play size={14} /> Run
            </button>
          </>
        )}
        {onToggleTheme && (
          <button type="button" className="iconbtn" onClick={onToggleTheme} title="Theme">
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        )}
      </header>

      {!flow ? (
        <Welcome templates={st.templates} version={st.version} onPick={(id) => void createFlow(id)} onBlank={() => void createFlow()} />
      ) : (
        <div className="workspace">
          <nav className="palette" aria-label="Blocks">
            {PALETTE_ORDER.map((t) => {
              const m = TYPE_META[t];
              const I = m.icon;
              return (
                <button
                  key={t}
                  type="button"
                  className="pblock"
                  style={{ ["--accent" as string]: m.color }}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/zhann-node", t);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={() => addNode(t)}
                  title={`${m.label}: ${m.blurb}`}
                >
                  <span className="pblock__icon">
                    <I size={17} />
                  </span>
                  <span className="pblock__label">{m.label}</span>
                </button>
              );
            })}
            <span className="palette__sep" />
            <button type="button" className="pblock pblock--zone" onClick={addBubble} title="Permission bubble: wraps the selected agent, or a new one">
              <span className="pblock__icon">
                <CircleDashed size={17} />
              </span>
              <span className="pblock__label">Bubble</span>
            </button>
          </nav>

          <main className="stage">
            <Canvas
              flow={flow}
              onChange={change}
              selection={selection}
              onSelect={setSelection}
              overlay={overlay}
              issuesByNode={issuesByNode}
              issuesByEdge={issuesByEdge}
              flowingEdges={flowingEdges}
              edgeCounts={edgeCounts}
              fitKey={`${fitKey}:${runPayload ? "run" : "canvas"}`}
              suite={suite}
            />
            {runPayload && <RunPanel bridge={bridge} payload={runPayload} onClose={() => setRunPayload(null)} onChanged={setRunPayload} toast={toast} />}
          </main>

          <aside className="inspector">
            {validation && (
              <Inspector
                flow={flow}
                selection={selection}
                validation={validation}
                capabilities={st.capabilities}
                suite={suite}
                onChange={change}
                onSelect={setSelection}
                onFocus={focusIssue}
                onOpenSuite={openSuite}
              />
            )}
          </aside>
        </div>
      )}

      {dialog === "compile" && flow && <CompileDialog bridge={bridge} flow={flow} capabilities={st.capabilities} suite={suite} onClose={() => setDialog(null)} toast={toast} />}
      {dialog === "run" && flow && <RunDialog bridge={bridge} flow={flow} onClose={() => setDialog(null)} />}
      {dialog === "templates" && <TemplatesDialog templates={st.templates} onPick={(id) => void createFlow(id)} onBlank={() => void createFlow()} onClose={() => setDialog(null)} />}
      {dialog === "suite" && suite && (
        <SuiteDialog
          bridge={bridge}
          suite={suite}
          flow={flow}
          initialTab={suiteIntent.tab}
          initialSkillMode={suiteIntent.skillMode}
          onRefresh={() => loadSuite(flow?.id ?? null)}
          onAttachSkill={attachSkillToFlow}
          onAllowServer={allowServerInFlow}
          onClose={() => setDialog(null)}
          toast={toast}
        />
      )}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.error ? "toast--error" : ""}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </div>
  );
}
