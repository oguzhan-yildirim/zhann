import { memo } from "react";
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import { Anchor, BookMarked, Eye, EyeOff, Globe, Hourglass, PenLine, Plug, Sparkles, Terminal, BookOpen, Layers, Snowflake } from "lucide-react";
import type { FlowNode, NodeOf } from "../../shared/schema.js";
import { TYPE_META, fmtScore } from "../meta.js";

export interface NodeRunOverlay {
  active: boolean;
  waiting: boolean;
  versions: number;
  lastScore?: number;
  bestScore?: number;
  thumbs: string[];
  passed?: boolean;
}

export interface ZNodeData extends Record<string, unknown> {
  node: FlowNode;
  zone?: { label: string; color: string };
  issues?: { errors: number; warnings: number };
  run?: NodeRunOverlay;
  threshold?: number;
  skillWarn?: number;
}

export type ZNode = Node<ZNodeData>;

function Shell({ data, selected, children, wide }: { data: ZNodeData; selected: boolean; children: React.ReactNode; wide?: boolean }) {
  const { node, zone, issues, run } = data;
  const meta = TYPE_META[node.type];
  const Icon = meta.icon;
  const cls = [
    "zn",
    `zn--${node.type}`,
    selected ? "is-selected" : "",
    run?.active ? "is-active" : "",
    run?.waiting ? "is-waiting" : "",
    issues?.errors ? "has-error" : issues?.warnings ? "has-warning" : "",
    wide ? "zn--wide" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={cls} style={{ ["--accent" as string]: meta.color }}>
      {node.type !== "brief" && <Handle type="target" position={Position.Left} id="in" className="zh zh--in" />}
      <div className="zn__head">
        <span className="zn__icon">
          <Icon size={15} strokeWidth={2.2} />
        </span>
        <div className="zn__titles">
          <span className="zn__kind">{meta.kind}</span>
          <span className="zn__title">{node.label || node.id}</span>
        </div>
        {issues && (issues.errors > 0 || issues.warnings > 0) && (
          <span className={`zn__issue ${issues.errors ? "is-error" : "is-warning"}`} title={`${issues.errors} error(s), ${issues.warnings} warning(s)`}>
            {issues.errors || issues.warnings}
          </span>
        )}
      </div>
      {zone && (
        <div className="zn__zone" style={{ ["--zone" as string]: zone.color }}>
          <span className="zn__zone-dot" />
          {zone.label}
        </div>
      )}
      <div className="zn__body">{children}</div>
      {run?.active && <div className="zn__pulse" aria-hidden />}
    </div>
  );
}

function OutPort({ id, label, tone }: { id: string; label?: string; tone?: string }) {
  if (!label) return <Handle type="source" position={Position.Right} id={id} className="zh zh--out" />;
  return (
    <div className={`zport ${tone ? `zport--${tone}` : ""}`}>
      {label && <span className="zport__label">{label}</span>}
      <Handle type="source" position={Position.Right} id={id} className={`zh zh--out ${tone ? `zh--${tone}` : ""}`} />
    </div>
  );
}

// ---------------------------------------------------------------- brief

export const BriefNode = memo(function BriefNode({ data, selected }: NodeProps<ZNode>) {
  const n = data.node as NodeOf<"brief">;
  return (
    <Shell data={data} selected={selected}>
      <p className="zn__goal">{n.data.goal || <em>No goal written yet.</em>}</p>
      {n.data.references.length > 0 && (
        <div className="zn__chips">
          <span className="chip">
            <BookOpen size={11} /> {n.data.references.length} reference{n.data.references.length > 1 ? "s" : ""}
          </span>
        </div>
      )}
      <OutPort id="out" />
    </Shell>
  );
});

// ---------------------------------------------------------------- agent

const CAP_ICON = { read: Eye, write: PenLine, shell: Terminal, web: Globe } as const;

export const AgentNode = memo(function AgentNode({ data, selected }: NodeProps<ZNode>) {
  const n = data.node as NodeOf<"agent">;
  return (
    <Shell data={data} selected={selected}>
      <div className="zn__role">{n.data.role}</div>
      <div className="zn__chips">
        {n.data.capabilities.map((c) => {
          const I = CAP_ICON[c];
          return (
            <span key={c} className="chip chip--cap" title={c}>
              <I size={11} />
              {c}
            </span>
          );
        })}
        {n.data.mcpServers.map((s) => (
          <span key={s} className="chip chip--mcp" title={`MCP: ${s}`}>
            <Plug size={11} />
            {s}
          </span>
        ))}
        {n.data.skills.length > 0 && (
          <span
            className={`chip ${data.skillWarn ? "chip--warn" : "chip--skill"}`}
            title={`Skills: ${n.data.skills.join(", ")}${data.skillWarn ? ` (${data.skillWarn} finding/missing)` : ""}`}
          >
            <BookMarked size={11} />
            {n.data.skills.length} skill{n.data.skills.length > 1 ? "s" : ""}
          </span>
        )}
        {n.data.model !== "inherit" && (
          <span className="chip chip--model">
            <Sparkles size={11} />
            {n.data.model}
          </span>
        )}
      </div>
      {data.run && data.run.versions > 0 && (
        <div className="zn__runline">
          <span className="zn__vcount">v{data.run.versions}</span>
          <span className="zn__muted">versions so far</span>
        </div>
      )}
      <OutPort id="out" />
    </Shell>
  );
});

// ---------------------------------------------------------------- artifact

export const ArtifactNode = memo(function ArtifactNode({ data, selected }: NodeProps<ZNode>) {
  const n = data.node as NodeOf<"artifact">;
  return (
    <Shell data={data} selected={selected}>
      <div className="zn__paths">
        {n.data.paths.slice(0, 3).map((p) => (
          <code key={p}>{p}</code>
        ))}
        {n.data.paths.length > 3 && <span className="zn__muted">+{n.data.paths.length - 3} more</span>}
      </div>
      <div className="zn__chips">
        <span className="chip">≥ {n.data.minFiles} file{n.data.minFiles > 1 ? "s" : ""}</span>
        <span className="chip">{n.data.kind}</span>
        {n.data.snapshot && (
          <span className="chip" title="Every version is copied into the run folder">
            <Snowflake size={11} /> snapshot
          </span>
        )}
      </div>
      {data.run && data.run.thumbs.length > 0 && (
        <div className="zn__thumbs">
          {data.run.thumbs.slice(0, 4).map((t, i) => (
            <img key={i} src={t} alt="" />
          ))}
        </div>
      )}
      <OutPort id="out" />
    </Shell>
  );
});

// ---------------------------------------------------------------- judge

export const JudgeNode = memo(function JudgeNode({ data, selected }: NodeProps<ZNode>) {
  const n = data.node as NodeOf<"judge">;
  const total = n.data.rubric.reduce((a, c) => a + c.weight, 0) || 1;
  return (
    <Shell data={data} selected={selected} wide>
      <div className="zn__blind">
        <EyeOff size={12} />
        <span>sees evidence only</span>
        <span className="zn__panel">
          ×{n.data.panel} · {n.data.aggregate}
          {n.data.mode === "series" ? " · series" : ""}
        </span>
      </div>
      <div className="rubricbar" title={n.data.rubric.map((c) => `${c.label} (${c.weight})`).join("\n")}>
        {n.data.rubric.map((c, i) => (
          <span key={c.id} style={{ flexGrow: c.weight / total, ["--i" as string]: i }} />
        ))}
      </div>
      <ul className="zn__rubric">
        {n.data.rubric.slice(0, 4).map((c) => (
          <li key={c.id}>
            <span>{c.label}</span>
            {typeof c.minScore === "number" && (
              <em className="zn__floor" title={`Hard gate: must score at least ${c.minScore}/10`}>
                ≥{c.minScore}
              </em>
            )}
            <b>{Math.round((c.weight / total) * 100)}%</b>
          </li>
        ))}
        {n.data.rubric.length > 4 && <li className="zn__muted">+{n.data.rubric.length - 4} more</li>}
      </ul>
      <div className="zn__chips">
        {n.data.anchor ? (
          <span className="chip chip--anchor" title={`Calibration anchor: ${n.data.anchor.label} = ${n.data.anchor.score}`}>
            <Anchor size={11} />
            <span className="chip__trunc">{n.data.anchor.label}</span>
            <span>= {n.data.anchor.score}</span>
          </span>
        ) : (
          <span className="chip chip--warn">
            <Anchor size={11} /> no anchor
          </span>
        )}
        {n.data.canon.length > 0 && (
          <span className="chip" title={n.data.canon.join("\n")}>
            <Layers size={11} /> {n.data.canon.length} canon
          </span>
        )}
      </div>
      <OutPort id="out" />
    </Shell>
  );
});

// ---------------------------------------------------------------- gate

export function GateGauge({ threshold, score, best, size = 116 }: { threshold: number; score?: number; best?: number; size?: number }) {
  const r = size / 2 - 9;
  const cx = size / 2;
  const cy = size / 2 + 6;
  const start = 210;
  const sweep = 240;
  const pt = (v: number) => {
    const a = ((start - (v / 10) * sweep) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  };
  const arc = (from: number, to: number) => {
    const [x1, y1] = pt(from);
    const [x2, y2] = pt(to);
    const large = ((to - from) / 10) * sweep > 180 ? 1 : 0;
    return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
  };
  const [tx1, ty1] = pt(threshold);
  const inner = r - 9;
  const ta = ((start - (threshold / 10) * sweep) * Math.PI) / 180;
  const tx2 = cx + inner * Math.cos(ta);
  const ty2 = cy - inner * Math.sin(ta);
  const shown = typeof score === "number" ? score : undefined;
  const passed = typeof shown === "number" && shown >= threshold;
  return (
    <svg className="gauge" width={size} height={size * 0.82} viewBox={`0 0 ${size} ${size * 0.82}`}>
      <path d={arc(0, 10)} className="gauge__track" />
      <path d={arc(threshold, 10)} className="gauge__zone" />
      {typeof best === "number" && best > 0 && <path d={arc(0, Math.min(10, best))} className="gauge__best" />}
      {typeof shown === "number" && shown > 0 && <path d={arc(0, Math.min(10, shown))} className={`gauge__value ${passed ? "is-pass" : ""}`} />}
      <line x1={tx1} y1={ty1} x2={tx2} y2={ty2} className="gauge__tick" />
      <text x={cx} y={cy - 4} className="gauge__num">
        {typeof shown === "number" ? shown.toFixed(1) : threshold.toFixed(1)}
      </text>
      <text x={cx} y={cy + 12} className="gauge__cap">
        {typeof shown === "number" ? `needs ${threshold.toFixed(1)}` : "pass at"}
      </text>
    </svg>
  );
}

export const GateNode = memo(function GateNode({ data, selected }: NodeProps<ZNode>) {
  const n = data.node as NodeOf<"gate">;
  return (
    <Shell data={data} selected={selected}>
      <div className="zn__gate">
        <GateGauge threshold={n.data.threshold} score={data.run?.lastScore} best={data.run?.bestScore} />
        <div className="zn__gate-meta">
          <span>
            <Hourglass size={11} /> max {n.data.maxIterations}
          </span>
          <span title="Plateau: window / minimum gain">
            plateau {n.data.plateauWindow}/{n.data.plateauEpsilon}
          </span>
          {n.data.keepBest && <span>keeps best</span>}
        </div>
      </div>
      <div className="zn__ports">
        <OutPort id="pass" label="pass" tone="pass" />
        <OutPort id="retry" label="retry" tone="retry" />
        <OutPort id="escalate" label="escalate" tone="escalate" />
      </div>
    </Shell>
  );
});

// ---------------------------------------------------------------- human

export const HumanNode = memo(function HumanNode({ data, selected }: NodeProps<ZNode>) {
  const n = data.node as NodeOf<"human">;
  return (
    <Shell data={data} selected={selected}>
      <p className="zn__goal">{n.data.prompt}</p>
      {data.run?.waiting && <div className="zn__waiting">Waiting for you</div>}
      <div className="zn__ports">
        <OutPort id="approve" label="approve" tone="pass" />
        <OutPort id="revise" label="revise" tone="retry" />
      </div>
    </Shell>
  );
});

export const nodeTypes = {
  brief: BriefNode,
  agent: AgentNode,
  artifact: ArtifactNode,
  judge: JudgeNode,
  gate: GateNode,
  human: HumanNode,
};

export { fmtScore };
