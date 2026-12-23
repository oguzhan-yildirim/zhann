import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Check, CircleStop, Crown, Download, Flag, GitCompareArrows, ImageOff, RotateCcw, Star, TrendingDown, UserRoundCheck, X, FileText, Activity, PauseCircle } from "lucide-react";
import type { NodeOf } from "../../shared/schema.js";
import type { RunState, Version } from "../../shared/run.js";
import { diffVersions } from "../../server/diff.js";
import type { ArtifactPreview, Bridge, ReplayResult, RunPayload } from "../bridge.js";
import { fmtScore, timeAgo } from "../meta.js";
import { CopyButton } from "./dialogs.js";
import { ScoreChart } from "./ScoreChart.js";

interface Props {
  bridge: Bridge;
  payload: RunPayload;
  onClose: () => void;
  onChanged: (p: RunPayload) => void;
  toast: (msg: string, error?: boolean) => void;
}

const STATUS_LABEL: Record<RunState["status"], string> = {
  running: "running",
  waiting_human: "waiting for you",
  passed: "passed",
  stopped: "stopped",
  stalled: "stalled",
  failed: "failed",
};

export function useArtifact(bridge: Bridge, runId: string) {
  const [cache, setCache] = useState<Record<string, ArtifactPreview | "loading" | "error">>({});
  const load = (version: number, index: number) => {
    const key = `${version}:${index}`;
    if (cache[key]) return;
    setCache((c) => ({ ...c, [key]: "loading" }));
    bridge
      .call<ArtifactPreview>("app_artifact", { runId, version, index })
      .then((a) => setCache((c) => ({ ...c, [key]: a })))
      .catch(() => setCache((c) => ({ ...c, [key]: "error" })));
  };
  return { cache, load };
}

function isImage(path: string) {
  return /\.(png|jpe?g|webp|gif|svg)$/i.test(path);
}

export function RunPanel({ bridge, payload, onClose, onChanged, toast }: Props) {
  const { run, flow } = payload;
  const [viewing, setViewing] = useState<number | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [decisionVersion, setDecisionVersion] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { cache, load } = useArtifact(bridge, run.id);

  const gate = flow.nodes.find((n) => n.type === "gate") as NodeOf<"gate"> | undefined;
  const judge = flow.nodes.find((n) => n.type === "judge") as NodeOf<"judge"> | undefined;
  const best = run.versions.find((v) => v.n === run.bestVersion);
  const cursorNode = run.cursor ? flow.nodes.find((n) => n.id === run.cursor) : undefined;
  const recent = useMemo(() => [...run.versions].reverse().slice(0, 24), [run.versions]);

  useEffect(() => {
    for (const v of recent.slice(0, 14)) {
      const idx = v.files.findIndex((f) => isImage(f.path));
      if (idx >= 0) load(v.n, idx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recent]);

  useEffect(() => {
    if (run.status === "waiting_human") setDecisionVersion((d) => d ?? run.bestVersion);
  }, [run.status, run.bestVersion]);

  const decide = async (decision: "approve" | "revise") => {
    if (!run.cursor) return;
    setBusy(true);
    try {
      await bridge.call("app_decide", { runId: run.id, nodeId: run.cursor, decision, version: decision === "approve" ? decisionVersion ?? undefined : undefined, note: note || undefined });
      const next = await bridge.call<RunPayload>("app_get_run", { runId: run.id });
      onChanged(next);
      setNote("");
      toast(decision === "approve" ? `Approved v${decisionVersion ?? run.bestVersion}` : "Sent back to the worker");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      await bridge.call("app_stop_run", { runId: run.id });
      onChanged(await bridge.call<RunPayload>("app_get_run", { runId: run.id }));
      toast("Run stopped. The best version is kept.");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
    } finally {
      setBusy(false);
    }
  };

  const exportReplay = async () => {
    setExporting(true);
    try {
      const res = await bridge.call<ReplayResult>("app_export_replay", { runId: run.id });
      if (res.html) {
        const blob = new Blob([res.html], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `zhann-replay-${run.id}.html`;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      }
      toast(`Exported ${res.path} · ${res.redactions} secret/PII scrubbed`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
    } finally {
      setExporting(false);
    }
  };

  const thumb = (v: Version) => {
    const idx = v.files.findIndex((f) => isImage(f.path));
    if (idx < 0) return null;
    const a = cache[`${v.n}:${idx}`];
    return a && typeof a === "object" && a.kind === "image" ? a.dataUrl : null;
  };

  const active = run.status === "running" || run.status === "waiting_human";

  return (
    <section className="runp">
      <header className="runp__head">
        <span className={`runp__status runp__status--${run.status}`}>
          {run.status === "running" ? <Activity size={12} /> : run.status === "waiting_human" ? <PauseCircle size={12} /> : run.status === "passed" ? <Check size={12} /> : <CircleStop size={12} />}
          {STATUS_LABEL[run.status]}
        </span>
        <span className="runp__title">{run.flowName}</span>
        <code className="runp__id">{run.id}</code>
        <div className="runp__stats">
          <span>
            iteration <b>{run.iteration}</b>
            {gate ? <> / {gate.data.maxIterations}</> : null}
          </span>
          <span>
            best <b>{best ? `v${best.n} · ${fmtScore(best.score)}` : "–"}</b>
          </span>
          {cursorNode && active && (
            <span>
              now at <b>{cursorNode.label || cursorNode.id}</b>
            </span>
          )}
          <span className="muted">updated {timeAgo(run.updatedAt)}</span>
        </div>
        <div className="runp__actions">
          {run.versions.length >= 2 && (
            <button
              type="button"
              className="ghostbtn ghostbtn--sm"
              onClick={() => setDiffOpen(true)}
              title="Compare any two versions side-by-side (zhann diff)"
            >
              <GitCompareArrows size={13} /> Diff
            </button>
          )}
          <button
            type="button"
            className="ghostbtn ghostbtn--sm"
            onClick={() => void exportReplay()}
            disabled={exporting}
            title="Export secret-redacted standalone HTML replay (Blackbox Engine)"
          >
            <Download size={13} /> {exporting ? "Exporting…" : "Replay HTML"}
          </button>
          {active && (
            <button type="button" className="ghostbtn ghostbtn--sm ghostbtn--danger" onClick={stop} disabled={busy}>
              <CircleStop size={13} /> Stop
            </button>
          )}
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close run panel">
            <X size={15} />
          </button>
        </div>
      </header>

      <div className="runp__body">
        <div className="runp__chart">
          <ScoreChart versions={run.versions} threshold={gate?.data.threshold} anchor={judge?.data.anchor?.score} selected={viewing} onSelect={setViewing} />
          <div className="runp__legend">
            <span className="lg lg--line">score</span>
            <span className="lg lg--best">best so far</span>
            <span className="lg lg--gate">gate</span>
            {judge?.data.anchor && <span className="lg lg--anchor">anchor</span>}
            <span className="lg lg--reg">regression</span>
            <span className="lg lg--plateau">plateau</span>
          </div>
        </div>

        <aside className="runp__side">
          {run.status === "waiting_human" ? (
            <div className="decide">
              <div className="decide__head">
                <UserRoundCheck size={16} />
                <b>{cursorNode?.label || "Human checkpoint"}</b>
              </div>
              <p>{cursorNode?.type === "human" ? (cursorNode as NodeOf<"human">).data.prompt : ""}</p>
              {run.pendingFeedback?.plateau && <p className="decide__why">The score stopped improving.</p>}
              {run.pendingFeedback?.disagreement && (
                <p className="decide__why">
                  Panel disagreed by {run.pendingFeedback.disagreement.spread} pts (limit {run.pendingFeedback.disagreement.limit}) — routed to human review.
                </p>
              )}
              {run.pendingFeedback?.hardFailures?.length ? (
                <p className="decide__why">
                  Hard gate missed: {run.pendingFeedback.hardFailures.map((h) => `${h.label} (${h.score} < ${h.minScore})`).join(", ")}.
                </p>
              ) : null}
              <div className="decide__row">
                <span className="field__label">Ship</span>
                <select className="input input--small" value={decisionVersion ?? ""} onChange={(e) => setDecisionVersion(Number(e.target.value))}>
                  {[...run.versions].reverse().map((v) => (
                    <option key={v.n} value={v.n}>
                      v{v.n} · {fmtScore(v.score)}
                      {v.n === run.bestVersion ? "  ★ best" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <input className="input input--small" placeholder="Note for the worker (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="decide__btns">
                <button type="button" className="btn btn--pass" disabled={busy} onClick={() => decide("approve")}>
                  <Check size={14} /> Approve v{decisionVersion ?? run.bestVersion}
                </button>
                <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => decide("revise")}>
                  <RotateCcw size={14} /> Send back
                </button>
              </div>
            </div>
          ) : run.outcome ? (
            <div className={`outcome outcome--${run.status}`}>
              <Flag size={14} />
              <span>{run.outcome}</span>
            </div>
          ) : null}
          <ol className="events">
            {[...run.events].reverse().slice(0, 60).map((e, i) => (
              <li key={i} className={`ev ev--${e.type.replace(".", "-")}`}>
                <span className="ev__dot" />
                <span className="ev__msg">{e.message}</span>
                <time>{timeAgo(e.at)}</time>
              </li>
            ))}
          </ol>
        </aside>
      </div>

      <div className="vstrip">
        {recent.map((v) => {
          const t = thumb(v);
          return (
            <button key={v.n} type="button" className={`vcard ${viewing === v.n ? "is-on" : ""} ${v.flags.includes("best") ? "is-best" : ""}`} onClick={() => setViewing(v.n)}>
              <div className="vcard__img">{t ? <img src={t} alt="" /> : v.files.some((f) => isImage(f.path)) ? <span className="vcard__ph" /> : <FileText size={18} />}</div>
              <div className="vcard__meta">
                <span>v{v.n}</span>
                <b className={typeof v.score === "number" && gate && v.score >= gate.data.threshold ? "is-pass" : ""}>{fmtScore(v.score)}</b>
              </div>
              <div className="vcard__flags">
                {v.flags.includes("best") && <Star size={11} />}
                {v.flags.includes("regression") && <TrendingDown size={11} />}
                {v.flags.includes("human-approved") && <Crown size={11} />}
              </div>
            </button>
          );
        })}
        {!recent.length && <span className="muted small">Versions appear here as the worker submits evidence.</span>}
      </div>

      {viewing !== null && (
        <VersionViewer
          version={run.versions.find((v) => v.n === viewing)!}
          judgeLabels={judge?.data.rubric.map((c) => [c.id, c.label] as const) ?? []}
          cache={cache}
          load={load}
          onClose={() => setViewing(null)}
          onApprove={run.status === "waiting_human" ? () => setDecisionVersion(viewing) : undefined}
        />
      )}
      {diffOpen && run.versions.length >= 2 && (
        <VersionDiffModal
          run={run}
          judgeLabels={judge?.data.rubric.map((c) => [c.id, c.label] as const) ?? []}
          onClose={() => setDiffOpen(false)}
        />
      )}
    </section>
  );
}

function fmtDelta(delta: number | null) {
  if (delta === null) return "—";
  return `${delta > 0 ? "+" : ""}${delta.toFixed(2)}`;
}

function VersionDiffModal({
  run,
  judgeLabels,
  onClose,
}: {
  run: RunState;
  judgeLabels: (readonly [string, string])[];
  onClose: () => void;
}) {
  const firstN = run.versions[0]?.n ?? 1;
  const lastN = run.bestVersion ?? run.versions[run.versions.length - 1]?.n ?? firstN;
  const [fromN, setFromN] = useState<number>(firstN);
  const [toN, setToN] = useState<number>(lastN === firstN && run.versions.length > 1 ? run.versions[run.versions.length - 1].n : lastN);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const diff = useMemo(() => diffVersions(run, `v${fromN}`, `v${toN}`), [run, fromN, toN]);
  const labelMap = useMemo(() => new Map(judgeLabels), [judgeLabels]);
  const cliCmd = `zhann diff ${run.id} v${fromN} v${toN}`;
  const deltaClass = diff.score.delta === null ? "" : diff.score.delta > 0 ? "is-pos" : diff.score.delta < 0 ? "is-neg" : "";

  return (
    <div className="modal" role="dialog" aria-modal onClick={onClose}>
      <div className="modal__card modal__card--wide vdiff" onClick={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <span className="modal__kind">VERSION DIFF · zhann_diff_versions</span>
            <h3>
              v{fromN} → v{toN}{" "}
              <small className={`vdiff__delta ${deltaClass}`}>
                {fmtScore(diff.score.from ?? undefined)} → {fmtScore(diff.score.to ?? undefined)} ({fmtDelta(diff.score.delta)})
              </small>
            </h3>
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close diff">
            <X size={16} />
          </button>
        </header>

        <div className="vdiff__bar">
          <label className="vdiff__pick">
            <span>From</span>
            <select className="input input--small" value={fromN} onChange={(e) => setFromN(Number(e.target.value))}>
              {run.versions.map((v) => (
                <option key={v.n} value={v.n}>
                  v{v.n} · {fmtScore(v.score)}
                  {v.n === run.bestVersion ? " ★" : ""}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="iconbtn"
            title="Swap versions"
            onClick={() => {
              setFromN(toN);
              setToN(fromN);
            }}
          >
            <ArrowLeftRight size={14} />
          </button>
          <label className="vdiff__pick">
            <span>To</span>
            <select className="input input--small" value={toN} onChange={(e) => setToN(Number(e.target.value))}>
              {run.versions.map((v) => (
                <option key={v.n} value={v.n}>
                  v{v.n} · {fmtScore(v.score)}
                  {v.n === run.bestVersion ? " ★" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="vdiff__cli">
            <code>{cliCmd}</code>
            <CopyButton text={cliCmd} label="Copy CLI" />
          </div>
        </div>

        <div className="vdiff__grid">
          <div className="vdiff__col">
            <h5>Rubric criteria</h5>
            <div className="vdiff__bars">
              {Object.entries(diff.criteria).map(([id, c]) => {
                const cls = c.delta === null ? "" : c.delta > 0 ? "is-pos" : c.delta < 0 ? "is-neg" : "";
                return (
                  <div key={id} className="vdiff__crit">
                    <div className="vdiff__crithead">
                      <span>{labelMap.get(id) ?? id}</span>
                      <span>
                        {c.from ?? "—"} → <b>{c.to ?? "—"}</b>{" "}
                        <em className={`vdiff__pill ${cls}`}>{fmtDelta(c.delta)}</em>
                      </span>
                    </div>
                    <div className="vdiff__track">
                      <span className="vdiff__fill vdiff__fill--from" style={{ width: `${Math.max(0, Math.min(100, (c.from ?? 0) * 10))}%` }} />
                      <span className={`vdiff__fill vdiff__fill--to ${cls}`} style={{ width: `${Math.max(0, Math.min(100, (c.to ?? 0) * 10))}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <h5>Blind panel deltas</h5>
            <table className="vtable">
              <thead>
                <tr>
                  <th>Judge</th>
                  <th>v{fromN}</th>
                  <th>v{toN}</th>
                  <th>Delta</th>
                </tr>
              </thead>
              <tbody>
                {diff.judges.map((j) => {
                  const cls = j.score.delta === null ? "" : j.score.delta > 0 ? "is-pos" : j.score.delta < 0 ? "is-neg" : "";
                  return (
                    <tr key={j.judge}>
                      <td>Judge {j.judge}</td>
                      <td>{j.score.from ?? "—"}</td>
                      <td><b>{j.score.to ?? "—"}</b></td>
                      <td><em className={`vdiff__pill ${cls}`}>{fmtDelta(j.score.delta)}</em></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="vdiff__col">
            <h5>Evidence files (SHA-256)</h5>
            <ul className="vdiff__files">
              {diff.files.map((f) => (
                <li key={f.path}>
                  <em className={`vdiff__st vdiff__st--${f.status}`}>{f.status}</em>
                  <code>{f.path}</code>
                  <span className="muted">
                    {f.fromSha256?.slice(0, 8) ?? "—"} → {f.toSha256?.slice(0, 8) ?? "—"}
                  </span>
                </li>
              ))}
            </ul>
            {diff.bestVersion !== null && (
              <div className="callout">
                <Star size={14} />
                <div>
                  <b>Best version kept: v{diff.bestVersion} ({diff.bestScore}/10)</b>
                  <span>Every version's evidence snapshot is hashed and restorable if a later revision regresses.</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function VersionViewer({
  version,
  judgeLabels,
  cache,
  load,
  onClose,
  onApprove,
}: {
  version: Version;
  judgeLabels: (readonly [string, string])[];
  cache: Record<string, ArtifactPreview | "loading" | "error">;
  load: (v: number, i: number) => void;
  onClose: () => void;
  onApprove?: () => void;
}) {
  useEffect(() => {
    version.files.forEach((_, i) => load(version.n, i));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version.n]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const fixes = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of version.verdicts) for (const f of v.fixes) if (!seen.has(f.toLowerCase())) (seen.add(f.toLowerCase()), out.push(f));
    return out;
  }, [version]);
  return (
    <div className="modal" role="dialog" aria-modal onClick={onClose}>
      <div className="modal__card modal__card--wide" onClick={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <span className="modal__kind">VERSION {version.n}</span>
            <h3>
              {fmtScore(version.score)} <small>/ 10</small>
            </h3>
          </div>
          <div className="modal__flags">
            {version.flags.map((f) => (
              <em key={f} className={`flag flag--${f}`}>
                {f}
              </em>
            ))}
          </div>
          {onApprove && (
            <button type="button" className="btn btn--pass" onClick={() => (onApprove(), onClose())}>
              <Check size={14} /> Pick this version
            </button>
          )}
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <div className="vview">
          <div className="vview__files">
            {version.files.map((f, i) => {
              const a = cache[`${version.n}:${i}`];
              return (
                <figure key={f.path} className="vfile">
                  {a && typeof a === "object" && a.kind === "image" ? (
                    <img src={a.dataUrl} alt={f.path} />
                  ) : a && typeof a === "object" && a.kind === "text" ? (
                    <pre>{a.text}</pre>
                  ) : a === "error" ? (
                    <div className="vfile__ph">
                      <ImageOff size={18} />
                    </div>
                  ) : (
                    <div className="vfile__ph vfile__ph--loading" />
                  )}
                  <figcaption>
                    <code>{f.path}</code>
                    <span className="muted">{f.sha256.slice(0, 10)}</span>
                  </figcaption>
                </figure>
              );
            })}
          </div>
          <div className="vview__side">
            {version.summary && (
              <div className="vview__block">
                <h5>Worker's note (never shown to judges)</h5>
                <p>{version.summary}</p>
              </div>
            )}
            {version.verdicts.length > 0 && (
              <div className="vview__block">
                <h5>Blind panel</h5>
                <table className="vtable">
                  <thead>
                    <tr>
                      <th />
                      {version.verdicts.map((v) => (
                        <th key={v.judge}>J{v.judge}</th>
                      ))}
                      <th>agg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {judgeLabels.map(([id, label]) => (
                      <tr key={id}>
                        <td>{label}</td>
                        {version.verdicts.map((v) => (
                          <td key={v.judge}>{fmtScore(v.scores[id])}</td>
                        ))}
                        <td>
                          <b>{fmtScore(version.criteria?.[id])}</b>
                        </td>
                      </tr>
                    ))}
                    <tr className="vtable__total">
                      <td>Total</td>
                      {version.verdicts.map((v) => (
                        <td key={v.judge}>{fmtScore(v.total)}</td>
                      ))}
                      <td>
                        <b>{fmtScore(version.score)}</b>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            {fixes.length > 0 && (
              <div className="vview__block">
                <h5>Fix list sent back</h5>
                <ol className="fixes">
                  {fixes.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
