import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type OnConnect,
  applyNodeChanges,
} from "@xyflow/react";
import type { ContextPolicy, Flow, FlowEdge, NodeOf, NodeType, Port } from "../../shared/schema.js";
import type { SuiteStatus } from "../../shared/suite.js";
import { edgeTypes, type ZEdge } from "./edges.js";
import { nodeTypes, type NodeRunOverlay, type ZNode } from "./nodes.js";
import { ZoneLayer, pointInPolygon, zoneShapes, type Rect } from "./zones.js";
import { createNode, uniqueId } from "../meta.js";

export type Selection = { kind: "node" | "edge" | "zone"; id: string } | null;

export interface CanvasProps {
  flow: Flow;
  onChange: (updater: (f: Flow) => Flow, opts?: { commit?: boolean }) => void;
  selection: Selection;
  onSelect: (s: Selection) => void;
  overlay: Map<string, NodeRunOverlay>;
  issuesByNode: Map<string, { errors: number; warnings: number }>;
  issuesByEdge: Map<string, "error" | "warning">;
  flowingEdges: Set<string>;
  edgeCounts: Map<string, number>;
  fitKey: string;
  suite?: SuiteStatus | null;
}

const DEFAULT_SIZE: Record<NodeType, { w: number; h: number }> = {
  brief: { w: 240, h: 130 },
  agent: { w: 240, h: 140 },
  artifact: { w: 240, h: 140 },
  judge: { w: 270, h: 210 },
  gate: { w: 240, h: 200 },
  human: { w: 240, h: 150 },
};

function defaultContext(sourceType: NodeType, targetType: NodeType, port: Port): ContextPolicy {
  if (targetType === "judge") return "artifact";
  if (sourceType === "judge" || sourceType === "gate" || port === "revise" || port === "retry" || port === "escalate") return "verdict";
  return "full";
}

export function connectionProblem(flow: Flow, c: { source: string; target: string; sourceHandle?: string | null }): string | null {
  const s = flow.nodes.find((n) => n.id === c.source);
  const t = flow.nodes.find((n) => n.id === c.target);
  if (!s || !t) return "missing node";
  if (s.id === t.id) return "A node cannot feed itself.";
  if (t.type === "brief") return "Briefs have no input.";
  if (t.type === "judge" && s.type !== "artifact") return "Judges only take evidence. Route the work through an Evidence node.";
  if (t.type === "artifact" && s.type !== "agent") return "Evidence is produced by an agent.";
  if (t.type === "gate" && s.type !== "judge") return "Gates are fed by a judge.";
  const port = (c.sourceHandle ?? "out") as Port;
  if (flow.edges.some((e) => e.source === s.id && e.port === port && e.target === t.id)) return "Already connected.";
  if (flow.edges.some((e) => e.source === s.id && e.port === port) && (s.type === "gate" || s.type === "human")) return `The ${port} output is already wired.`;
  return null;
}

export function Canvas(props: CanvasProps) {
  const { flow, onChange, selection, onSelect, overlay, issuesByNode, issuesByEdge, flowingEdges, edgeCounts, fitKey, suite } = props;
  const rf = useReactFlow();
  const [rfNodes, setRfNodes] = useState<ZNode[]>([]);
  const [hoverZone, setHoverZone] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const hintTimer = useRef<number | undefined>(undefined);

  const serverMap = useMemo(() => (suite ? new Map(suite.mcpServers.map((s) => [s.name.toLowerCase(), s])) : undefined), [suite]);
  const skillMap = useMemo(() => (suite ? new Map(suite.skills.map((s) => [s.name.toLowerCase(), s])) : undefined), [suite]);

  const zonesById = useMemo(() => new Map(flow.zones.map((z) => [z.id, z])), [flow.zones]);
  const gateThreshold = useMemo(() => {
    const g = flow.nodes.find((n) => n.type === "gate");
    return g && g.type === "gate" ? g.data.threshold : undefined;
  }, [flow.nodes]);

  // Sync flow → React Flow nodes, keeping measured sizes and in-flight drags.
  useEffect(() => {
    setRfNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      return flow.nodes.map((n) => {
        const p = byId.get(n.id);
        const zone = n.zone ? zonesById.get(n.zone) : undefined;
        return {
          ...(p ?? {}),
          id: n.id,
          type: n.type,
          position: p?.dragging ? p.position : n.position,
          selected: selection?.kind === "node" && selection.id === n.id,
          data: {
            node: n,
            zone: zone ? { label: zone.label, color: zone.color } : undefined,
            issues: issuesByNode.get(n.id),
            run: overlay.get(n.id),
            threshold: gateThreshold,
            skillWarn:
              n.type === "agent" && skillMap
                ? (n as NodeOf<"agent">).data.skills.reduce((acc, name) => {
                    const sk = skillMap.get(name.toLowerCase());
                    return acc + (!sk ? 1 : sk.issues.length);
                  }, 0)
                : 0,
          },
        } as ZNode;
      });
    });
  }, [flow.nodes, zonesById, selection, issuesByNode, overlay, gateThreshold, skillMap]);

  useEffect(() => {
    const t = window.setTimeout(() => rf.fitView({ padding: 0.16, duration: 360, maxZoom: 1.05 }), 220);
    return () => window.clearTimeout(t);
  }, [fitKey, rf]);

  // Backward wires get their own lane so loops do not overlap.
  const lanes = useMemo(() => {
    const pos = new Map(flow.nodes.map((n) => [n.id, n.position]));
    const back = flow.edges
      .filter((e) => (pos.get(e.target)?.x ?? 0) < (pos.get(e.source)?.x ?? 0) - 30)
      .sort((a, b) => (pos.get(a.source)!.x - pos.get(a.target)!.x) - (pos.get(b.source)!.x - pos.get(b.target)!.x));
    return new Map(back.map((e, i) => [e.id, i]));
  }, [flow.edges, flow.nodes]);

  const rfEdges: ZEdge[] = useMemo(
    () =>
      flow.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.port,
        targetHandle: "in",
        type: "context",
        selected: selection?.kind === "edge" && selection.id === e.id,
        data: { context: e.context, port: e.port, lane: lanes.get(e.id) ?? 0, flowing: flowingEdges.has(e.id), count: edgeCounts.get(e.id), issue: issuesByEdge.get(e.id) },
      })),
    [flow.edges, selection, lanes, flowingEdges, edgeCounts, issuesByEdge]
  );

  const rects = useCallback(
    (exclude?: string) => {
      const map = new Map<string, Rect[]>();
      for (const n of rfNodes) {
        const fn = n.data.node;
        if (!fn.zone || n.id === exclude) continue;
        const size = DEFAULT_SIZE[fn.type];
        const r: Rect = { x: n.position.x, y: n.position.y, w: n.measured?.width ?? size.w, h: n.measured?.height ?? size.h };
        const list = map.get(fn.zone) ?? [];
        list.push(r);
        map.set(fn.zone, list);
      }
      return map;
    },
    [rfNodes]
  );

  const shapes = useMemo(() => zoneShapes(flow.zones, rects()), [flow.zones, rects]);

  const flash = (msg: string) => {
    setHint(msg);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 2600);
  };

  const onNodesChange = useCallback(
    (changes: NodeChange<ZNode>[]) => {
      const keep = changes.filter((c) => c.type !== "select");
      setRfNodes((nds) => applyNodeChanges(keep, nds));
      const removed = keep.filter((c) => c.type === "remove").map((c) => (c as { id: string }).id);
      if (removed.length) {
        onChange(
          (f) => ({
            ...f,
            nodes: f.nodes.filter((n) => !removed.includes(n.id)),
            edges: f.edges.filter((e) => !removed.includes(e.source) && !removed.includes(e.target)),
          }),
          { commit: true }
        );
        onSelect(null);
      }
    },
    [onChange, onSelect]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange<ZEdge>[]) => {
      const removed = changes.filter((c) => c.type === "remove").map((c) => (c as { id: string }).id);
      if (removed.length) {
        onChange((f) => ({ ...f, edges: f.edges.filter((e) => !removed.includes(e.id)) }), { commit: true });
        onSelect(null);
      }
    },
    [onChange, onSelect]
  );

  const zoneUnderNode = useCallback(
    (node: ZNode): string | null | undefined => {
      const fn = node.data.node;
      const size = DEFAULT_SIZE[fn.type];
      const cx = node.position.x + (node.measured?.width ?? size.w) / 2;
      const cy = node.position.y + (node.measured?.height ?? size.h) / 2;
      const others = zoneShapes(flow.zones, rects(node.id));
      for (const s of others) if (pointInPolygon([cx, cy], s.hull)) return s.zone.id;
      // Outside every other bubble: leave the current one if it still has other members.
      if (fn.zone && others.some((s) => s.zone.id === fn.zone)) return null;
      return undefined; // keep as is
    },
    [flow.zones, rects]
  );

  const onNodeDrag = useCallback(
    (_: unknown, node: ZNode) => {
      const z = zoneUnderNode(node);
      setHoverZone(typeof z === "string" ? z : null);
    },
    [zoneUnderNode]
  );

  const onNodeDragStop = useCallback(
    (_: unknown, node: ZNode, nodes: ZNode[]) => {
      setHoverZone(null);
      const moved = new Map((nodes.length ? nodes : [node]).map((n) => [n.id, n.position]));
      const z = zoneUnderNode(node);
      const prevZone = node.data.node.zone;
      onChange(
        (f) => ({
          ...f,
          nodes: f.nodes.map((n) => {
            const p = moved.get(n.id);
            let next = p ? { ...n, position: { x: Math.round(p.x), y: Math.round(p.y) } } : n;
            if (n.id === node.id && z !== undefined && z !== prevZone) next = { ...next, zone: z ?? undefined };
            return next;
          }),
        }),
        { commit: true }
      );
      if (z !== undefined && z !== prevZone) {
        const label = z ? flow.zones.find((x) => x.id === z)?.label : prevZone ? flow.zones.find((x) => x.id === prevZone)?.label : "";
        flash(z ? `Moved into "${label}"` : `Left "${label}"`);
      }
    },
    [onChange, zoneUnderNode, flow.zones]
  );

  const onConnect: OnConnect = useCallback(
    (c: Connection) => {
      const problem = connectionProblem(flow, c);
      if (problem) {
        flash(problem);
        return;
      }
      const s = flow.nodes.find((n) => n.id === c.source)!;
      const t = flow.nodes.find((n) => n.id === c.target)!;
      const port = (c.sourceHandle ?? "out") as Port;
      const id = uniqueId(`e-${s.id}-${port === "out" ? "" : `${port}-`}${t.id}`, new Set(flow.edges.map((e) => e.id)));
      const edge: FlowEdge = { id, source: s.id, target: t.id, port, context: defaultContext(s.type, t.type, port) };
      onChange((f) => ({ ...f, edges: [...f.edges, edge] }), { commit: true });
      onSelect({ kind: "edge", id });
    },
    [flow, onChange, onSelect]
  );

  const isValidConnection = useCallback(
    (c: Connection | ZEdge) => connectionProblem(flow, { source: c.source, target: c.target, sourceHandle: c.sourceHandle }) === null,
    [flow]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      const type = e.dataTransfer.getData("application/zhann-node") as NodeType;
      if (!type) return;
      e.preventDefault();
      const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const node = createNode(type, flow, { x: Math.round(p.x - 120), y: Math.round(p.y - 40) });
      onChange((f) => ({ ...f, nodes: [...f.nodes, node] }), { commit: true });
      onSelect({ kind: "node", id: node.id });
    },
    [rf, flow, onChange, onSelect]
  );

  return (
    <div className="canvas" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <ReactFlow<ZNode, ZEdge>
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onNodeClick={(_, n) => onSelect({ kind: "node", id: n.id })}
        onEdgeClick={(_, e) => onSelect({ kind: "edge", id: e.id })}
        onPaneClick={() => onSelect(null)}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        deleteKeyCode={["Backspace", "Delete"]}
        selectionOnDrag={false}
        multiSelectionKeyCode={null}
        minZoom={0.2}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
        connectionRadius={28}
        snapToGrid
        snapGrid={[10, 10]}
        defaultEdgeOptions={{ type: "context" }}
      >
        <ZoneLayer
          shapes={shapes}
          selectedZoneId={selection?.kind === "zone" ? selection.id : null}
          hoverZoneId={hoverZone}
          serverMap={serverMap}
          onSelect={(id) => onSelect({ kind: "zone", id })}
        />
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} className="canvas__grid" />
        <Controls showInteractive={false} position="bottom-left" className="canvas__controls" />
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          className="canvas__minimap"
          nodeColor={(n) => `var(--c-${(n as ZNode).data.node.type})`}
          nodeStrokeWidth={0}
          nodeBorderRadius={6}
          maskColor="var(--minimap-mask)"
        />
      </ReactFlow>
      {hint && <div className="canvas__hint">{hint}</div>}
      {flow.nodes.length === 0 && (
        <div className="canvas__empty">
          <p>Drag blocks from the left, or start from a template.</p>
          <p className="muted">Brief → Agent → Evidence → Blind judge → Gate. Wrap agents in a bubble to give them permissions.</p>
        </div>
      )}
    </div>
  );
}
