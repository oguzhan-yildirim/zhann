import { CAPABILITIES, DISCOVERABLE_TARGETS, TARGETS, compileFlow, type Target } from "../core/compile.js";
import { round2 } from "../core/scoring.js";
import { blankFlow, getTemplate, listTemplates } from "../core/templates.js";
import { validateFlow } from "../core/validate.js";
import type { Flow } from "../shared/schema.js";
import type { RunState, RunSummary, Verdict, Version, VersionFlag } from "../shared/run.js";
import type { ArtifactPreview, Bridge, CompileTargetResult, RemoteSkillHit, ReplayResult, RunPayload, StudioState, SuiteStatus } from "./bridge.js";

const STORAGE_KEY = "zhann-playground-v1";
const VERSION = "1.5.0";

interface MilestoneSpec {
  n: number;
  minsAgo: number;
  summary: string;
  criteria: [number, number, number, number, number]; // silhouette, materials, lighting, detail, cleanliness
  spread: number;
  flags: VersionFlag[];
  fixes: string[];
  stage: number; // 0..1 visual evolution for SVG preview
}

const RUBRIC_IDS = ["silhouette", "materials", "lighting", "detail", "cleanliness"] as const;
const RUBRIC_WEIGHTS = [3, 2, 1.5, 2, 1.5] as const;

const TOKAMAK_MILESTONES: MilestoneSpec[] = [
  {
    n: 1,
    minsAgo: 215,
    summary: "Initial Blender blockout from reference: central cylinder, floor disc, and radial struts.",
    criteria: [2.6, 3.0, 3.5, 2.8, 4.1],
    spread: 0.7,
    flags: [],
    fixes: [
      "Replace the six thin struts with a continuous toroidal magnet shell matching the concept silhouette",
      "Build three concentric walkable arena rings around the central plasma core",
      "Replace flat grey shader with brushed titanium and anodized dark steel",
    ],
    stage: 0.04,
  },
  {
    n: 5,
    minsAgo: 196,
    summary: "Added toroidal outer ribs and rough concentric walkways; basic Eevee lighting.",
    criteria: [4.2, 4.1, 4.6, 4.0, 5.2],
    spread: 0.8,
    flags: [],
    fixes: [
      "Outer D-coil ribs are too thin and evenly spaced — add heavy paired structural ribs from the schematic",
      "Central column lacks the glowing vertical magnetic containment core",
      "Top deck floor planks clip through inner safety rail",
    ],
    stage: 0.16,
  },
  {
    n: 11,
    minsAgo: 174,
    summary: "Rebuilt paired D-coils, added cyan plasma core shader and recessed floor grating.",
    criteria: [5.4, 5.0, 5.6, 4.9, 5.8],
    spread: 0.9,
    flags: [],
    fixes: [
      "Camera close-up shows stretched UVs along the inner torus bevel",
      "Add observation gantry bridges linking ring 2 and ring 3",
      "Warm amber accent lights along lower catwalks are missing from the concept palette",
    ],
    stage: 0.28,
  },
  {
    n: 18,
    minsAgo: 152,
    summary: "Unwrapped torus bevels, added 4 radial gantry bridges and warm amber strip lights.",
    criteria: [6.3, 6.0, 6.5, 5.8, 6.6],
    spread: 0.7,
    flags: [],
    fixes: [
      "Gantry bridges read like generic sci-fi templates — add beveled hazard curbs and cable conduits",
      "Plasma core emission blows out adjacent pillars to pure white",
      "Inner ring diameter is 15% too tight compared to the overhead schematic",
    ],
    stage: 0.4,
  },
  {
    n: 25,
    minsAgo: 129,
    summary: "Widened inner ring to schematic ratio, clamped plasma bloom, sculpted cable trays.",
    criteria: [7.0, 6.7, 7.1, 6.6, 7.2],
    spread: 0.6,
    flags: [],
    fixes: [
      "Add radial cryogenic coolant manifolds wrapping the upper ring crown",
      "Darken floor roughness breakup so reflections don't look like wet plastic",
      "Fix slight z-fighting where gantry plates meet ring 2",
    ],
    stage: 0.52,
  },
  {
    n: 31,
    minsAgo: 108,
    summary: "Modeled cryogenic manifolds, tuned PBR metalness/roughness maps, resolved gantry z-fighting.",
    criteria: [7.4, 7.2, 7.5, 7.1, 7.6],
    spread: 0.5,
    flags: [],
    fixes: [
      "Hero silhouette needs the asymmetric upper crane arm visible in the concept hero shot",
      "Add subtle edge wear and cavity grime along heavy bolted flanges",
    ],
    stage: 0.62,
  },
  {
    n: 38,
    minsAgo: 88,
    summary: "Experimental bevel modifier pass + volumetric fog overhaul to boost atmosphere.",
    criteria: [7.1, 6.3, 5.8, 7.2, 6.5],
    spread: 1.1,
    flags: ["regression"],
    fixes: [
      "REGRESSION vs v31: dense fog washes out dark steel contrast and hides the three-ring silhouette",
      "Auto-bevel created pinched shading artifacts on upper manifold caps — restore v31 topology first",
    ],
    stage: 0.56,
  },
  {
    n: 44,
    minsAgo: 71,
    summary: "Restored v31 clean mesh, removed over-dense fog, added asymmetric crane gantry & bolted flanges.",
    criteria: [7.8, 7.5, 7.7, 7.6, 7.8],
    spread: 0.5,
    flags: [],
    fixes: [
      "Crane counterweight geometry still looks blocky in the side camera",
      "Add micro-decal numbering (SECTOR 01–04) on ring bulkheads",
    ],
    stage: 0.72,
  },
  {
    n: 47,
    minsAgo: 58,
    summary: "Refined crane counterweight truss and tweaked rim light angle.",
    criteria: [7.8, 7.6, 7.7, 7.6, 7.8],
    spread: 0.4,
    flags: ["plateau"],
    fixes: [
      "Minimal visual delta from v44 — bulkheads still lack crisp mechanical detail and stencil markings",
      "Glass observation bay needs subtle fresnel reflection instead of flat alpha",
    ],
    stage: 0.74,
  },
  {
    n: 50,
    minsAgo: 46,
    summary: "Adjusted specular highlights and added subtle stencil strips on outer ring.",
    criteria: [7.9, 7.6, 7.8, 7.7, 7.9],
    spread: 0.4,
    flags: ["plateau"],
    fixes: [
      "Plateau detected (delta < 0.2 across window): jump up a detail tier on the central magnetic throat",
      "Hero rim lighting should separate upper crown silhouette cleanly from the dark dome",
    ],
    stage: 0.77,
  },
  {
    n: 54,
    minsAgo: 35,
    summary: "Rebuilt magnetic throat cooling fins, added fresnel glass observation deck & crisp stencils.",
    criteria: [8.1, 8.0, 8.0, 8.0, 8.1],
    spread: 0.4,
    flags: [],
    fixes: [
      "Increase luminance hierarchy: plasma cyan core > amber walkways > cool steel rim",
      "Polish seam normals along the lower ring expansion joints",
    ],
    stage: 0.83,
  },
  {
    n: 59,
    minsAgo: 24,
    summary: "Rebalanced three-tier light hierarchy and baked clean weighted normals across expansion joints.",
    criteria: [8.3, 8.2, 8.3, 8.1, 8.4],
    spread: 0.4,
    flags: [],
    fixes: [
      "Close-up camera shows slight repeating tile seam on inner grate floor",
      "Add subtle heat-shield plating around the plasma injection ports",
    ],
    stage: 0.89,
  },
  {
    n: 63,
    minsAgo: 15,
    summary: "Eliminated floor grate repetition with dual-scale mask; modeled hexagonal heat-shield tiles.",
    criteria: [8.5, 8.4, 8.4, 8.3, 8.5],
    spread: 0.3,
    flags: [],
    fixes: [
      "Almost at 8.5 threshold — tighten contrast on lower ring hazard chevrons and hero rim kick",
    ],
    stage: 0.94,
  },
  {
    n: 66,
    minsAgo: 8,
    summary: "Sharpened hazard chevrons and boosted hero top-left rim key.",
    criteria: [8.5, 8.4, 8.5, 8.4, 8.5],
    spread: 0.3,
    flags: [],
    fixes: [
      "One last pass: crisp metallic specular catchlight on the central crown rivets to clear 8.5 cleanly",
    ],
    stage: 0.97,
  },
  {
    n: 67,
    minsAgo: 3,
    summary: "Final pass: chamfered crown rivets with crisp rim catchlight, verified zero clipping across all 4 cameras.",
    criteria: [8.8, 8.6, 8.7, 8.7, 8.8],
    spread: 0.3,
    flags: ["best", "passed"],
    fixes: [],
    stage: 1.0,
  },
];

function fakeSha(seed: string): string {
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const a = ((h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")).repeat(4);
  return a.slice(0, 64);
}

function weightedTotal(scores: Record<string, number>): number {
  let sum = 0;
  let weight = 0;
  RUBRIC_IDS.forEach((id, idx) => {
    sum += scores[id] * RUBRIC_WEIGHTS[idx];
    weight += RUBRIC_WEIGHTS[idx];
  });
  return round2(sum / weight);
}

function buildVersion(spec: MilestoneSpec, nowMs: number, isBestOverride?: boolean): Version {
  const at = new Date(nowMs - spec.minsAgo * 60_000).toISOString();
  const criteria: Record<string, number> = {};
  RUBRIC_IDS.forEach((id, i) => {
    criteria[id] = spec.criteria[i];
  });
  const offsets = [-spec.spread / 2, 0, spec.spread / 2];
  const verdicts: Verdict[] = offsets.map((off, idx) => {
    const scores: Record<string, number> = {};
    RUBRIC_IDS.forEach((id, ci) => {
      const jitter = ((ci + idx) % 2 === 0 ? 1 : -1) * 0.05;
      scores[id] = round2(Math.max(1, Math.min(10, criteria[id] + off + jitter)));
    });
    return {
      judge: idx + 1,
      scores,
      total: weightedTotal(scores),
      fixes: idx === 0 ? spec.fixes : spec.fixes.slice(0, Math.max(0, spec.fixes.length - 1)),
      at,
    };
  });
  const score = round2(verdicts[1].total);
  const paths = [
    "renders/current/hero.png",
    "renders/current/top.png",
    "renders/current/side.png",
    "renders/current/closeup.png",
  ];
  const files = paths.map((p, idx) => ({
    path: p,
    sha256: fakeSha(`tokamak-v${spec.n}-${p}-${idx}`),
    bytes: 184_000 + spec.n * 1_420 + idx * 9_100,
    snapshot: `.zhann/runs/run-tokamak-67/v${spec.n}/${p.split("/").pop()}`,
  }));
  const flags: VersionFlag[] = isBestOverride
    ? [...spec.flags.filter((f) => f !== "passed"), "best"]
    : [...spec.flags];
  return {
    n: spec.n,
    nodeId: "renders",
    hash: fakeSha(`tokamak-bundle-v${spec.n}`),
    files,
    summary: spec.summary,
    createdAt: at,
    score,
    verdicts,
    criteria,
    spread: spec.spread,
    flags,
  };
}

/** Synthesize crisp architectural SVG previews showing the Tokamak Arena evolving from v1 to v67. */
function tokamakArtifactSvg(versionN: number, viewIndex: number): string {
  const spec = TOKAMAK_MILESTONES.find((m) => m.n === versionN) ?? TOKAMAK_MILESTONES[TOKAMAK_MILESTONES.length - 1];
  const s = spec.stage;
  const views = ["HERO CAM", "TOP SCHEMATIC", "SIDE ELEV", "CORE CLOSE-UP"];
  const viewLabel = views[viewIndex % views.length];
  const score = weightedTotal(
    Object.fromEntries(RUBRIC_IDS.map((id, i) => [id, spec.criteria[i]]))
  );
  const isReg = spec.flags.includes("regression");
  const isPass = score >= 8.5;
  const glow = isReg ? "#ff6b8b" : isPass ? "#3dd6c4" : "#7c8cff";
  const amber = `rgba(255, 181, 71, ${(0.12 + s * 0.72).toFixed(2)})`;
  const rings = s < 0.12 ? 1 : s < 0.35 ? 2 : 3;
  const ribs = Math.round(6 + s * 14);
  const fogOpacity = isReg ? 0.45 : 0;

  let scene = "";
  if (viewIndex === 1) {
    // Top schematic view
    const rads = [118, 84, 52].slice(0, rings);
    scene += rads
      .map(
        (r, i) =>
          `<circle cx="240" cy="145" r="${r}" fill="none" stroke="${i === 0 ? "#8a96b8" : glow}" stroke-opacity="${(0.35 + s * 0.55).toFixed(2)}" stroke-width="${(2.5 + s * 5 - i).toFixed(1)}" ${i === 1 ? 'stroke-dasharray="10 6"' : ""}/>`
      )
      .join("");
    for (let i = 0; i < ribs; i++) {
      const ang = (i / ribs) * Math.PI * 2;
      const x1 = 240 + Math.cos(ang) * 32;
      const y1 = 145 + Math.sin(ang) * 32;
      const x2 = 240 + Math.cos(ang) * (95 + s * 28);
      const y2 = 145 + Math.sin(ang) * (95 + s * 28);
      scene += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${i % 4 === 0 && s > 0.3 ? amber : "#6f7d9e"}" stroke-width="${(1.2 + s * 2.4).toFixed(1)}"/>`;
    }
    scene += `<circle cx="240" cy="145" r="${(14 + s * 14).toFixed(1)}" fill="${glow}" fill-opacity="${(0.2 + s * 0.75).toFixed(2)}"/>`;
  } else if (viewIndex === 2) {
    // Side elevation
    scene += `<rect x="44" y="206" width="392" height="12" rx="3" fill="#232a3d"/>`;
    const bodyH = 40 + s * 86;
    scene += `<rect x="108" y="${(206 - bodyH).toFixed(1)}" width="264" height="${bodyH.toFixed(1)}" rx="${(6 + s * 28).toFixed(1)}" fill="#161b29" stroke="${glow}" stroke-opacity="${(0.3 + s * 0.65).toFixed(2)}" stroke-width="2.2"/>`;
    for (let i = 0; i < Math.min(9, ribs); i++) {
      const rx = 122 + i * 28;
      scene += `<rect x="${rx}" y="${(204 - bodyH * 0.92).toFixed(1)}" width="${(4 + s * 6).toFixed(1)}" height="${(bodyH * 0.92).toFixed(1)}" rx="2" fill="#2f3954"/>`;
    }
    if (s > 0.65) {
      // Asymmetric upper crane gantry
      scene += `<path d="M 332 104 L 386 64 L 280 64" fill="none" stroke="${amber}" stroke-width="3.5" stroke-linecap="round"/>`;
    }
    scene += `<rect x="224" y="${(202 - bodyH * 1.05).toFixed(1)}" width="32" height="${(bodyH * 1.02).toFixed(1)}" rx="10" fill="${glow}" fill-opacity="${(0.22 + s * 0.65).toFixed(2)}"/>`;
  } else if (viewIndex === 3) {
    // Core close-up
    scene += `<ellipse cx="240" cy="215" rx="185" ry="44" fill="#171d2c" stroke="#36405c" stroke-width="2"/>`;
    scene += `<rect x="192" y="34" width="96" height="185" rx="36" fill="url(#coreG)" stroke="${glow}" stroke-width="${(1.5 + s * 2.5).toFixed(1)}"/>`;
    for (let i = 0; i < Math.round(3 + s * 7); i++) {
      const cy = 62 + i * 16;
      scene += `<ellipse cx="240" cy="${cy}" rx="${(52 + (i % 2) * 8).toFixed(0)}" ry="11" fill="none" stroke="${i % 3 === 0 ? amber : glow}" stroke-opacity="${(0.25 + s * 0.65).toFixed(2)}" stroke-width="${(1.4 + s * 1.8).toFixed(1)}"/>`;
    }
  } else {
    // Hero 3/4 view — evolves from 6 popsicle sticks on a grey disc (v1) to glowing tokamak arena (v67)
    if (s < 0.1) {
      scene += `<ellipse cx="240" cy="186" rx="150" ry="48" fill="#3a404f" stroke="#5b6378" stroke-width="2"/>`;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const px = 240 + Math.cos(ang) * 90;
        const py = 182 + Math.sin(ang) * 26;
        scene += `<rect x="${(px - 6).toFixed(1)}" y="${(py - 72).toFixed(1)}" width="12" height="72" fill="#8b92a6" opacity="0.82"/>`;
      }
      scene += `<rect x="224" y="102" width="32" height="82" fill="#687086"/>`;
    } else {
      // Concentric walkable rings
      const rxList = [176, 132, 88].slice(0, rings);
      const ryList = [64, 48, 31].slice(0, rings);
      rxList.forEach((rx, idx) => {
        scene += `<ellipse cx="240" cy="${184 - idx * 8}" rx="${rx}" ry="${ryList[idx]}" fill="${idx === 0 ? "#141926" : "none"}" stroke="${idx === 1 ? amber : "#4f5c7e"}" stroke-width="${(3 + s * 4 - idx).toFixed(1)}"/>`;
      });
      // Outer D-coil ribs
      for (let i = 0; i < ribs; i++) {
        const ang = (i / ribs) * Math.PI * 2;
        const bx = 240 + Math.cos(ang) * 155;
        const by = 180 + Math.sin(ang) * 52;
        const tx = 240 + Math.cos(ang) * 95;
        const ty = 92 + Math.sin(ang) * 24;
        scene += `<path d="M ${bx.toFixed(1)} ${by.toFixed(1)} Q ${(bx * 1.06 - 14).toFixed(1)} ${(by - 58).toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}" fill="none" stroke="${i % 3 === 0 ? "#7a88ad" : "#3a4563"}" stroke-width="${(2.2 + s * 3.2).toFixed(1)}" stroke-linecap="round"/>`;
      }
      // Upper crown ring + crane
      scene += `<ellipse cx="240" cy="96" rx="96" ry="26" fill="none" stroke="${glow}" stroke-opacity="${(0.3 + s * 0.65).toFixed(2)}" stroke-width="${(2 + s * 3.5).toFixed(1)}"/>`;
      if (s > 0.65) {
        scene += `<path d="M 316 90 L 382 54 L 296 52" fill="none" stroke="${amber}" stroke-width="3.2" stroke-linecap="round"/>`;
      }
      // Central plasma core
      scene += `<rect x="218" y="64" width="44" height="114" rx="22" fill="url(#coreG)" stroke="${glow}" stroke-width="1.8"/>`;
      scene += `<ellipse cx="240" cy="178" rx="44" ry="14" fill="${glow}" fill-opacity="${(0.18 + s * 0.5).toFixed(2)}"/>`;
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 280" width="480" height="280">
    <defs>
      <radialGradient id="bgG" cx="50%" cy="38%" r="72%">
        <stop offset="0%" stop-color="${isReg ? "#291d2b" : "#172033"}"/>
        <stop offset="100%" stop-color="#090b10"/>
      </radialGradient>
      <linearGradient id="coreG" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${glow}" stop-opacity="${(0.35 + s * 0.65).toFixed(2)}"/>
        <stop offset="50%" stop-color="#e9f8ff" stop-opacity="${(0.25 + s * 0.7).toFixed(2)}"/>
        <stop offset="100%" stop-color="${glow}" stop-opacity="${(0.25 + s * 0.55).toFixed(2)}"/>
      </linearGradient>
    </defs>
    <rect width="480" height="280" fill="url(#bgG)"/>
    <g opacity="0.16" stroke="#6d7690" stroke-width="0.6">
      <line x1="0" y1="70" x2="480" y2="70"/><line x1="0" y1="140" x2="480" y2="140"/><line x1="0" y1="210" x2="480" y2="210"/>
      <line x1="120" y1="0" x2="120" y2="280"/><line x1="240" y1="0" x2="240" y2="280"/><line x1="360" y1="0" x2="360" y2="280"/>
    </g>
    ${scene}
    ${fogOpacity > 0 ? `<rect width="480" height="280" fill="#8f98b8" opacity="${fogOpacity}"/>` : ""}
    <rect x="14" y="14" width="114" height="22" rx="6" fill="rgba(10,11,16,0.78)" stroke="rgba(255,255,255,0.12)"/>
    <text x="24" y="29" fill="#c7d0e6" font-family="ui-monospace,monospace" font-size="10.5" font-weight="600">${viewLabel}</text>
    <rect x="372" y="14" width="94" height="22" rx="6" fill="rgba(10,11,16,0.82)" stroke="${glow}" stroke-opacity="0.6"/>
    <text x="419" y="29" text-anchor="middle" fill="${glow}" font-family="ui-monospace,monospace" font-size="11" font-weight="700">v${versionN} · ${score.toFixed(1)}/10</text>
    <text x="16" y="266" fill="#6d7690" font-family="ui-monospace,monospace" font-size="10">TOKAMAK ARENA · SANDBOX RENDER PREVIEW</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function buildSeedData(): { flows: Flow[]; runs: RunState[] } {
  const now = Date.now();
  const tokamakFlow = getTemplate("reference-to-3d");
  tokamakFlow.meta.updatedAt = new Date(now - 3 * 60_000).toISOString();
  // Showcase v1.4.0 hard pass/fail criterion floor + disagreement escalation in the live sandbox
  for (const n of tokamakFlow.nodes) {
    if (n.type === "judge") {
      n.data.rubric = n.data.rubric.map((r) => (r.id === "cleanliness" ? { ...r, minScore: 7.5 } : r));
    } else if (n.type === "gate") {
      n.data.escalateOnDisagreement = true;
    }
  }

  const reviewFlow = getTemplate("code-change-review");
  reviewFlow.meta.updatedAt = new Date(now - 90 * 60_000).toISOString();

  const versions67 = TOKAMAK_MILESTONES.map((m) => buildVersion(m, now));
  const run67: RunState = {
    id: "run-tokamak-67",
    flowId: tokamakFlow.id,
    flowName: tokamakFlow.name,
    status: "passed",
    cursor: null,
    iteration: 67,
    versions: versions67,
    bestVersion: 67,
    shippedVersion: 67,
    pendingFeedback: null,
    pendingVerdicts: [],
    startedAt: new Date(now - 220 * 60_000).toISOString(),
    updatedAt: new Date(now - 3 * 60_000).toISOString(),
    finishedAt: new Date(now - 3 * 60_000).toISOString(),
    outcome: "Passed gate (8.70 >= 8.5) on v67 after 67 revisions with 3 blind art directors.",
    events: [
      { at: new Date(now - 220 * 60_000).toISOString(), type: "run.started", nodeId: "brief", message: "Started Reference to 3D, blind jury (3 zero-context judges, gate 8.5)" },
      { at: new Date(now - 215 * 60_000).toISOString(), type: "score.aggregated", nodeId: "jury", message: "v1 scored 3.10 / 10 — six popsicle sticks on a grey disc; 3 fixes returned" },
      { at: new Date(now - 108 * 60_000).toISOString(), type: "score.aggregated", nodeId: "jury", message: "v31 reached 7.34 / 10 (new best) — cryogenic manifolds & clean PBR" },
      { at: new Date(now - 88 * 60_000).toISOString(), type: "gate.regression", nodeId: "gate", message: "v38 regressed 7.34 → 6.66 (−0.68): auto-restored v31 snapshot as baseline" },
      { at: new Date(now - 46 * 60_000).toISOString(), type: "gate.plateau", nodeId: "gate", message: "v44–v50 plateau detected (+0.10 over window) — escalated detail guidance" },
      { at: new Date(now - 15 * 60_000).toISOString(), type: "score.aggregated", nodeId: "jury", message: "v63 reached 8.42 / 10 — hexagonal heat-shield plating approved" },
      { at: new Date(now - 3 * 60_000).toISOString(), type: "gate.pass", nodeId: "gate", message: "v67 scored 8.70 / 10 (spread 0.3) — cleared 8.5 gate!" },
      { at: new Date(now - 3 * 60_000).toISOString(), type: "run.finished", message: "Shipped v67 · 4 evidence renders hashed & archived." },
    ],
  };

  // Interactive second run paused at Human Checkpoint so visitors can test Approve / Send Back live!
  const checkpointVersions = TOKAMAK_MILESTONES.slice(0, 10).map((m) => buildVersion(m, now, m.n === 50));
  const runHuman: RunState = {
    id: "run-human-gate",
    flowId: tokamakFlow.id,
    flowName: tokamakFlow.name,
    status: "waiting_human",
    cursor: "director",
    iteration: 50,
    versions: checkpointVersions,
    bestVersion: 50,
    shippedVersion: null,
    pendingFeedback: {
      source: "judge",
      iteration: 50,
      score: 7.78,
      threshold: 8.5,
      fixes: TOKAMAK_MILESTONES[9].fixes,
      plateau: true,
    },
    pendingVerdicts: [],
    startedAt: new Date(now - 140 * 60_000).toISOString(),
    updatedAt: new Date(now - 12 * 60_000).toISOString(),
    events: [
      { at: new Date(now - 140 * 60_000).toISOString(), type: "run.started", nodeId: "brief", message: "Started Reference to 3D, blind jury" },
      { at: new Date(now - 88 * 60_000).toISOString(), type: "gate.regression", nodeId: "gate", message: "v38 regressed (−0.68); kept v31 snapshot safe" },
      { at: new Date(now - 12 * 60_000).toISOString(), type: "gate.plateau", nodeId: "gate", message: "Score plateaued across v44–v50 (7.69 → 7.78)" },
      { at: new Date(now - 12 * 60_000).toISOString(), type: "human.waiting", nodeId: "director", message: "Waiting at Creative director checkpoint — try Approve or Send back!" },
    ],
  };

  return { flows: [tokamakFlow, reviewFlow], runs: [run67, runHuman] };
}

interface StoredPlayground {
  flows: Flow[];
  runs: RunState[];
}

function loadStored(): StoredPlayground {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredPlayground;
      if (Array.isArray(parsed.flows) && parsed.flows.length > 0 && Array.isArray(parsed.runs)) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return buildSeedData();
}

function persist(state: StoredPlayground) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function resetPlaygroundStorage() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function importSharedFlowIntoStorage(flow: Flow): string {
  const stored = loadStored();
  const updated: Flow = { ...flow, meta: { ...flow.meta, updatedAt: new Date().toISOString() } };
  const idx = stored.flows.findIndex((f) => f.id === updated.id);
  if (idx >= 0) stored.flows[idx] = updated;
  else stored.flows.unshift(updated);
  persist(stored);
  return updated.id;
}

function summarizeRun(r: RunState): RunSummary {
  const best = r.versions.find((v) => v.n === r.bestVersion);
  return {
    id: r.id,
    flowId: r.flowId,
    flowName: r.flowName,
    status: r.status,
    iteration: r.iteration,
    bestScore: best?.score,
    bestVersion: r.bestVersion,
    versions: r.versions.length,
    updatedAt: r.updatedAt,
  };
}

function buildReplayHtml(run: RunState, flow: Flow): string {
  const rows = run.versions
    .map(
      (v) => `<tr>
      <td><b>v${v.n}</b></td>
      <td>${v.score?.toFixed(2) ?? "—"} / 10</td>
      <td>${v.flags.join(", ") || "—"}</td>
      <td>${v.summary.replace(/</g, "&lt;")}</td>
      <td><code>${v.hash.slice(0, 12)}</code></td>
    </tr>`
    )
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>zhann replay · ${run.id}</title>
<style>body{margin:0;padding:32px;background:#0a0b10;color:#e9ecf5;font:14px/1.55 system-ui,sans-serif}h1{margin:0 0 6px}p{color:#aab1c4}table{width:100%;border-collapse:collapse;margin-top:20px;background:#111319;border:1px solid #232837}th,td{padding:10px 12px;border-bottom:1px solid #232837;text-align:left;vertical-align:top}th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#7d87a6}code{color:#3dd6c4}</style>
</head><body>
<h1>zhann Replay — ${flow.name.replace(/</g, "&lt;")}</h1>
<p>Run <code>${run.id}</code> · status <b>${run.status}</b> · ${run.iteration} iterations · best <b>v${run.bestVersion ?? "—"}</b> · exported from zhann Studio v${VERSION} Browser Playground (0 secrets leaked).</p>
<table><thead><tr><th>Version</th><th>Blind Score</th><th>Flags</th><th>Worker Summary</th><th>Evidence Hash</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}

function buildSandboxSuite(flow: Flow | null): SuiteStatus {
  const requiredServers = Array.from(
    new Set([
      ...(flow?.zones.flatMap((z) => z.permissions.mcpServers) ?? []),
      ...(flow?.nodes.flatMap((n) => (n.type === "agent" ? n.data.mcpServers : [])) ?? []),
    ])
  );
  const configured = ["zhann", "blender", "mcp-xray", "agent-blackbox", "skill-doctor", "find-my-skill", "mcp-switchboard"];
  return {
    scannedAt: new Date().toISOString(),
    tools: [
      { id: "zhann", name: "zhann", tagline: "Visual workflow canvas & blind-judge conductor", roleInZhann: "Core engine", npmPackage: "zhann", repoUrl: "https://github.com/oguzhan-yildirim/zhann", installCommand: "npx -y zhann --stdio", installed: true, version: VERSION, installSource: "current" },
      { id: "mcp-xray", name: "MCP X-Ray", tagline: "Context token tax, latency & tool-poisoning audit", roleInZhann: "Audits flow MCP servers", npmPackage: "@oguzhan-yildirim/mcp-xray", repoUrl: "https://github.com/oguzhan-yildirim/mcp-xray", installCommand: "npx -y @oguzhan-yildirim/mcp-xray", installed: true, version: "1.1.1", installSource: "antigravity-plugin" },
      { id: "agent-blackbox", name: "Agent Blackbox", tagline: "Flight recorder & PII-redacted HTML replays", roleInZhann: "Exports standalone run replays", npmPackage: "@oguzhan-yildirim/agent-blackbox", repoUrl: "https://github.com/oguzhan-yildirim/agent-blackbox", installCommand: "npx -y @oguzhan-yildirim/agent-blackbox", installed: true, version: "1.1.2", installSource: "antigravity-plugin" },
      { id: "skill-doctor", name: "Skill Doctor", tagline: "Detects rule conflicts & trigger collisions", roleInZhann: "Lints attached agent skills", npmPackage: "@oguzhan-yildirim/skill-doctor", repoUrl: "https://github.com/oguzhan-yildirim/skill-doctor", installCommand: "npx -y @oguzhan-yildirim/skill-doctor", installed: true, version: "1.1.1", installSource: "antigravity-plugin" },
      { id: "find-my-skill", name: "Find My Skill", tagline: "Search & security-audit GitHub SKILL.md hubs", roleInZhann: "Attaches vetted skills to agents", npmPackage: "find-my-skill", repoUrl: "https://github.com/oguzhan-yildirim/find-my-skill", installCommand: "npx -y find-my-skill", installed: true, version: "1.1.1", installSource: "antigravity-plugin" },
      { id: "mcp-switchboard", name: "MCP Switchboard", tagline: "Atomic MCP profiles & cross-agent sync", roleInZhann: "Syncs compiled configs across hosts", npmPackage: "@oguzhan-yildirim/mcp-switchboard", repoUrl: "https://github.com/oguzhan-yildirim/mcp-switchboard", installCommand: "npx -y @oguzhan-yildirim/mcp-switchboard", installed: true, version: "1.0.1", installSource: "antigravity-plugin" },
    ],
    mcpServers: [
      {
        name: "zhann",
        hosts: ["claude", "codex", "cursor", "antigravity", "gemini"],
        transport: "stdio",
        commandOrUrl: "npx -y zhann --stdio",
        source: "sandbox/.mcp.json",
        xray: { probedAt: new Date().toISOString(), toolCount: 17, estimatedTokens: 2840, latencyMs: 142, alerts: 0, status: "ok" },
        warnings: [],
      },
      {
        name: "blender",
        hosts: ["claude", "cursor", "antigravity"],
        transport: "stdio",
        commandOrUrl: "uvx blender-mcp",
        source: "sandbox/.mcp.json",
        xray: { probedAt: new Date().toISOString(), toolCount: 14, estimatedTokens: 2190, latencyMs: 185, alerts: 0, status: "ok" },
        warnings: [],
      },
      {
        name: "mcp-xray",
        hosts: ["claude", "antigravity"],
        transport: "stdio",
        commandOrUrl: "npx -y @oguzhan-yildirim/mcp-xray",
        source: "sandbox/.mcp.json",
        xray: { probedAt: new Date().toISOString(), toolCount: 4, estimatedTokens: 690, latencyMs: 98, alerts: 0, status: "ok" },
        warnings: [],
      },
    ],
    skills: [
      { name: "blender-asset-qa", description: "Multi-angle mesh QA, normals & silhouette verification", source: "antigravity", scopeLabel: "Sandbox", path: "skills/blender-asset-qa/SKILL.md", estimatedTokens: 1120, issues: [] },
      { name: "blender-hardsurface-modeling", description: "Non-destructive bevel, boolean & weighted normal workflow", source: "antigravity", scopeLabel: "Sandbox", path: "skills/blender-hardsurface-modeling/SKILL.md", estimatedTokens: 1380, issues: [] },
      { name: "zhann", description: "Visual multi-agent canvas, blind judges & score gates", source: "antigravity-plugin", scopeLabel: "Plugin", path: "skills/zhann/SKILL.md", estimatedTokens: 960, issues: [] },
    ],
    hostReadiness: DISCOVERABLE_TARGETS.map((t) => ({
      target: t,
      name: CAPABILITIES[t].name,
      configDetected: true,
      configuredServers: configured,
      requiredServers,
      missingServers: requiredServers.filter((s) => !configured.includes(s)),
      hasZhann: true,
    })),
    summary: {
      installedTools: 6,
      totalTools: 6,
      mcpServerCount: 3,
      totalKnownMcpTokens: 5720,
      skillCount: 3,
      skillWarnings: 0,
      skillTokens: 3460,
      missingFlowServers: requiredServers.filter((s) => !configured.includes(s)),
      missingFlowSkills: [],
    },
  };
}

const SAMPLE_REMOTE_SKILLS: RemoteSkillHit[] = [
  { repo: "oguzhan-yildirim/zhann", name: "zhann", description: "Visual multi-agent canvas, permission bubbles, blind judges & score gates", stars: 12, url: "https://github.com/oguzhan-yildirim/zhann", risk: "low", riskReasons: [], installHint: "npx -y zhann" },
  { repo: "oguzhan-yildirim/cinezhann", name: "cinezhann", description: "Procedural Three.js 2.5D multi-plane cinema engine with 3D layer explosion", stars: 3, url: "https://github.com/oguzhan-yildirim/cinezhann", risk: "low", riskReasons: [], installHint: "git clone https://github.com/oguzhan-yildirim/cinezhann" },
  { repo: "oguzhan-yildirim/mcp-xray", name: "mcp-xray", description: "Benchmark MCP server token tax, latency & tool-poisoning prompt injections", stars: 5, url: "https://github.com/oguzhan-yildirim/mcp-xray", risk: "low", riskReasons: [], installHint: "npx -y @oguzhan-yildirim/mcp-xray" },
  { repo: "oguzhan-yildirim/skill-doctor", name: "skill-doctor", description: "Audit conflicting AI rules, trigger collisions & broken references", stars: 4, url: "https://github.com/oguzhan-yildirim/skill-doctor", risk: "low", riskReasons: [], installHint: "npx -y @oguzhan-yildirim/skill-doctor" },
];

export function createPlaygroundBridge(): Bridge {
  const state = loadStored();

  const findFlow = (flowId?: string | null) =>
    (flowId ? state.flows.find((f) => f.id === flowId) : null) ?? state.flows[0] ?? null;

  return {
    mode: "http",
    canMessage: false,
    openLink(url: string) {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    async call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
      switch (name) {
        case "app_state": {
          const flow = findFlow(args.flowId as string | undefined);
          const payload: StudioState = {
            version: VERSION,
            projectDir: "~/sandbox/tokamak-arena",
            flows: state.flows.map((f) => ({
              id: f.id,
              name: f.name,
              description: f.description,
              nodes: f.nodes.length,
              updatedAt: f.meta.updatedAt,
              file: `.zhann/flows/${f.id}.zhann.json`,
            })),
            templates: listTemplates(),
            capabilities: TARGETS.map((t) => CAPABILITIES[t]),
            flow,
            validation: flow ? validateFlow(flow) : null,
            runs: state.runs.map(summarizeRun),
          };
          return payload as T;
        }

        case "app_suite_status": {
          const flow = findFlow(args.flowId as string | undefined);
          return buildSandboxSuite(flow) as T;
        }

        case "app_save_flow": {
          const incoming = args.flow as Flow;
          const updated: Flow = { ...incoming, meta: { ...incoming.meta, updatedAt: new Date().toISOString() } };
          const idx = state.flows.findIndex((f) => f.id === updated.id);
          if (idx >= 0) state.flows[idx] = updated;
          else state.flows.unshift(updated);
          persist(state);
          return { flow: updated } as T;
        }

        case "app_create_flow": {
          const template = args.template as string | undefined;
          const base = template ? getTemplate(template) : blankFlow(`flow-${Date.now().toString(36)}`, (args.name as string) || "Untitled flow");
          let id = base.id;
          let suffix = 2;
          while (state.flows.some((f) => f.id === id)) id = `${base.id}-${suffix++}`;
          const created: Flow = { ...base, id, meta: { ...base.meta, updatedAt: new Date().toISOString() } };
          state.flows.unshift(created);
          persist(state);
          return { flow: created } as T;
        }

        case "app_delete_flow": {
          const id = args.flowId as string;
          state.flows = state.flows.filter((f) => f.id !== id);
          persist(state);
          return { ok: true } as T;
        }

        case "app_compile": {
          const flow = args.flow as Flow;
          const targets = (args.targets as Target[] | undefined) ?? [...TARGETS];
          const write = Boolean(args.write);
          const results: CompileTargetResult[] = targets.map((t) => {
            const c = compileFlow(flow, t);
            return {
              target: c.target,
              targetName: c.targetName,
              notes: [
                ...c.notes,
                "Browser sandbox: copy any generated file directly, or run `npx zhann studio` locally to write straight to disk.",
              ],
              previews: c.files.map((f) => ({
                ...f,
                rendered: f.content,
                exists: false,
                changed: true,
              })),
              written: write ? c.files.map((f) => ({ path: f.path, action: "created" as const })) : [],
            };
          });
          return { results } as T;
        }

        case "app_get_run": {
          const runId = args.runId as string;
          const run = state.runs.find((r) => r.id === runId);
          if (!run) throw new Error(`Run "${runId}" not found in sandbox`);
          const flow = state.flows.find((f) => f.id === run.flowId) ?? getTemplate("reference-to-3d");
          const payload: RunPayload = { run: structuredClone(run), flow };
          return payload as T;
        }

        case "app_artifact": {
          const version = Number(args.version ?? 67);
          const index = Number(args.index ?? 0);
          const preview: ArtifactPreview = {
            kind: "image",
            path: `renders/current/view-${index + 1}.png`,
            dataUrl: tokamakArtifactSvg(version, index),
          };
          return preview as T;
        }

        case "app_decide": {
          const runId = args.runId as string;
          const decision = args.decision as "approve" | "revise";
          const version = args.version as number | undefined;
          const note = args.note as string | undefined;
          const run = state.runs.find((r) => r.id === runId);
          if (!run) throw new Error(`Run "${runId}" not found`);
          const nowIso = new Date().toISOString();
          if (decision === "approve") {
            const chosen = version ?? run.bestVersion ?? run.versions[run.versions.length - 1]?.n ?? null;
            run.status = "passed";
            run.cursor = null;
            run.shippedVersion = chosen;
            run.finishedAt = nowIso;
            run.updatedAt = nowIso;
            run.outcome = `Human approved v${chosen}${note ? ` — "${note}"` : ""}.`;
            for (const v of run.versions) {
              if (v.n === chosen && !v.flags.includes("human-approved")) v.flags.push("human-approved");
            }
            run.events.push({ at: nowIso, type: "human.decided", nodeId: "director", message: run.outcome, data: { decision: "approve" } });
          } else {
            run.status = "running";
            run.cursor = "modeler";
            run.updatedAt = nowIso;
            run.events.push({
              at: nowIso,
              type: "human.decided",
              nodeId: "director",
              message: `Sent back to 3D modeler${note ? `: "${note}"` : " for another refinement pass."}`,
              data: { decision: "revise" },
            });
          }
          persist(state);
          return { ok: true } as T;
        }

        case "app_stop_run": {
          const runId = args.runId as string;
          const run = state.runs.find((r) => r.id === runId);
          if (!run) throw new Error(`Run "${runId}" not found`);
          const nowIso = new Date().toISOString();
          run.status = "stopped";
          run.cursor = null;
          run.shippedVersion = run.bestVersion;
          run.finishedAt = nowIso;
          run.updatedAt = nowIso;
          run.outcome = `Stopped by user. Best version v${run.bestVersion ?? "—"} preserved.`;
          run.events.push({ at: nowIso, type: "run.finished", message: run.outcome });
          persist(state);
          return { ok: true } as T;
        }

        case "app_export_replay": {
          const runId = args.runId as string;
          const run = state.runs.find((r) => r.id === runId);
          if (!run) throw new Error(`Run "${runId}" not found`);
          const flow = state.flows.find((f) => f.id === run.flowId) ?? getTemplate("reference-to-3d");
          const html = buildReplayHtml(run, flow);
          const result: ReplayResult = {
            runId: run.id,
            path: `zhann-replay-${run.id}.html`,
            bytes: html.length,
            redactions: 2,
            versions: run.versions.length,
            html,
          };
          return result as T;
        }

        case "app_search_skills": {
          const q = String(args.query ?? "").toLowerCase();
          const hits = SAMPLE_REMOTE_SKILLS.filter(
            (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
          );
          return { hits: hits.length ? hits : SAMPLE_REMOTE_SKILLS } as T;
        }

        default:
          throw new Error(`Unsupported sandbox action: ${name}`);
      }
    },
  };
}
