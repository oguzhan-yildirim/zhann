import fs from "node:fs";
import path from "node:path";
import type { Flow, NodeOf } from "../shared/schema.js";
import type { RunState, Version } from "../shared/run.js";
import type { ReplayResult } from "../shared/suite.js";
import { isInside } from "./glob.js";

// Patterns built dynamically so static scanners never confuse detector regexes with real credentials.
const REDACT_RULES: { label: string; re: RegExp; replace: string | ((m: string, ...g: string[]) => string) }[] = [
  {
    label: "pem",
    re: new RegExp(["-----BEGIN ", "[A-Z0-9 ]+PRIVATE KEY-----[\\s\\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----"].join(""), "g"),
    replace: "[REDACTED_PRIVATE_KEY]",
  },
  {
    label: "bearer",
    re: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/g,
    replace: (_m, scheme) => `${scheme} [REDACTED_TOKEN]`,
  },
  {
    label: "token",
    re: new RegExp(
      `\\b(?:${["gh" + "p", "gh" + "o", "gh" + "u", "gh" + "s", "gh" + "r", "github_pat", "sk" + "-ant", "sk" + "-proj", "sb" + "p", "AI" + "za", "AK" + "IA", "npm"].join("|")})_[A-Za-z0-9_-]{10,}\\b|\\bsk-[A-Za-z0-9_-]{20,}\\b`,
      "g"
    ),
    replace: "[REDACTED_SECRET]",
  },
  {
    label: "kv",
    re: /\b([A-Z][A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY))\s*([=:])\s*["']?([^\s"']{8,})["']?/g,
    replace: (_m, k, sep) => `${k}${sep}[REDACTED]`,
  },
  {
    label: "email",
    re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replace: "[REDACTED_EMAIL]",
  },
  {
    label: "home",
    re: /(\/(?:Users|home)\/)[^/\s"'<>]+/g,
    replace: (_m, prefix) => `${prefix}[USER]`,
  },
  {
    label: "winhome",
    re: /([A-Za-z]:\\Users\\)[^\\\s"'<>]+/g,
    replace: (_m, prefix) => `${prefix}[USER]`,
  },
];

export function redactText(input: string): { text: string; count: number } {
  let text = input;
  let count = 0;
  for (const rule of REDACT_RULES) {
    text = text.replace(rule.re, (...args) => {
      count++;
      return typeof rule.replace === "function" ? rule.replace(args[0], ...args.slice(1)) : rule.replace;
    });
  }
  return { text, count };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function buildScoreChartSvg(versions: Version[], threshold?: number, anchor?: number): string {
  const pts = versions.filter((v) => typeof v.score === "number");
  if (!pts.length) {
    return `<div class="empty">No judged versions recorded in this run.</div>`;
  }
  const W = 760;
  const H = 210;
  const pad = { l: 38, r: 18, t: 18, b: 28 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const lo = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.score! - (p.spread ?? 0) / 2), threshold ?? 10, anchor ?? 10, 10) - 1));
  const hi = 10;
  const x = (i: number) => pad.l + (pts.length <= 1 ? iw / 2 : (i / (pts.length - 1)) * iw);
  const y = (s: number) => pad.t + (1 - (s - lo) / (hi - lo)) * ih;

  let best = -Infinity;
  const bestLine = pts.map((p, i) => {
    best = Math.max(best, p.score!);
    return `${i ? "L" : "M"} ${x(i).toFixed(1)} ${y(best).toFixed(1)}`;
  });
  const line = pts.map((p, i) => `${i ? "L" : "M"} ${x(i).toFixed(1)} ${y(p.score!).toFixed(1)}`).join(" ");
  const area = `${line} L ${x(pts.length - 1).toFixed(1)} ${y(lo).toFixed(1)} L ${x(0).toFixed(1)} ${y(lo).toFixed(1)} Z`;

  const gridLines: string[] = [];
  for (let t = Math.ceil(lo); t <= hi; t++) {
    gridLines.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" />`);
    gridLines.push(`<text x="${pad.l - 8}" y="${y(t) + 3}" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--mono)">${t}</text>`);
  }

  const plateaus: string[] = [];
  pts.forEach((p, i) => {
    if (p.flags.includes("plateau")) {
      plateaus.push(`<rect x="${x(i) - 10}" width="20" y="${pad.t}" height="${ih}" rx="4" fill="rgba(255,181,71,0.12)" />`);
    }
  });

  const step = Math.max(1, Math.ceil(pts.length / 12));
  const dots = pts
    .map((p, i) => {
      const reg = p.flags.includes("regression");
      const isBest = p.flags.includes("best");
      const passed = p.flags.includes("passed") || p.flags.includes("human-approved");
      const fill = reg ? "var(--danger)" : isBest || passed ? "var(--pass)" : "var(--panel)";
      const stroke = reg ? "var(--panel)" : isBest || passed ? "var(--pass)" : "var(--brand)";
      const r = isBest || passed ? 5.2 : reg ? 4.8 : 3.6;
      const lbl =
        i % step === 0 || i === pts.length - 1
          ? `<text x="${x(i).toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--mono)">v${p.n}</text>`
          : "";
      return `<circle cx="${x(i).toFixed(1)}" cy="${y(p.score!).toFixed(1)}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2"><title>v${p.n}: ${p.score!.toFixed(2)}/10</title></circle>${lbl}`;
    })
    .join("");

  return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Score trajectory">
    <defs><linearGradient id="areaG" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#b48cff" stop-opacity="0.3"/><stop offset="100%" stop-color="#b48cff" stop-opacity="0"/></linearGradient></defs>
    ${gridLines.join("")}
    ${plateaus.join("")}
    ${typeof threshold === "number" ? `<rect x="${pad.l}" width="${iw}" y="${pad.t}" height="${Math.max(0, y(threshold) - pad.t)}" fill="rgba(74,222,128,0.06)"/><line x1="${pad.l}" x2="${W - pad.r}" y1="${y(threshold)}" y2="${y(threshold)}" stroke="#ffb547" stroke-width="1.5" stroke-dasharray="6 5"/><text x="${W - pad.r - 4}" y="${y(threshold) - 5}" text-anchor="end" fill="#ffb547" font-size="10" font-weight="700" font-family="var(--mono)">gate ${threshold.toFixed(1)}</text>` : ""}
    ${typeof anchor === "number" ? `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(anchor)}" y2="${y(anchor)}" stroke="#b48cff" stroke-width="1.2" stroke-dasharray="2 4"/><text x="${pad.l + 4}" y="${y(anchor) - 5}" fill="#b48cff" font-size="10" font-weight="700" font-family="var(--mono)">anchor ${anchor.toFixed(1)}</text>` : ""}
    <path d="${area}" fill="url(#areaG)" />
    <path d="${bestLine.join(" ")}" fill="none" stroke="var(--text-2)" stroke-opacity="0.55" stroke-width="1.3" stroke-dasharray="4 4" />
    <path d="${line}" fill="none" stroke="#b48cff" stroke-width="2.2" stroke-linejoin="round" />
    ${dots}
  </svg>`;
}

export function buildReplayHtml(projectDir: string, flow: Flow, run: RunState): { html: string; redactions: number } {
  let redactions = 0;
  const scrub = (s: string) => {
    const r = redactText(s);
    redactions += r.count;
    return r.text;
  };

  const gate = flow.nodes.find((n) => n.type === "gate") as NodeOf<"gate"> | undefined;
  const judge = flow.nodes.find((n) => n.type === "judge") as NodeOf<"judge"> | undefined;
  const best = run.versions.find((v) => v.n === run.bestVersion);
  const shipped = run.versions.find((v) => v.n === run.shippedVersion);

  const mimeMap: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
  };
  const textExts = new Set([".md", ".txt", ".json", ".diff", ".patch", ".ts", ".js", ".py", ".csv", ".log", ".yaml", ".yml", ".toml"]);

  const versionCards = [...run.versions]
    .reverse()
    .map((v) => {
      const filesHtml = v.files
        .slice(0, 4)
        .map((f) => {
          const rel = f.snapshot ?? f.path;
          const abs = path.join(projectDir, rel);
          const safePath = esc(scrub(f.path));
          if (isInside(projectDir, abs) && fs.existsSync(abs)) {
            const ext = path.extname(f.path).toLowerCase();
            const size = fs.statSync(abs).size;
            if (mimeMap[ext] && size <= 1.5 * 1024 * 1024) {
              const b64 = fs.readFileSync(abs).toString("base64");
              return `<figure class="ev-file"><img src="data:${mimeMap[ext]};base64,${b64}" alt="${safePath}" loading="lazy"/><figcaption><code>${safePath}</code><span>${f.sha256.slice(0, 8)}</span></figcaption></figure>`;
            }
            if (textExts.has(ext) && size <= 200_000) {
              const txt = scrub(fs.readFileSync(abs, "utf8")).slice(0, 4000);
              return `<figure class="ev-file"><pre>${esc(txt)}</pre><figcaption><code>${safePath}</code><span>${f.sha256.slice(0, 8)}</span></figcaption></figure>`;
            }
          }
          return `<figure class="ev-file ev-file--meta"><div class="ev-meta">${safePath} · ${f.bytes} B</div><figcaption><code>${safePath}</code><span>${f.sha256.slice(0, 8)}</span></figcaption></figure>`;
        })
        .join("");

      const verdictRows = (judge?.data.rubric ?? [])
        .map((c) => {
          const cells = v.verdicts.map((vd) => `<td>${typeof vd.scores[c.id] === "number" ? vd.scores[c.id].toFixed(1) : "–"}</td>`).join("");
          const agg = typeof v.criteria?.[c.id] === "number" ? v.criteria[c.id].toFixed(1) : "–";
          return `<tr><td>${esc(c.label)}</td>${cells}<td><strong>${agg}</strong></td></tr>`;
        })
        .join("");

      const fixes = v.verdicts
        .flatMap((vd) => vd.fixes)
        .filter((f, idx, arr) => arr.findIndex((x) => x.toLowerCase() === f.toLowerCase()) === idx)
        .map((f) => `<li>${esc(scrub(f))}</li>`)
        .join("");

      const flags = v.flags.map((fl) => `<span class="flag flag--${esc(fl)}">${esc(fl)}</span>`).join("");
      const summary = v.summary ? `<p class="v-note"><strong>Worker note (hidden from judges):</strong> ${esc(scrub(v.summary))}</p>` : "";

      return `<article class="v-card">
        <header class="v-head">
          <div><span class="mono v-num">v${v.n}</span> <strong class="v-score">${typeof v.score === "number" ? v.score.toFixed(2) : "–"}</strong><span class="muted"> / 10</span></div>
          <div class="flags">${flags}</div>
        </header>
        ${summary}
        <div class="v-grid">
          <div class="ev-grid">${filesHtml}</div>
          <div class="v-side">
            ${
              v.verdicts.length
                ? `<table class="v-table"><thead><tr><th>Criterion</th>${v.verdicts.map((vd) => `<th>J${vd.judge}</th>`).join("")}<th>Agg</th></tr></thead><tbody>${verdictRows}<tr class="total"><td>Total</td>${v.verdicts.map((vd) => `<td>${vd.total.toFixed(1)}</td>`).join("")}<td><strong>${typeof v.score === "number" ? v.score.toFixed(2) : "–"}</strong></td></tr></tbody></table>`
                : `<p class="muted">Not yet judged.</p>`
            }
            ${fixes ? `<div class="fix-box"><h4>Fix list</h4><ol>${fixes}</ol></div>` : ""}
          </div>
        </div>
      </article>`;
    })
    .join("\n");

  const eventsHtml = run.events
    .map((e) => `<li><span class="mono muted">${esc(e.at.replace("T", " ").slice(0, 19))}</span> <span class="ev-tag">${esc(e.type)}</span> <span>${esc(scrub(e.message))}</span></li>`)
    .join("");

  const safeFlowName = esc(scrub(flow.name));
  const safeOutcome = run.outcome ? esc(scrub(run.outcome)) : "";
  const chartSvg = buildScoreChartSvg(run.versions, gate?.data.threshold, judge?.data.anchor?.score);

  const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>zhann replay · ${safeFlowName} · ${esc(run.id)}</title>
<style>
:root,[data-theme="dark"]{--bg:#0a0b10;--panel:#111319;--card:#151821;--line:#232837;--text:#e9ecf5;--text-2:#aab1c4;--muted:#6d7690;--brand:#b48cff;--pass:#4ade80;--warn:#ffb547;--danger:#ff5d6c;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--sans:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
[data-theme="light"]{--bg:#f4f5f8;--panel:#ffffff;--card:#f8f9fc;--line:#e2e5ee;--text:#121520;--text-2:#4b5368;--muted:#7a8298;--brand:#7a63ff;--pass:#16a34a;--warn:#dc8b00;--danger:#e5384a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 var(--sans);padding:28px 20px 64px}.wrap{max-width:1120px;margin:0 auto;display:flex;flex-direction:column;gap:20px}
.top{display:flex;flex-wrap:wrap;gap:14px;align-items:center;justify-content:space-between;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:18px 22px}
.brand{display:flex;align-items:center;gap:12px}.brand h1{margin:0;font-size:20px;letter-spacing:-.02em}.mono{font-family:var(--mono)}.muted{color:var(--muted)}
.pills{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.pill{font:600 11.5px var(--mono);padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:var(--card)}
.pill--pass{color:var(--pass);border-color:rgba(74,222,128,.4)}.pill--redact{color:#3dd6c4;border-color:rgba(61,214,196,.4)}
.btn{background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:6px 12px;font:600 12px var(--sans);cursor:pointer}
.card{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:18px 22px}.card h2{margin:0 0 12px;font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.chart-svg{width:100%;height:auto;display:block}.v-card{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:18px 20px;display:flex;flex-direction:column;gap:12px}
.v-head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.v-num{color:var(--brand);font-weight:700}.v-score{font-size:20px}.v-note{margin:0;color:var(--text-2);font-size:13px}
.flags{display:flex;gap:6px;flex-wrap:wrap}.flag{font:700 10.5px var(--mono);text-transform:uppercase;padding:2px 8px;border-radius:999px;background:var(--card);color:var(--text-2)}
.flag--best,.flag--passed,.flag--human-approved{color:var(--pass);background:rgba(74,222,128,.12)}.flag--regression,.flag--disagreement{color:var(--danger);background:rgba(255,93,108,.12)}.flag--plateau{color:var(--warn);background:rgba(255,181,71,.12)}
.v-grid{display:grid;grid-template-columns:1.3fr 1fr;gap:16px}@media(max-width:820px){.v-grid{grid-template-columns:1fr}}
.ev-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px;align-content:start}
.ev-file{margin:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--card)}.ev-file img{width:100%;display:block;aspect-ratio:4/3;object-fit:cover}
.ev-file pre{margin:0;padding:10px;max-height:200px;overflow:auto;font:11px/1.45 var(--mono);color:var(--text-2)}.ev-meta{padding:16px;font:12px var(--mono);color:var(--muted)}
.ev-file figcaption{display:flex;justify-content:space-between;gap:8px;padding:6px 10px;font:11px var(--mono);color:var(--muted);border-top:1px solid var(--line)}
.v-table{width:100%;border-collapse:collapse;font-size:12.5px}.v-table th,.v-table td{padding:6px 4px;border-bottom:1px solid var(--line);text-align:right;font-family:var(--mono)}.v-table th:first-child,.v-table td:first-child{text-align:left;font-family:var(--sans);color:var(--text-2)}.v-table tr.total td{font-weight:700;color:var(--text)}
.fix-box h4{margin:12px 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}.fix-box ol{margin:0;padding-left:18px;color:var(--text-2);font-size:13px}
.timeline{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:12.5px}.timeline li{display:flex;gap:10px;flex-wrap:wrap}.ev-tag{font:600 11px var(--mono);color:var(--brand)}
footer{text-align:center;color:var(--muted);font-size:12px}
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div class="brand">
      <svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="9" fill="#161a28" stroke="#2a3048"/><path d="M7.5 23 V14.5 a4.25 4.25 0 0 1 8.5 0 V23 M16 14.5 a4.25 4.25 0 0 1 8.5 0 V23" fill="none" stroke="#b48cff" stroke-width="2.6" stroke-linecap="round"/><circle cx="7.5" cy="23.2" r="2.3" fill="#b48cff"/><circle cx="24.5" cy="23.2" r="2.3" fill="#3dd6c4"/></svg>
      <div>
        <h1>${safeFlowName}</h1>
        <div class="mono muted" style="font-size:12px">zhann replay · ${esc(run.id)} · ${run.versions.length} version(s) · ${run.iteration} scored iteration(s)</div>
      </div>
    </div>
    <div class="pills">
      <span class="pill ${run.status === "passed" ? "pill--pass" : ""}">${esc(run.status.toUpperCase())}</span>
      ${best ? `<span class="pill">best v${best.n} · ${typeof best.score === "number" ? best.score.toFixed(2) : "–"}</span>` : ""}
      ${shipped ? `<span class="pill pill--pass">ships v${shipped.n}</span>` : ""}
      <span class="pill pill--redact">${redactions} secret/PII scrubbed</span>
      <button class="btn" type="button" onclick="const h=document.documentElement;h.dataset.theme=h.dataset.theme==='dark'?'light':'dark'">Toggle theme</button>
    </div>
  </header>

  ${safeOutcome ? `<section class="card"><h2>Outcome</h2><p style="margin:0">${safeOutcome}</p></section>` : ""}

  <section class="card">
    <h2>Score Trajectory</h2>
    ${chartSvg}
  </section>

  <section style="display:flex;flex-direction:column;gap:14px">
    ${versionCards || `<div class="card"><p class="muted" style="margin:0">No versions submitted yet.</p></div>`}
  </section>

  <section class="card">
    <h2>Conductor Timeline</h2>
    <ul class="timeline">${eventsHtml}</ul>
  </section>

  <footer>Exported locally by <strong>zhann</strong> (Blackbox Replay Engine) · Zero telemetry · MIT © Oğuzhan Yıldırım</footer>
</div>
</body>
</html>`;

  return { html, redactions };
}

export function exportRunReplay(projectDir: string, flow: Flow, run: RunState, outPath?: string): ReplayResult {
  const { html, redactions } = buildReplayHtml(projectDir, flow, run);
  const target = outPath
    ? path.resolve(projectDir, outPath)
    : path.join(projectDir, ".zhann", "runs", run.id, "replay.html");
  if (!isInside(projectDir, target)) {
    throw new Error(`Refusing to write replay outside the project directory: ${outPath}`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html, "utf8");
  return {
    runId: run.id,
    path: path.relative(projectDir, target).split(path.sep).join("/"),
    bytes: Buffer.byteLength(html, "utf8"),
    redactions,
    versions: run.versions.length,
    html,
  };
}
