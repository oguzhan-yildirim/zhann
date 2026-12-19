import { round2 } from "../core/scoring.js";
import type { RunState } from "../shared/run.js";

function version(run: RunState, label: string) {
  const n = Number(/^v?([1-9]\d*)$/.exec(label)?.[1]);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`Invalid version "${label}". Expected a version like v1 or 1.`);
  }
  const found = run.versions.find((v) => v.n === n);
  if (!found) throw new Error(`Version v${n} not found in run "${run.id}".`);
  return found;
}

function scoreChange(from: number | null = null, to: number | null = null) {
  return { from, to, delta: from === null || to === null ? null : round2(to - from) };
}

function criteriaChanges(from: Record<string, number> = {}, to: Record<string, number> = {}) {
  const ids = new Set([...Object.keys(from), ...Object.keys(to)]);
  return Object.fromEntries([...ids].map((id) => [
    id,
    scoreChange(Object.hasOwn(from, id) ? from[id] : undefined, Object.hasOwn(to, id) ? to[id] : undefined),
  ]));
}

/** Compare saved run metadata only. Working files may have changed since either submission. */
export function diffVersions(run: RunState, from: string, to: string) {
  const a = version(run, from);
  const b = version(run, to);
  const best = run.versions.find((v) => v.n === run.bestVersion);

  const before = new Map(a.files.map((f) => [f.path, f.sha256]));
  const after = new Map(b.files.map((f) => [f.path, f.sha256]));
  const paths = new Set([...before.keys(), ...after.keys()]);
  const files = [...paths].sort().map((path) => {
    const fromSha256 = before.get(path) ?? null;
    const toSha256 = after.get(path) ?? null;
    const status =
      fromSha256 === null ? "added" :
      toSha256 === null ? "removed" :
      fromSha256 === toSha256 ? "unchanged" : "modified";
    return { path, status, fromSha256, toSha256 };
  });

  const panel = new Set([...a.verdicts, ...b.verdicts].map((v) => v.judge));
  const judges = [...panel].sort((x, y) => x - y).map((judge) => {
    const left = a.verdicts.find((v) => v.judge === judge);
    const right = b.verdicts.find((v) => v.judge === judge);
    return { judge, score: scoreChange(left?.total, right?.total), criteria: criteriaChanges(left?.scores, right?.scores) };
  });

  return {
    runId: run.id,
    from: a.n,
    to: b.n,
    score: scoreChange(a.score, b.score),
    criteria: criteriaChanges(a.criteria, b.criteria),
    judges,
    files,
    bestVersion: run.bestVersion,
    bestScore: best?.score ?? null,
    restore: best?.files.map(({ path, snapshot }) => ({ path, snapshot: snapshot ?? null })) ?? [],
  };
}

function changeText({ from, to, delta }: ReturnType<typeof scoreChange>) {
  const change = delta === null ? "" : ` (${delta > 0 ? "+" : ""}${delta})`;
  return `${from ?? "—"} → ${to ?? "—"}${change}`;
}

export function formatDiff(diff: ReturnType<typeof diffVersions>): string {
  const lines = [`Run ${diff.runId} · v${diff.from} → v${diff.to}`];
  function scores(label: string, { score, criteria }: Pick<typeof diff, "score" | "criteria">) {
    lines.push(`${label}: ${changeText(score)}`);
    for (const [id, change] of Object.entries(criteria)) lines.push(`  ${id}: ${changeText(change)}`);
  }
  scores("Score", diff);
  for (const judge of diff.judges) scores(`Judge ${judge.judge}`, judge);

  lines.push("", "Evidence (SHA-256)");
  for (const f of diff.files) {
    lines.push(`  ${f.status.padEnd(10)} ${f.path}  ${f.fromSha256?.slice(0, 12) ?? "—"} → ${f.toSha256?.slice(0, 12) ?? "—"}`);
  }
  if (diff.bestVersion === null) {
    lines.push("", "Best: no scored version yet.");
  } else {
    lines.push("", `Best: v${diff.bestVersion} (${diff.bestScore}/10)`);
    if (!diff.restore.some((f) => f.snapshot)) lines.push(`No snapshots saved for v${diff.bestVersion}.`);
    else {
      lines.push("Restore manually by copying saved snapshots to their original paths:");
      for (const file of diff.restore) {
        lines.push(file.snapshot ? `  ${file.snapshot} → ${file.path}` : `  No snapshot for ${file.path}`);
      }
    }
  }
  return lines.join("\n");
}
