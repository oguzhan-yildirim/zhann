import { memo } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from "@xyflow/react";
import { EyeOff, MessageSquareQuote, RotateCcw } from "lucide-react";
import type { ContextPolicy, Port } from "../../shared/schema.js";

export interface ZEdgeData extends Record<string, unknown> {
  context: ContextPolicy;
  port: Port;
  lane: number;
  flowing?: boolean;
  count?: number;
  issue?: "error" | "warning";
}

export type ZEdge = Edge<ZEdgeData>;

const PORT_TONE: Partial<Record<Port, string>> = {
  pass: "pass",
  approve: "pass",
  retry: "retry",
  revise: "retry",
  escalate: "escalate",
};

/** Route wires that run backwards (feedback loops) underneath the nodes instead of through them. */
function loopPath(sx: number, sy: number, tx: number, ty: number, lane: number): [string, number, number] {
  const drop = Math.max(sy, ty) + 120 + lane * 34;
  const out = 46 + lane * 8;
  const d = [
    `M ${sx} ${sy}`,
    `C ${sx + out} ${sy}, ${sx + out} ${drop}, ${sx - 10} ${drop}`,
    `L ${tx + 10} ${drop}`,
    `C ${tx - out} ${drop}, ${tx - out} ${ty}, ${tx} ${ty}`,
  ].join(" ");
  return [d, (sx + tx) / 2, drop];
}

export const ContextEdge = memo(function ContextEdge(props: EdgeProps<ZEdge>) {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd } = props;
  const backwards = targetX < sourceX - 30;
  let path: string;
  let lx: number;
  let ly: number;
  if (backwards) {
    [path, lx, ly] = loopPath(sourceX, sourceY, targetX, targetY, data?.lane ?? 0);
  } else {
    [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.35 });
  }
  const ctx = data?.context ?? "full";
  const tone = data?.port ? PORT_TONE[data.port] : undefined;
  const cls = ["zw", `zw--${ctx}`, tone ? `zw--${tone}` : "", selected ? "is-selected" : "", data?.flowing ? "is-flowing" : "", data?.issue ? `has-${data.issue}` : ""]
    .filter(Boolean)
    .join(" ");

  const showBadge = ctx !== "full" || backwards || selected;
  return (
    <>
      <path d={path} className="zw__halo" />
      <BaseEdge path={path} className={cls} markerEnd={markerEnd} interactionWidth={18} />
      {showBadge && (
        <EdgeLabelRenderer>
          <div
            className={`zbadge zbadge--${ctx} ${tone ? `zbadge--${tone}` : ""} ${selected ? "is-selected" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
          >
            {ctx === "artifact" && (
              <>
                <EyeOff size={11} /> evidence only
              </>
            )}
            {ctx === "verdict" && (
              <>
                {backwards ? <RotateCcw size={11} /> : <MessageSquareQuote size={11} />}
                {data?.port && data.port !== "out" ? data.port : "verdict"}
                {typeof data?.count === "number" && data.count > 0 ? <b>×{data.count}</b> : null}
              </>
            )}
            {ctx === "full" && <>{backwards ? <RotateCcw size={11} /> : null}full context</>}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const edgeTypes = { context: ContextEdge };
