import type { Criterion } from "../shared/schema.js";

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Weighted rubric total on a 0..10 scale. Missing criteria count as 0. */
export function weightedTotal(rubric: Criterion[], scores: Record<string, number>): number {
  const totalWeight = rubric.reduce((a, c) => a + c.weight, 0);
  if (totalWeight <= 0) return 0;
  let sum = 0;
  for (const c of rubric) {
    const raw = scores[c.id];
    const v = typeof raw === "number" && Number.isFinite(raw) ? Math.min(10, Math.max(0, raw)) : 0;
    sum += v * c.weight;
  }
  return round2(sum / totalWeight);
}

export function aggregate(values: number[], how: "median" | "mean" | "min"): number {
  if (!values.length) return 0;
  if (how === "min") return round2(Math.min(...values));
  if (how === "mean") return round2(mean(values));
  return round2(median(values));
}

export interface PanelResult {
  score: number;
  criteria: Record<string, number>;
  spread: number;
  disagreement: boolean;
  fixes: string[];
}

/**
 * Combine a panel of blind verdicts: aggregate the weighted totals, aggregate each
 * criterion for display, measure the spread, and merge fix lists without repeats.
 */
export function combinePanel(
  rubric: Criterion[],
  verdicts: { scores: Record<string, number>; total: number; fixes: string[] }[],
  how: "median" | "mean" | "min",
  disagreementAt: number
): PanelResult {
  const totals = verdicts.map((v) => v.total);
  const criteria: Record<string, number> = {};
  for (const c of rubric) {
    criteria[c.id] = aggregate(
      verdicts.map((v) => (typeof v.scores[c.id] === "number" ? v.scores[c.id] : 0)),
      how
    );
  }
  const spread = totals.length ? round2(Math.max(...totals) - Math.min(...totals)) : 0;
  const seen = new Set<string>();
  const fixes: string[] = [];
  for (const v of verdicts) {
    for (const f of v.fixes) {
      const key = f.trim().toLowerCase().replace(/\s+/g, " ");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      fixes.push(f.trim());
    }
  }
  return {
    score: aggregate(totals, how),
    criteria,
    spread,
    disagreement: totals.length > 1 && spread > disagreementAt,
    fixes,
  };
}

/**
 * Plateau: across the last `window` iterations the best score gained less than
 * `epsilon`. The baseline is the best score before the window; when the run is
 * exactly `window` long, it is the first score, so a flat start is caught too.
 */
export function isPlateau(scores: number[], window: number, epsilon: number): boolean {
  if (window < 2 || scores.length < window) return false;
  const recent = Math.max(...scores.slice(scores.length - window));
  const before = scores.length > window ? Math.max(...scores.slice(0, scores.length - window)) : scores[0];
  return recent - before < epsilon;
}

/** Index of the best score (latest wins on ties so a re-confirmed version is preferred). */
export function bestIndex(scores: (number | undefined)[]): number {
  let best = -1;
  let bestScore = -Infinity;
  scores.forEach((s, i) => {
    if (typeof s === "number" && s >= bestScore) {
      bestScore = s;
      best = i;
    }
  });
  return best;
}

export function isRegression(previousBest: number | undefined, score: number, delta: number): boolean {
  return typeof previousBest === "number" && previousBest - score > delta;
}

export interface HardFailure {
  id: string;
  label: string;
  score: number;
  minScore: number;
}

/** Return every rubric criterion with a `minScore` hard floor that the aggregated score missed. */
export function failedHardCriteria(rubric: Criterion[], criteria: Record<string, number>): HardFailure[] {
  const failed: HardFailure[] = [];
  for (const c of rubric) {
    if (typeof c.minScore !== "number") continue;
    const score = typeof criteria[c.id] === "number" && Number.isFinite(criteria[c.id]) ? criteria[c.id] : 0;
    if (score < c.minScore) {
      failed.push({ id: c.id, label: c.label, score: round2(score), minScore: c.minScore });
    }
  }
  return failed;
}
