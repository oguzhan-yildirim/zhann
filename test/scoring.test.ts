import { describe, expect, it } from "vitest";
import { aggregate, bestIndex, combinePanel, failedHardCriteria, isPlateau, isRegression, mean, median, round1, round2, weightedTotal } from "../src/core/scoring.js";
import type { Criterion } from "../src/shared/schema.js";

const rubric: Criterion[] = [
  { id: "a", label: "A", weight: 3, description: "" },
  { id: "b", label: "B", weight: 1, description: "" },
];

describe("basic statistics", () => {
  it("median handles odd, even, unsorted and empty input without mutating it", () => {
    const xs = [9, 1, 5];
    expect(median(xs)).toBe(5);
    expect(xs).toEqual([9, 1, 5]);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(median([])).toBe(0);
  });

  it("mean and aggregate", () => {
    expect(mean([])).toBe(0);
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(aggregate([6, 7, 9], "median")).toBe(7);
    expect(aggregate([6, 7, 9], "mean")).toBe(7.33);
    expect(aggregate([6, 7, 9], "min")).toBe(6);
    expect(aggregate([], "min")).toBe(0);
  });

  it("rounding helpers", () => {
    expect(round1(7.25)).toBe(7.3);
    expect(round2(7.256)).toBe(7.26);
    expect(round2(1 / 3)).toBe(0.33);
  });
});

describe("weightedTotal", () => {
  it("weights criteria", () => {
    expect(weightedTotal(rubric, { a: 8, b: 4 })).toBe(7);
  });

  it("clamps scores into 0..10", () => {
    expect(weightedTotal(rubric, { a: 15, b: -5 })).toBe(7.5);
  });

  it("counts missing and non-finite criteria as zero", () => {
    expect(weightedTotal(rubric, { a: 8 })).toBe(6);
    expect(weightedTotal(rubric, { a: 8, b: Number.NaN })).toBe(6);
    expect(weightedTotal(rubric, { a: Number.POSITIVE_INFINITY, b: 10 })).toBe(2.5);
  });

  it("ignores scores for criteria not in the rubric", () => {
    expect(weightedTotal(rubric, { a: 10, b: 10, extra: 0 })).toBe(10);
  });

  it("returns 0 when every weight is zero or the rubric is empty", () => {
    const zero = rubric.map((c) => ({ ...c, weight: 0 }));
    expect(weightedTotal(zero, { a: 10, b: 10 })).toBe(0);
    expect(weightedTotal([], { a: 10 })).toBe(0);
  });

  it("a zero-weight criterion does not move the total", () => {
    const r = [...rubric, { id: "c", label: "C", weight: 0, description: "" }];
    expect(weightedTotal(r, { a: 8, b: 4, c: 0 })).toBe(7);
  });
});

describe("combinePanel", () => {
  const verdicts: { scores: Record<string, number>; total: number; fixes: string[] }[] = [
    { scores: { a: 6, b: 6 }, total: 6, fixes: ["Fix the roof", "Darken the stone"] },
    { scores: { a: 7, b: 7 }, total: 7, fixes: ["  fix   THE roof ", "Remove z-fighting"] },
    { scores: { a: 9 }, total: 6.75, fixes: ["darken the STONE", "", "   "] },
  ];

  it("aggregates totals and criteria by median", () => {
    const p = combinePanel(rubric, verdicts, "median", 1.5);
    expect(p.score).toBe(6.75);
    expect(p.criteria).toEqual({ a: 7, b: 6 });
  });

  it("aggregates by mean and min", () => {
    expect(combinePanel(rubric, verdicts, "mean", 1.5).score).toBe(6.58);
    expect(combinePanel(rubric, verdicts, "min", 1.5).score).toBe(6);
    expect(combinePanel(rubric, verdicts, "min", 1.5).criteria.b).toBe(0);
  });

  it("measures spread and flags disagreement strictly above the limit", () => {
    const p = combinePanel(rubric, verdicts, "median", 1);
    expect(p.spread).toBe(1);
    expect(p.disagreement).toBe(false);
    expect(combinePanel(rubric, verdicts, "median", 0.99).disagreement).toBe(true);
  });

  it("a single verdict never disagrees", () => {
    const p = combinePanel(rubric, [verdicts[0]], "median", 0);
    expect(p.spread).toBe(0);
    expect(p.disagreement).toBe(false);
  });

  it("de-duplicates fixes case- and whitespace-insensitively, keeping first wording and order", () => {
    const p = combinePanel(rubric, verdicts, "median", 1.5);
    expect(p.fixes).toEqual(["Fix the roof", "Darken the stone", "Remove z-fighting"]);
  });

  it("handles an empty panel", () => {
    const p = combinePanel(rubric, [], "median", 1.5);
    expect(p).toEqual({ score: 0, criteria: { a: 0, b: 0 }, spread: 0, disagreement: false, fixes: [] });
  });
});

describe("isPlateau", () => {
  it("needs at least `window` scores and a window of 2 or more", () => {
    expect(isPlateau([], 3, 0.2)).toBe(false);
    expect(isPlateau([5, 5], 3, 0.2)).toBe(false);
    expect(isPlateau([5, 5, 5], 1, 0.2)).toBe(false);
    expect(isPlateau([5, 5, 5], 0, 0.2)).toBe(false);
  });

  it("a flat start plateaus at exactly `window` scores, measured from the first score", () => {
    expect(isPlateau([5, 5, 5], 3, 0.2)).toBe(true);
    expect(isPlateau([5, 5.1, 5.1], 3, 0.2)).toBe(true);
    expect(isPlateau([5, 5.1, 5.3], 3, 0.2)).toBe(false);
    // The first score is both baseline and inside the window: a drop then a slow climb back still plateaus.
    expect(isPlateau([7, 6, 7.1], 3, 0.2)).toBe(true);
  });

  it("with more than `window` scores, the baseline is the best before the window", () => {
    expect(isPlateau([5, 5.1, 5.1, 5.1], 3, 0.2)).toBe(true);
    expect(isPlateau([5, 5.2, 5, 5], 3, 0.2)).toBe(false); // exactly epsilon counts as progress
    expect(isPlateau([5, 6, 7, 8], 3, 0.2)).toBe(false);
    expect(isPlateau([4, 9, 5, 5, 5], 3, 0.2)).toBe(true); // best-before 9 is never beaten
  });

  it("compares best-before against best-recent, not the last score", () => {
    // An early high score that is never beaten means a plateau even if recent scores climb.
    expect(isPlateau([8, 5, 6, 7], 3, 0.2)).toBe(true);
    // A high score inside the window counts even if the latest one dropped.
    expect(isPlateau([5, 5, 6, 5], 3, 0.2)).toBe(false);
  });

  it("epsilon 0 never plateaus while scores hold", () => {
    expect(isPlateau([5, 5, 5, 5], 3, 0)).toBe(false);
    expect(isPlateau([5, 5, 5], 3, 0)).toBe(false);
  });
});

describe("bestIndex and isRegression", () => {
  it("picks the highest score, latest on ties, ignoring undefined", () => {
    expect(bestIndex([7, 8, 6])).toBe(1);
    expect(bestIndex([7, 8, 8, 6])).toBe(2);
    expect(bestIndex([undefined, 5, undefined])).toBe(1);
    expect(bestIndex([])).toBe(-1);
    expect(bestIndex([undefined])).toBe(-1);
    expect(bestIndex([0, 0])).toBe(1);
  });

  it("regression is a drop strictly larger than delta below the previous best", () => {
    expect(isRegression(undefined, 1, 0.5)).toBe(false);
    expect(isRegression(8, 7.5, 0.5)).toBe(false);
    expect(isRegression(8, 7.4, 0.5)).toBe(true);
    expect(isRegression(8, 9, 0.5)).toBe(false);
  });
});

describe("failedHardCriteria", () => {
  const gated: Criterion[] = [
    { id: "safety", label: "Safety", weight: 1, description: "", minScore: 8 },
    { id: "style", label: "Style", weight: 3, description: "" },
    { id: "facts", label: "Factual support", weight: 2, description: "", minScore: 7.5 },
  ];

  it("returns empty when all hard floors are met or equal", () => {
    expect(failedHardCriteria(gated, { safety: 8, style: 2, facts: 7.5 })).toEqual([]);
  });

  it("flags criteria strictly below minScore even if weighted style score is high", () => {
    expect(failedHardCriteria(gated, { safety: 7.9, style: 10, facts: 9 })).toEqual([
      { id: "safety", label: "Safety", score: 7.9, minScore: 8 },
    ]);
  });

  it("treats missing or non-finite scores as 0 against a hard floor", () => {
    expect(failedHardCriteria(gated, { style: 10, facts: Number.NaN })).toEqual([
      { id: "safety", label: "Safety", score: 0, minScore: 8 },
      { id: "facts", label: "Factual support", score: 0, minScore: 7.5 },
    ]);
  });
});
