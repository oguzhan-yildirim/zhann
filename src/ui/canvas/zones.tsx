import { memo } from "react";
import { ViewportPortal } from "@xyflow/react";
import { GitBranch, Globe, PenLine, Plug, Terminal, Lock } from "lucide-react";
import type { Zone } from "../../shared/schema.js";
import type { DiscoveredMcpServer } from "../../shared/suite.js";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Pt = [number, number];

function cross(o: Pt, a: Pt, b: Pt) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

export function convexHull(points: Pt[]): Pt[] {
  const pts = [...points].sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  if (pts.length <= 2) return pts;
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/** Rounded hull around rects: hull of circles of radius `pad` centred on every rect corner. */
export function bubbleHull(rects: Rect[], pad: number): Pt[] {
  const pts: Pt[] = [];
  const steps = 12;
  for (const r of rects) {
    const corners: Pt[] = [
      [r.x, r.y],
      [r.x + r.w, r.y],
      [r.x + r.w, r.y + r.h],
      [r.x, r.y + r.h],
    ];
    for (const [cx, cy] of corners) {
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * pad, cy + Math.sin(a) * pad]);
      }
    }
  }
  return convexHull(pts);
}

export function smoothPath(hull: Pt[]): string {
  if (hull.length < 3) return "";
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const n = hull.length;
  let d = `M ${mid(hull[n - 1], hull[0]).join(" ")}`;
  for (let i = 0; i < n; i++) {
    const p = hull[i];
    const m = mid(p, hull[(i + 1) % n]);
    d += ` Q ${p[0]} ${p[1]} ${m[0]} ${m[1]}`;
  }
  return `${d} Z`;
}

export function pointInPolygon(pt: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const ZONE_PAD = 46;

export interface ZoneShape {
  zone: Zone;
  hull: Pt[];
  path: string;
  minX: number;
  minY: number;
  members: number;
}

export function zoneShapes(zones: Zone[], rectsByZone: Map<string, Rect[]>): ZoneShape[] {
  const out: ZoneShape[] = [];
  for (const z of zones) {
    const rects = rectsByZone.get(z.id) ?? [];
    if (!rects.length) continue;
    const hull = bubbleHull(rects, ZONE_PAD);
    const minX = Math.min(...hull.map((p) => p[0]));
    const minY = Math.min(...hull.map((p) => p[1]));
    out.push({ zone: z, hull, path: smoothPath(hull), minX, minY, members: rects.length });
  }
  return out;
}

function PermChips({ zone, serverMap }: { zone: Zone; serverMap?: Map<string, DiscoveredMcpServer> }) {
  const p = zone.permissions;
  const items: { icon: React.ReactNode; text: string; title: string; danger?: boolean; tone?: "ok" | "warn" }[] = [];
  if (p.write.length) items.push({ icon: <PenLine size={10} />, text: p.write.length === 1 ? p.write[0] : `${p.write.length} paths`, title: `Write: ${p.write.join(", ")}` });
  if (p.shell !== "none") items.push({ icon: <Terminal size={10} />, text: p.shell === "any" ? "any" : p.shellAllow.slice(0, 2).join(", ") || "–", title: `Shell: ${p.shell}`, danger: p.shell === "any" });
  if (p.network !== "none") items.push({ icon: <Globe size={10} />, text: p.network === "any" ? "any" : `${p.networkAllow.length}`, title: `Network: ${p.network}`, danger: p.network === "any" });
  if (p.git !== "none") items.push({ icon: <GitBranch size={10} />, text: p.git, title: `Git: ${p.git}`, danger: p.git === "push" });
  if (p.mcpServers.length) {
    if (serverMap) {
      let missing = 0;
      let alerts = 0;
      let tokens = 0;
      const details: string[] = [];
      for (const name of p.mcpServers) {
        if (name === "*") {
          details.push("*: all MCP servers");
          continue;
        }
        const info = serverMap.get(name.toLowerCase());
        if (!info) {
          missing++;
          details.push(`${name}: not configured locally`);
        } else {
          tokens += info.xray?.estimatedTokens ?? 0;
          alerts += info.warnings.length + (info.xray?.alerts ?? 0);
          details.push(`${name}: ${info.hosts.join(", ")}${info.xray ? ` · ${info.xray.estimatedTokens} tok` : ""}`);
        }
      }
      const suffix = tokens > 0 ? ` · ${tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : tokens}t` : "";
      items.push({
        icon: <Plug size={10} />,
        text: `${p.mcpServers.join(", ")}${suffix}`,
        title: `MCP X-Ray:\n${details.join("\n")}`,
        tone: missing > 0 || alerts > 0 ? "warn" : "ok",
      });
    } else {
      items.push({ icon: <Plug size={10} />, text: p.mcpServers.join(", "), title: `MCP: ${p.mcpServers.join(", ")}` });
    }
  }
  if (!items.length) items.push({ icon: <Lock size={10} />, text: "read-only", title: "No write, shell, network or git" });
  return (
    <>
      {items.map((it, i) => (
        <span key={i} className={`zperm ${it.danger ? "is-danger" : ""} ${it.tone ? `is-${it.tone}` : ""}`} title={it.title}>
          {it.icon}
          {it.text}
        </span>
      ))}
    </>
  );
}

export const ZoneLayer = memo(function ZoneLayer({
  shapes,
  selectedZoneId,
  hoverZoneId,
  serverMap,
  onSelect,
}: {
  shapes: ZoneShape[];
  selectedZoneId: string | null;
  hoverZoneId: string | null;
  serverMap?: Map<string, DiscoveredMcpServer>;
  onSelect: (id: string) => void;
}) {
  return (
    <ViewportPortal>
      <div className="zlayer">
        <svg className="zlayer__svg" width="1" height="1">
          {shapes.map((s) => (
            <path
              key={s.zone.id}
              d={s.path}
              className={`zbubble ${selectedZoneId === s.zone.id ? "is-selected" : ""} ${hoverZoneId === s.zone.id ? "is-hover" : ""}`}
              style={{ ["--zone" as string]: s.zone.color }}
            />
          ))}
        </svg>
        {shapes.map((s) => (
          <button
            key={s.zone.id}
            type="button"
            className={`zlabel ${selectedZoneId === s.zone.id ? "is-selected" : ""}`}
            style={{ left: s.minX + ZONE_PAD * 0.55, top: s.minY + 10, ["--zone" as string]: s.zone.color }}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(s.zone.id);
            }}
          >
            <span className="zlabel__dot" />
            <span className="zlabel__name">{s.zone.label}</span>
            <PermChips zone={s.zone} serverMap={serverMap} />
          </button>
        ))}
      </div>
    </ViewportPortal>
  );
});
