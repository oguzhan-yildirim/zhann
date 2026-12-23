import type { Flow, NodeOf, Reference } from "../shared/schema.js";
import type { Feedback } from "../shared/run.js";

export const SCALE_GUIDE = [
  "below 5: broken, or misses what the work is fundamentally supposed to be",
  "6: passable but generic, a template with the right colours",
  "7: a good, faithful result with visible weak spots",
  "8: strong, specific, clearly made for this brief",
  "9: matches or beats the calibration anchor",
  "10: nothing meaningful left to improve",
];

function refLine(r: Reference): string {
  const where = r.path ?? r.url ?? "";
  return `- ${r.label || where}${where && r.label ? ` (${where})` : ""}`;
}

export function briefOf(flow: Flow): NodeOf<"brief"> | undefined {
  return flow.nodes.find((n) => n.type === "brief") as NodeOf<"brief"> | undefined;
}

export interface JudgePromptInput {
  flow: Flow;
  judge: NodeOf<"judge">;
  evidence: { path: string; sha256?: string }[];
  evidenceDescription?: string;
}

/**
 * The full prompt a blind judge receives. It contains the target, the evidence,
 * the anchor, the canon and the rubric. It never contains the conversation,
 * earlier scores, the number of attempts, or the worker's own description.
 */
export function buildJudgePrompt({ flow, judge, evidence, evidenceDescription }: JudgePromptInput): string {
  const d = judge.data;
  const brief = briefOf(flow);
  const lines: string[] = [];

  lines.push(
    `You are ${d.persona.trim()}. You did not make this work, you have nothing riding on it, and you know nothing about how it was made, who made it, or how many attempts it took.`
  );
  lines.push("");

  if (brief && (brief.data.goal.trim() || brief.data.references.length)) {
    lines.push("## The target");
    if (brief.data.goal.trim()) lines.push(brief.data.goal.trim());
    if (brief.data.references.length) {
      lines.push("", "Reference material (open each one):");
      for (const r of brief.data.references) lines.push(refLine(r));
    }
    lines.push("");
  }

  lines.push(d.mode === "series" ? "## The batch you are judging" : "## The work you are judging");
  if (evidenceDescription?.trim()) lines.push(evidenceDescription.trim(), "");
  lines.push("Open and look at every file before you score anything:");
  for (const f of evidence) lines.push(`- ${f.path}`);
  lines.push("");

  if (d.mode === "series") {
    lines.push(
      "This is a batch. Besides judging quality, hunt for repetition: identical silhouettes, the same props or layouts copied between items, one template re-coloured many times. Repetition the brief did not ask for is a defect, and you should name the items that share it.",
      ""
    );
  }

  if (d.anchor) {
    lines.push("## Calibration anchor");
    lines.push(
      `"${d.anchor.label}" scored ${d.anchor.score}/10 on this exact rubric. Use it as your ruler: clearly better work scores above ${d.anchor.score}, clearly worse work scores below it.`
    );
    if (d.anchor.note.trim()) lines.push(d.anchor.note.trim());
    for (const r of d.anchor.references) lines.push(refLine(r));
    lines.push("");
  }

  if (d.canon.length) {
    lines.push("## Canon: intentional constraints");
    lines.push("These are deliberate decisions. Do not penalise their presence. Judge only how well they are executed.");
    for (const c of d.canon) lines.push(`- ${c}`);
    lines.push("");
  }

  lines.push("## Rubric");
  lines.push("Score every criterion from 0 to 10 with one decimal.");
  for (const c of d.rubric) {
    const floor = typeof c.minScore === "number" ? `, HARD GATE >= ${c.minScore}` : "";
    lines.push(`- \`${c.id}\` ${c.label} (weight ${c.weight}${floor})${c.description ? `: ${c.description}` : ""}`);
  }
  lines.push("");

  lines.push("## Scale");
  for (const s of SCALE_GUIDE) lines.push(`- ${s}`);
  lines.push("");

  lines.push("## Rules");
  lines.push("- Do not inflate. If it does not deserve to pass, say so plainly.");
  lines.push("- Do not describe anything you did not actually see in the files.");
  lines.push("- Cite concrete evidence (file, line, or visual region) for every deduction.");
  lines.push("- Every fix must be concrete: what is wrong, where, and what to change.");
  lines.push("- Order fixes by impact, biggest first.");
  lines.push("");

  const example: Record<string, number> = {};
  for (const c of d.rubric) example[c.id] = 0;
  lines.push("## Output");
  lines.push("Reply with only this JSON, nothing before or after it:");
  lines.push("```json");
  lines.push(JSON.stringify({ scores: example, fixes: ["..."], notes: "one or two sentences" }, null, 2));
  lines.push("```");

  return lines.join("\n");
}

export function judgeHostInstructions(panel: number, versionHash: string): string {
  const who = panel === 1 ? "one fresh sub-agent" : `${panel} fresh sub-agents, separately`;
  return [
    `Spawn ${who} with no access to this conversation. Give each one exactly the judge prompt and nothing else: no summary of the work, no earlier scores, no hints about what changed.`,
    "Judges get read-only tools. They must open the evidence files themselves.",
    `Then call zhann_submit_verdict once per judge with versionHash="${versionHash}" and the judge's JSON.`,
    "If your host cannot spawn isolated sub-agents, set ZHANN_JUDGE_CMD so zhann can run the judges itself in a separate process, then call zhann_run_judges.",
  ].join("\n");
}

export function feedbackText(fb: Feedback | null): string {
  if (!fb) return "";
  const lines: string[] = [];
  if (fb.source === "judge") {
    lines.push(
      `Blind review of iteration ${fb.iteration}: ${fb.score ?? "?"}/10, the gate needs ${fb.threshold ?? "?"}.`
    );
  } else {
    lines.push(`A human reviewed iteration ${fb.iteration} and sent it back.`);
  }
  if (fb.note) lines.push(`Note: ${fb.note}`);
  if (fb.hardFailures?.length) {
    lines.push(
      `Hard gate failed (cannot pass on style points): ${fb.hardFailures.map((h) => `${h.label} scored ${h.score} (needs >= ${h.minScore})`).join("; ")}.`
    );
  }
  if (fb.disagreement) {
    lines.push(
      `Panel disagreement: judge spread was ${fb.disagreement.spread} (limit ${fb.disagreement.limit}); routed to human review.`
    );
  }
  if (fb.regression) {
    lines.push(
      `Regression: the score fell from ${fb.regression.from} to ${fb.regression.to}. Start from version ${fb.regression.restoreVersion}, not from the latest one.`
    );
  }
  if (fb.plateau) {
    lines.push("The last few attempts stopped improving. Small tweaks are not working; change the approach.");
  }
  if (fb.bestVersion) {
    lines.push(
      `Best so far: version ${fb.bestVersion.n}${typeof fb.bestVersion.score === "number" ? ` (${fb.bestVersion.score}/10)` : ""}${
        fb.bestVersion.files.length ? `, files: ${fb.bestVersion.files.join(", ")}` : ""
      }.`
    );
  }
  if (fb.fixes.length) {
    lines.push("", "Fix these, in order:");
    fb.fixes.forEach((f, i) => lines.push(`${i + 1}. ${f}`));
  }
  return lines.join("\n");
}

/** Parse a judge's reply. Accepts raw JSON or JSON inside a fenced block or prose. */
export function parseJudgeReply(text: string): { scores: Record<string, number>; fixes: string[]; notes?: string } | null {
  const candidates: string[] = [];
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1]);
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  candidates.push(text);
  for (const c of candidates) {
    try {
      const obj = JSON.parse(c.trim());
      if (obj && typeof obj === "object" && obj.scores && typeof obj.scores === "object") {
        const scores: Record<string, number> = {};
        for (const [k, v] of Object.entries(obj.scores)) {
          const n = typeof v === "number" ? v : Number(v);
          if (Number.isFinite(n)) scores[k] = n;
        }
        const fixes = Array.isArray(obj.fixes) ? obj.fixes.filter((f: unknown) => typeof f === "string") : [];
        return { scores, fixes, notes: typeof obj.notes === "string" ? obj.notes : undefined };
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}
