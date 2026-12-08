import { useMemo, useState } from "react";
import type { Version } from "../../shared/run.js";

interface Props {
  versions: Version[];
  threshold?: number;
  anchor?: number;
  selected?: number | null;
  onSelect?: (n: number) => void;
  height?: number;
}

/**
 * Score history: one point per judged version, the gate threshold, the anchor,
 * the running best, panel spread whiskers, regressions and plateaus.
 */
export function ScoreChart({ versions, threshold, anchor, selected, onSelect, height = 190 }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = useMemo(() => versions.filter((v) => typeof v.score === "number"), [versions]);
  const W = 640;
  const H = height;
  const pad = { l: 34, r: 14, t: 14, b: 24 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const lo = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.score! - (p.spread ?? 0) / 2), threshold ?? 10, anchor ?? 10, 10) - 1));
  const hi = 10;
  const x = (i: number) => pad.l + (pts.length <= 1 ? iw / 2 : (i / (pts.length - 1)) * iw);
  const y = (s: number) => pad.t + (1 - (s - lo) / (hi - lo)) * ih;

  if (!pts.length) {
    return (
      <div className="chart chart--empty" style={{ height }}>
        <span>No judged versions yet. Scores appear here as the blind panel reports.</span>
      </div>
    );
  }

  let best = -Infinity;
  const bestLine = pts.map((p, i) => {
    best = Math.max(best, p.score!);
    return `${i ? "L" : "M"} ${x(i)} ${y(best)}`;
  });
  const line = pts.map((p, i) => `${i ? "L" : "M"} ${x(i)} ${y(p.score!)}`).join(" ");
  const area = `${line} L ${x(pts.length - 1)} ${y(lo)} L ${x(0)} ${y(lo)} Z`;

  // Contiguous plateau-flagged ranges.
  const plateaus: [number, number][] = [];
  pts.forEach((p, i) => {
    if (!p.flags.includes("plateau")) return;
    const last = plateaus[plateaus.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else plateaus.push([i, i]);
  });

  const ticks: number[] = [];
  for (let t = Math.ceil(lo); t <= hi; t++) ticks.push(t);
  const step = Math.max(1, Math.ceil(pts.length / 12));
  const h = hover !== null ? pts[hover] : null;

  return (
    <div className="chart" style={{ height }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="zg-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--c-judge)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--c-judge)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="chart__grid" />
            <text x={pad.l - 8} y={y(t) + 3} className="chart__ytick">
              {t}
            </text>
          </g>
        ))}
        {plateaus.map(([a, b], i) => (
          <rect key={i} x={x(a) - 8} width={Math.max(16, x(b) - x(a) + 16)} y={pad.t} height={ih} className="chart__plateau" />
        ))}
        {typeof threshold === "number" && (
          <g>
            <rect x={pad.l} width={iw} y={pad.t} height={Math.max(0, y(threshold) - pad.t)} className="chart__passzone" />
            <line x1={pad.l} x2={W - pad.r} y1={y(threshold)} y2={y(threshold)} className="chart__threshold" />
            <text x={W - pad.r - 4} y={y(threshold) - 5} className="chart__label chart__label--gate">
              gate {threshold.toFixed(1)}
            </text>
          </g>
        )}
        {typeof anchor === "number" && (
          <g>
            <line x1={pad.l} x2={W - pad.r} y1={y(anchor)} y2={y(anchor)} className="chart__anchor" />
            <text x={pad.l + 4} y={y(anchor) - 5} className="chart__label chart__label--anchor">
              anchor {anchor.toFixed(1)}
            </text>
          </g>
        )}
        <path d={area} fill="url(#zg-area)" />
        <path d={bestLine.join(" ")} className="chart__best" />
        <path d={line} className="chart__line" />
        {pts.map((p, i) => {
          const spread = p.spread ?? 0;
          const regression = p.flags.includes("regression");
          const isBest = p.flags.includes("best");
          const passed = p.flags.includes("passed") || p.flags.includes("human-approved");
          return (
            <g key={p.n} className="chart__pt" onMouseEnter={() => setHover(i)} onClick={() => onSelect?.(p.n)}>
              {spread > 0 && <line x1={x(i)} x2={x(i)} y1={y(Math.min(10, p.score! + spread / 2))} y2={y(Math.max(lo, p.score! - spread / 2))} className={`chart__spread ${p.flags.includes("disagreement") ? "is-wide" : ""}`} />}
              <circle cx={x(i)} cy={y(p.score!)} r={selected === p.n ? 6 : isBest ? 5.5 : 3.6} className={`chart__dot ${regression ? "is-regression" : ""} ${isBest ? "is-best" : ""} ${passed ? "is-pass" : ""} ${selected === p.n ? "is-selected" : ""}`} />
              <rect x={x(i) - 10} y={pad.t} width={20} height={ih} fill="transparent" />
              {i % step === 0 || i === pts.length - 1 ? (
                <text x={x(i)} y={H - 6} className="chart__xtick">
                  v{p.n}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {h && (
        <div className="chart__tip" style={{ left: `${(x(hover!) / W) * 100}%` }}>
          <b>v{h.n}</b> {h.score!.toFixed(2)}
          {typeof h.spread === "number" && h.verdicts.length > 1 && <span> · spread {h.spread.toFixed(1)}</span>}
          {h.flags.filter((f) => f !== "best").map((f) => (
            <em key={f} className={`flag flag--${f}`}>
              {f}
            </em>
          ))}
          {h.flags.includes("best") && <em className="flag flag--best">best</em>}
        </div>
      )}
    </div>
  );
}
