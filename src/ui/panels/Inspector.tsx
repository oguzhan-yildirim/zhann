import { Anchor, ArrowRight, BookMarked, Copy, EyeOff, Info, Lock, MessageSquareQuote, Plug, Plus, Radar, Search, ShieldAlert, Trash2, TriangleAlert, CircleX, Workflow } from "lucide-react";
import type { Capability as Cap } from "../../core/compile.js";
import type { Issue, ValidationReport } from "../../core/validate.js";
import { CAPABILITIES, type ContextPolicy, type Flow, type FlowNode, type NodeOf, type Permissions, type Zone } from "../../shared/schema.js";
import type { SuiteStatus } from "../../shared/suite.js";
import type { SuiteTab } from "./SuiteDialog.js";
import type { Selection } from "../canvas/Canvas.js";
import { GateGauge } from "../canvas/nodes.js";
import { TYPE_META, ZONE_COLORS, uniqueId } from "../meta.js";
import { Field, NumberInput, Section, Segmented, Slider, TagInput, TextArea, TextInput, Toggle } from "./form.js";

interface Props {
  flow: Flow;
  selection: Selection;
  validation: ValidationReport;
  capabilities: Cap[];
  suite?: SuiteStatus | null;
  onChange: (updater: (f: Flow) => Flow) => void;
  onSelect: (s: Selection) => void;
  onFocus: (issue: Issue) => void;
  onOpenSuite?: (tab: SuiteTab, skillMode?: "local" | "github") => void;
}

export function Inspector(props: Props) {
  const { flow, selection } = props;
  if (selection?.kind === "node") {
    const node = flow.nodes.find((n) => n.id === selection.id);
    if (node) return <NodeInspector {...props} node={node} />;
  }
  if (selection?.kind === "edge") {
    const edge = flow.edges.find((e) => e.id === selection.id);
    if (edge) return <EdgeInspector {...props} edgeId={edge.id} />;
  }
  if (selection?.kind === "zone") {
    const zone = flow.zones.find((z) => z.id === selection.id);
    if (zone) return <ZoneInspector {...props} zone={zone} />;
  }
  return <FlowOverview {...props} />;
}

// ---------------------------------------------------------------- helpers

function patchNode<T extends FlowNode>(onChange: Props["onChange"], id: string, fn: (n: T) => T) {
  onChange((f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === id ? fn(n as T) : n)) }));
}

function IssueList({ issues, onFocus }: { issues: Issue[]; onFocus: (i: Issue) => void }) {
  if (!issues.length) return null;
  return (
    <ul className="issues">
      {issues.map((i, k) => (
        <li key={k} className={`issue issue--${i.severity}`}>
          <button type="button" onClick={() => onFocus(i)}>
            {i.severity === "error" ? <CircleX size={14} /> : i.severity === "warning" ? <TriangleAlert size={14} /> : <Info size={14} />}
            <span>
              {i.message}
              {i.hint && <em>{i.hint}</em>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Header({ color, icon, kind, title, actions }: { color: string; icon: React.ReactNode; kind: string; title: string; actions?: React.ReactNode }) {
  return (
    <header className="insp__head" style={{ ["--accent" as string]: color }}>
      <span className="insp__icon">{icon}</span>
      <div className="insp__titles">
        <span className="insp__kind">{kind}</span>
        <span className="insp__title">{title}</span>
      </div>
      <div className="insp__actions">{actions}</div>
    </header>
  );
}

// ---------------------------------------------------------------- flow overview

function FlowOverview({ flow, validation, capabilities, onChange, onFocus }: Props) {
  const s = validation.stats;
  return (
    <div className="insp">
      <Header color="var(--brand)" icon={<Workflow size={16} />} kind="FLOW" title={flow.name} />
      <div className="insp__scroll">
        <Section title="Flow">
          <Field label="Name">
            <TextInput value={flow.name} onChange={(v) => onChange((f) => ({ ...f, name: v || "Untitled" }))} />
          </Field>
          <Field label="Description">
            <TextArea value={flow.description} onChange={(v) => onChange((f) => ({ ...f, description: v }))} placeholder="What this flow is for" />
          </Field>
          <div className="statgrid">
            <div>
              <b>{s.agents}</b>
              <span>agents</span>
            </div>
            <div>
              <b>
                {s.blindJudges}/{s.judges}
              </b>
              <span>blind judges</span>
            </div>
            <div>
              <b>{s.gates}</b>
              <span>gates</span>
            </div>
            <div>
              <b>{s.zones}</b>
              <span>bubbles</span>
            </div>
          </div>
        </Section>
        <Section
          title="Checks"
          aside={
            <span className={`pill ${validation.ok ? "pill--ok" : "pill--err"}`}>
              {validation.ok ? "runnable" : `${validation.errors} error${validation.errors > 1 ? "s" : ""}`}
            </span>
          }
        >
          {validation.issues.length ? <IssueList issues={validation.issues} onFocus={onFocus} /> : <p className="muted">No issues. Every judge is blind and every loop is guarded.</p>}
        </Section>
        <Section title="Where it runs">
          <table className="captable">
            <thead>
              <tr>
                <th />
                <th title="Isolated sub-agents for blind judges">Blind judges</th>
                <th title="Per-agent tool limits">Agent tools</th>
                <th>Canvas</th>
              </tr>
            </thead>
            <tbody>
              {capabilities.map((c) => (
                <tr key={c.target} title={c.summary}>
                  <td>{c.name}</td>
                  <td>
                    <span className={`cap cap--${c.subagents}`}>{c.subagents === "native" ? "native" : "runner"}</span>
                  </td>
                  <td>
                    <span className={`cap cap--${c.agentTools}`}>{c.agentTools}</span>
                  </td>
                  <td>
                    <span className={`cap cap--${c.canvas}`}>{c.canvas === "inline" ? "in app" : "browser"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">"runner" means zhann runs each judge in its own process through ZHANN_JUDGE_CMD, so it stays blind on hosts without isolated sub-agents.</p>
        </Section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- nodes

function NodeInspector({ flow, node, validation, suite, onChange, onSelect, onFocus, onOpenSuite }: Props & { node: FlowNode }) {
  const meta = TYPE_META[node.type];
  const Icon = meta.icon;
  const nodeIssues = validation.issues.filter((i) => i.nodeId === node.id);
  const duplicate = () => {
    const taken = new Set(flow.nodes.map((n) => n.id));
    const id = uniqueId(`${node.id}-copy`, taken);
    onChange((f) => ({ ...f, nodes: [...f.nodes, { ...structuredClone(node), id, label: `${node.label} copy`, position: { x: node.position.x + 40, y: node.position.y + 40 } }] }));
    onSelect({ kind: "node", id });
  };
  const remove = () => {
    onChange((f) => ({ ...f, nodes: f.nodes.filter((n) => n.id !== node.id), edges: f.edges.filter((e) => e.source !== node.id && e.target !== node.id) }));
    onSelect(null);
  };
  return (
    <div className="insp">
      <Header
        color={meta.color}
        icon={<Icon size={16} />}
        kind={meta.kind}
        title={node.label || node.id}
        actions={
          <>
            <button type="button" className="iconbtn" title="Duplicate" onClick={duplicate}>
              <Copy size={14} />
            </button>
            <button type="button" className="iconbtn iconbtn--danger" title="Delete" onClick={remove}>
              <Trash2 size={14} />
            </button>
          </>
        }
      />
      <div className="insp__scroll">
        <p className="insp__blurb">{meta.blurb}</p>
        <IssueList issues={nodeIssues} onFocus={onFocus} />
        <Section title="Basics">
          <Field label="Label">
            <TextInput value={node.label} onChange={(v) => patchNode(onChange, node.id, (n) => ({ ...n, label: v }))} />
          </Field>
          <Field label="Id" hint="Used in packets and generated file names.">
            <code className="idbox">{node.id}</code>
          </Field>
          {(node.type === "agent" || node.type === "human") && (
            <Field label="Bubble" hint={node.type === "agent" ? "Agents get the permissions of their bubble. Drag a node into a bubble to move it." : undefined}>
              <select className="input" value={node.zone ?? ""} onChange={(e) => patchNode(onChange, node.id, (n) => ({ ...n, zone: e.target.value || undefined }))}>
                <option value="">No bubble (read-only)</option>
                {flow.zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </Section>
        {node.type === "brief" && <BriefForm node={node as NodeOf<"brief">} onChange={onChange} />}
        {node.type === "agent" && <AgentForm node={node as NodeOf<"agent">} suite={suite} onChange={onChange} onOpenSuite={onOpenSuite} />}
        {node.type === "artifact" && <ArtifactForm node={node as NodeOf<"artifact">} onChange={onChange} />}
        {node.type === "judge" && <JudgeForm node={node as NodeOf<"judge">} onChange={onChange} />}
        {node.type === "gate" && <GateForm node={node as NodeOf<"gate">} onChange={onChange} />}
        {node.type === "human" && (
          <Section title="Checkpoint">
            <Field label="Question for the human">
              <TextArea value={(node as NodeOf<"human">).data.prompt} onChange={(v) => patchNode<NodeOf<"human">>(onChange, node.id, (n) => ({ ...n, data: { ...n.data, prompt: v } }))} />
            </Field>
            <p className="muted small">
              <Lock size={11} /> Only a person can clear this, in the Studio run panel or with <code>zhann approve</code>. Agents cannot call it.
            </p>
          </Section>
        )}
      </div>
    </div>
  );
}

function BriefForm({ node, onChange }: { node: NodeOf<"brief">; onChange: Props["onChange"] }) {
  const set = (data: Partial<NodeOf<"brief">["data"]>) => patchNode<NodeOf<"brief">>(onChange, node.id, (n) => ({ ...n, data: { ...n.data, ...data } }));
  return (
    <Section title="Brief">
      <Field label="Goal" hint="Agents and judges both read this. Judges never see anything else from the conversation.">
        <TextArea rows={4} value={node.data.goal} onChange={(v) => set({ goal: v })} placeholder="What does done look like?" />
      </Field>
      <Field label="References">
        <div className="rows">
          {node.data.references.map((r, i) => (
            <div key={i} className="row">
              <TextInput value={r.label} placeholder="Label" onChange={(v) => set({ references: node.data.references.map((x, k) => (k === i ? { ...x, label: v } : x)) })} />
              <TextInput mono value={r.path ?? r.url ?? ""} placeholder="path or URL" onChange={(v) => set({ references: node.data.references.map((x, k) => (k === i ? { ...x, path: /^https?:/.test(v) ? undefined : v, url: /^https?:/.test(v) ? v : undefined } : x)) })} />
              <button type="button" className="iconbtn" onClick={() => set({ references: node.data.references.filter((_, k) => k !== i) })} aria-label="remove reference">
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          <button type="button" className="ghostbtn" onClick={() => set({ references: [...node.data.references, { label: "", path: "", kind: "any" }] })}>
            <Plus size={13} /> Add reference
          </button>
        </div>
      </Field>
    </Section>
  );
}

function AgentForm({
  node,
  suite,
  onChange,
  onOpenSuite,
}: {
  node: NodeOf<"agent">;
  suite?: SuiteStatus | null;
  onChange: Props["onChange"];
  onOpenSuite?: Props["onOpenSuite"];
}) {
  const set = (data: Partial<NodeOf<"agent">["data"]>) => patchNode<NodeOf<"agent">>(onChange, node.id, (n) => ({ ...n, data: { ...n.data, ...data } }));
  const skillByName = new Map((suite?.skills ?? []).map((s) => [s.name.toLowerCase(), s]));
  const availableSkills = (suite?.skills ?? []).filter((s) => !node.data.skills.some((a) => a.toLowerCase() === s.name.toLowerCase()));
  return (
    <>
      <Section title="Agent">
        <Field label="Role">
          <TextInput value={node.data.role} onChange={(v) => set({ role: v })} />
        </Field>
        <Field label="Instructions">
          <TextArea rows={5} value={node.data.instructions} onChange={(v) => set({ instructions: v })} placeholder="How this agent should work, and what it must produce" />
        </Field>
        <Field label="Model">
          <Segmented
            value={node.data.model}
            onChange={(v) => set({ model: v })}
            options={[
              { value: "inherit", label: "Inherit" },
              { value: "fast", label: "Fast" },
              { value: "strong", label: "Strong" },
            ]}
          />
        </Field>
        <Field label="Capabilities" hint="What the agent intends to use. Its bubble decides what it may use.">
          <div className="checks">
            {CAPABILITIES.map((c) => (
              <Toggle key={c} label={c} checked={node.data.capabilities.includes(c)} onChange={(on) => set({ capabilities: on ? [...node.data.capabilities, c] : node.data.capabilities.filter((x) => x !== c) })} />
            ))}
          </div>
        </Field>
        <Field label="MCP servers" hint="By server name, e.g. blender, figma.">
          <TagInput values={node.data.mcpServers} onChange={(v) => set({ mcpServers: v })} placeholder="blender" />
        </Field>
      </Section>

      <Section
        title="Skills · Skill Doctor"
        aside={
          onOpenSuite && (
            <button type="button" className="ghostbtn ghostbtn--sm" onClick={() => onOpenSuite("skills", "github")}>
              <Search size={11} /> Find on GitHub
            </button>
          )
        }
      >
        <Field label="Attached SKILL.md skills" hint="Compiled into this agent's system prompt and checked for hygiene issues.">
          <TagInput values={node.data.skills} onChange={(v) => set({ skills: v })} placeholder="blender-core" />
        </Field>
        {node.data.skills.length > 0 && suite && (
          <div className="suite-mini">
            {node.data.skills.map((name) => {
              const info = skillByName.get(name.toLowerCase());
              return (
                <div key={name} className="suite-mini__row">
                  <BookMarked size={12} />
                  <span>{name}</span>
                  {!info ? (
                    <em className="flag flag--plateau">not installed locally</em>
                  ) : info.issues.length ? (
                    <em className="flag flag--plateau" title={info.issues.map((i) => i.message).join("\n")}>
                      {info.issues.length} finding
                    </em>
                  ) : (
                    <em className="flag flag--best">~{info.estimatedTokens}t · clean</em>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {availableSkills.length > 0 && (
          <select
            className="input input--small"
            value=""
            onChange={(e) => {
              const val = e.target.value;
              if (val && !node.data.skills.includes(val)) set({ skills: [...node.data.skills, val] });
            }}
          >
            <option value="">+ Attach an installed local skill ({availableSkills.length})…</option>
            {availableSkills.slice(0, 60).map((s) => (
              <option key={s.path} value={s.name}>
                {s.name} ({s.scopeLabel} · ~{s.estimatedTokens}t{s.issues.length ? ` · ${s.issues.length}⚠` : ""})
              </option>
            ))}
          </select>
        )}
      </Section>
    </>
  );
}

function ArtifactForm({ node, onChange }: { node: NodeOf<"artifact">; onChange: Props["onChange"] }) {
  const set = (data: Partial<NodeOf<"artifact">["data"]>) => patchNode<NodeOf<"artifact">>(onChange, node.id, (n) => ({ ...n, data: { ...n.data, ...data } }));
  return (
    <Section title="Evidence">
      <Field label="File patterns" hint="Relative to the project. The conductor hashes every match and rejects unchanged evidence.">
        <TagInput mono values={node.data.paths} onChange={(v) => set({ paths: v.length ? v : node.data.paths })} placeholder="renders/current/*.png" />
      </Field>
      <div className="grid2">
        <Field label="Minimum files">
          <NumberInput value={node.data.minFiles} min={1} max={500} onChange={(v) => set({ minFiles: v })} />
        </Field>
        <Field label="Kind">
          <select className="input" value={node.data.kind} onChange={(e) => set({ kind: e.target.value as NodeOf<"artifact">["data"]["kind"] })}>
            {["image", "model", "code", "text", "any"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="What judges are looking at">
        <TextArea value={node.data.evidence} onChange={(v) => set({ evidence: v })} placeholder="Four renders from fixed cameras: hero, top, side, close-up" />
      </Field>
      <Toggle checked={node.data.snapshot} onChange={(v) => set({ snapshot: v })} label="Snapshot every version" />
    </Section>
  );
}

function JudgeForm({ node, onChange }: { node: NodeOf<"judge">; onChange: Props["onChange"] }) {
  const d = node.data;
  const set = (data: Partial<NodeOf<"judge">["data"]>) => patchNode<NodeOf<"judge">>(onChange, node.id, (n) => ({ ...n, data: { ...n.data, ...data } }));
  const total = d.rubric.reduce((a, c) => a + c.weight, 0) || 1;
  return (
    <>
      <Section title="Blindness">
        <div className="callout callout--judge">
          <EyeOff size={15} />
          <div>
            <b>This judge never sees the conversation.</b>
            <span>It receives the brief, the evidence files, the anchor, the canon and the rubric. Nothing about how the work was made, or how many attempts it took.</span>
          </div>
        </div>
        <Field label="Persona">
          <TextArea value={d.persona} onChange={(v) => set({ persona: v })} />
        </Field>
      </Section>
      <Section title="Panel">
        <div className="grid2 grid2--panel">
          <Field label="Judges" hint="Odd numbers make a clean median.">
            <NumberInput value={d.panel} min={1} max={7} onChange={(v) => set({ panel: v })} />
          </Field>
          <Field label="Combine by">
            <Segmented
              value={d.aggregate}
              onChange={(v) => set({ aggregate: v })}
              options={[
                { value: "median", label: "Median" },
                { value: "mean", label: "Mean" },
                { value: "min", label: "Min" },
              ]}
            />
          </Field>
        </div>
        <Field label="Disagreement alarm" hint="Flag the version when judges are further apart than this.">
          <Slider value={d.disagreement} min={0.5} max={5} step={0.1} onChange={(v) => set({ disagreement: v })} format={(v) => `${v.toFixed(1)} pts`} />
        </Field>
        <Field label="Mode">
          <Segmented
            value={d.mode}
            onChange={(v) => set({ mode: v })}
            options={[
              { value: "single", label: "One piece", title: "Judge one version" },
              { value: "series", label: "Whole batch", title: "Judge a batch and hunt for copy-paste templates" },
            ]}
          />
        </Field>
      </Section>
      <Section
        title="Rubric"
        aside={
          <button
            type="button"
            className="ghostbtn ghostbtn--sm"
            onClick={() => set({ rubric: [...d.rubric, { id: uniqueId("criterion", new Set(d.rubric.map((c) => c.id))), label: "New criterion", weight: 1, description: "" }] })}
          >
            <Plus size={12} /> Add
          </button>
        }
      >
        <div className="rubricbar rubricbar--lg">
          {d.rubric.map((c, i) => (
            <span key={c.id} style={{ flexGrow: c.weight / total, ["--i" as string]: i }} title={`${c.label}: ${Math.round((c.weight / total) * 100)}%`} />
          ))}
        </div>
        <div className="crit-list">
          {d.rubric.map((c, i) => (
            <div key={c.id} className="crit" style={{ ["--i" as string]: i }}>
              <div className="crit__top">
                <span className="crit__swatch" />
                <input className="input input--bare" value={c.label} onChange={(e) => set({ rubric: d.rubric.map((x) => (x.id === c.id ? { ...x, label: e.target.value } : x)) })} />
                <span className="crit__pct">{Math.round((c.weight / total) * 100)}%</span>
                <button type="button" className="iconbtn" disabled={d.rubric.length <= 1} onClick={() => set({ rubric: d.rubric.filter((x) => x.id !== c.id) })} aria-label="remove criterion">
                  <Trash2 size={13} />
                </button>
              </div>
              <Slider value={c.weight} min={0} max={5} step={0.5} onChange={(v) => set({ rubric: d.rubric.map((x) => (x.id === c.id ? { ...x, weight: v } : x)) })} format={(v) => `×${v}`} />
              <div className="crit__floor">
                <Toggle
                  checked={typeof c.minScore === "number"}
                  onChange={(on) => set({ rubric: d.rubric.map((x) => (x.id === c.id ? { ...x, minScore: on ? 7 : undefined } : x)) })}
                  label="Hard gate floor"
                />
                {typeof c.minScore === "number" && (
                  <NumberInput
                    value={c.minScore}
                    min={0}
                    max={10}
                    step={0.5}
                    onChange={(v) => set({ rubric: d.rubric.map((x) => (x.id === c.id ? { ...x, minScore: v } : x)) })}
                  />
                )}
              </div>
              <input
                className="input input--small"
                placeholder="What a judge should look for"
                value={c.description}
                onChange={(e) => set({ rubric: d.rubric.map((x) => (x.id === c.id ? { ...x, description: e.target.value } : x)) })}
              />
            </div>
          ))}
        </div>
      </Section>
      <Section title="Calibration anchor" aside={<Anchor size={13} className="muted" />}>
        {d.anchor ? (
          <>
            <Field label="Reference piece">
              <TextInput value={d.anchor.label} onChange={(v) => set({ anchor: { ...d.anchor!, label: v } })} />
            </Field>
            <Field label="Its score on this rubric">
              <Slider value={d.anchor.score} min={0} max={10} step={0.1} onChange={(v) => set({ anchor: { ...d.anchor!, score: v } })} format={(v) => v.toFixed(1)} />
            </Field>
            <Field label="Reference files">
              <TagInput mono values={d.anchor.references.map((r) => r.path ?? r.url ?? "")} onChange={(v) => set({ anchor: { ...d.anchor!, references: v.map((p) => ({ label: "", path: p, kind: "any" as const })) } })} placeholder="benchmark/*.png" />
            </Field>
            <button type="button" className="ghostbtn ghostbtn--danger" onClick={() => set({ anchor: undefined })}>
              Remove anchor
            </button>
          </>
        ) : (
          <>
            <p className="muted small">Give judges a ruler: one piece with a known score. Without it, scores drift from run to run.</p>
            <button type="button" className="ghostbtn" onClick={() => set({ anchor: { label: "Approved benchmark", score: 8.8, references: [], note: "" } })}>
              <Plus size={13} /> Add anchor
            </button>
          </>
        )}
      </Section>
      <Section title="Canon">
        <p className="muted small">Deliberate constraints. Judges score how well these are executed, never their existence.</p>
        <TagInput values={d.canon} onChange={(v) => set({ canon: v })} placeholder="Three flush rings around a central pillar" />
      </Section>
    </>
  );
}

function GateForm({ node, onChange }: { node: NodeOf<"gate">; onChange: Props["onChange"] }) {
  const d = node.data;
  const set = (data: Partial<NodeOf<"gate">["data"]>) => patchNode<NodeOf<"gate">>(onChange, node.id, (n) => ({ ...n, data: { ...n.data, ...data } }));
  return (
    <>
      <Section title="Threshold">
        <div className="gatehero">
          <GateGauge threshold={d.threshold} size={150} />
        </div>
        <Slider value={d.threshold} min={0} max={10} step={0.1} onChange={(v) => set({ threshold: v })} format={(v) => `${v.toFixed(1)} / 10`} />
      </Section>
      <Section title="Loop control">
        <div className="grid2">
          <Field label="Max iterations">
            <NumberInput value={d.maxIterations} min={1} max={500} onChange={(v) => set({ maxIterations: v })} />
          </Field>
          <Field label="Regression drop">
            <NumberInput value={d.regressionDelta} min={0} max={10} step={0.1} onChange={(v) => set({ regressionDelta: v })} />
          </Field>
          <Field label="Plateau window" hint="iterations">
            <NumberInput value={d.plateauWindow} min={2} max={100} onChange={(v) => set({ plateauWindow: v })} />
          </Field>
          <Field label="Minimum gain" hint="points">
            <NumberInput value={d.plateauEpsilon} min={0} max={5} step={0.1} onChange={(v) => set({ plateauEpsilon: v })} />
          </Field>
        </div>
        <p className="muted small">
          If the best score gains less than {d.plateauEpsilon} over {d.plateauWindow} iterations, the gate escalates instead of grinding on. A drop of more than {d.regressionDelta} versus the best version is
          flagged as a regression and the worker is told which version to restart from.
        </p>
        <Toggle checked={d.keepBest} onChange={(v) => set({ keepBest: v })} label="Always keep the best version" />
        <Toggle
          checked={d.escalateOnDisagreement}
          onChange={(v) => set({ escalateOnDisagreement: v })}
          label="Escalate wide panel disagreement to Human"
        />
      </Section>
      <Section title="Outputs">
        <ul className="portlist">
          <li className="tone-pass">
            <b>pass</b> score ≥ {d.threshold.toFixed(1)} and all hard gates met. Unwired means the run ends successfully.
          </li>
          <li className="tone-retry">
            <b>retry</b> back to the worker with the merged fix list.
          </li>
          <li className="tone-escalate">
            <b>escalate</b> plateau, iteration limit{d.escalateOnDisagreement ? ", or panel disagreement" : ""}. Wire it to a Human.
          </li>
        </ul>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- edges

const CONTEXT_INFO: Record<ContextPolicy, { title: string; body: string; icon: React.ReactNode }> = {
  full: { title: "Full context", body: "The next node continues with everything upstream knew.", icon: <ArrowRight size={14} /> },
  artifact: { title: "Evidence only", body: "Only the evidence files cross this wire. This is what keeps a judge blind.", icon: <EyeOff size={14} /> },
  verdict: { title: "Verdict only", body: "Scores and the fix list cross this wire, not the judges' reasoning or transcripts.", icon: <MessageSquareQuote size={14} /> },
};

function EdgeInspector({ flow, edgeId, validation, onChange, onSelect, onFocus }: Props & { edgeId: string }) {
  const edge = flow.edges.find((e) => e.id === edgeId)!;
  const s = flow.nodes.find((n) => n.id === edge.source);
  const t = flow.nodes.find((n) => n.id === edge.target);
  const issues = validation.issues.filter((i) => i.edgeId === edge.id);
  const locked = t?.type === "judge";
  return (
    <div className="insp">
      <Header
        color="var(--wire)"
        icon={CONTEXT_INFO[edge.context].icon}
        kind={`WIRE · ${edge.port.toUpperCase()}`}
        title={`${s?.label || edge.source} → ${t?.label || edge.target}`}
        actions={
          <button
            type="button"
            className="iconbtn iconbtn--danger"
            title="Delete wire"
            onClick={() => {
              onChange((f) => ({ ...f, edges: f.edges.filter((e) => e.id !== edge.id) }));
              onSelect(null);
            }}
          >
            <Trash2 size={14} />
          </button>
        }
      />
      <div className="insp__scroll">
        <IssueList issues={issues} onFocus={onFocus} />
        <Section title="What crosses this wire">
          <div className="ctxpick">
            {(Object.keys(CONTEXT_INFO) as ContextPolicy[]).map((c) => (
              <button
                key={c}
                type="button"
                disabled={locked && c !== "artifact"}
                className={`ctxopt ctxopt--${c} ${edge.context === c ? "is-on" : ""}`}
                onClick={() => onChange((f) => ({ ...f, edges: f.edges.map((e) => (e.id === edge.id ? { ...e, context: c } : e)) }))}
              >
                <span className="ctxopt__icon">{CONTEXT_INFO[c].icon}</span>
                <span className="ctxopt__text">
                  <b>{CONTEXT_INFO[c].title}</b>
                  <span>{CONTEXT_INFO[c].body}</span>
                </span>
              </button>
            ))}
          </div>
          {locked && (
            <p className="muted small">
              <ShieldAlert size={11} /> Wires into a judge are locked to evidence only.
            </p>
          )}
        </Section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- zones

function ZoneInspector({ flow, zone, validation, suite, onChange, onSelect, onFocus, onOpenSuite }: Props & { zone: Zone }) {
  const p = zone.permissions;
  const set = (patch: Partial<Zone>) => onChange((f) => ({ ...f, zones: f.zones.map((z) => (z.id === zone.id ? { ...z, ...patch } : z)) }));
  const setP = (patch: Partial<Permissions>) => set({ permissions: { ...p, ...patch } });
  const members = flow.nodes.filter((n) => n.zone === zone.id);
  const issues = validation.issues.filter((i) => i.zoneId === zone.id);
  return (
    <div className="insp">
      <Header
        color={zone.color}
        icon={<span className="zdot" style={{ background: zone.color }} />}
        kind="PERMISSION BUBBLE"
        title={zone.label}
        actions={
          <button
            type="button"
            className="iconbtn iconbtn--danger"
            title="Delete bubble (agents stay, lose permissions)"
            onClick={() => {
              onChange((f) => ({ ...f, zones: f.zones.filter((z) => z.id !== zone.id), nodes: f.nodes.map((n) => (n.zone === zone.id ? { ...n, zone: undefined } : n)) }));
              onSelect(null);
            }}
          >
            <Trash2 size={14} />
          </button>
        }
      />
      <div className="insp__scroll">
        <IssueList issues={issues} onFocus={onFocus} />
        <Section title="Bubble">
          <Field label="Name">
            <TextInput value={zone.label} onChange={(v) => set({ label: v || "Bubble" })} />
          </Field>
          <Field label="Colour">
            <div className="swatches">
              {ZONE_COLORS.map((c) => (
                <button key={c} type="button" className={`swatch ${zone.color === c ? "is-on" : ""}`} style={{ background: c }} onClick={() => set({ color: c })} aria-label={c} />
              ))}
            </div>
          </Field>
          <Field label="Members" hint="Drag nodes in and out of the bubble on the canvas.">
            <div className="members">
              {members.length ? members.map((m) => (
                <button key={m.id} type="button" className="member" onClick={() => onSelect({ kind: "node", id: m.id })}>
                  {m.label || m.id}
                </button>
              )) : <span className="muted small">Empty</span>}
            </div>
          </Field>
        </Section>
        <Section title="Files">
          <Field label="May write" hint="Glob patterns. Empty means read-only.">
            <TagInput mono values={p.write} onChange={(v) => setP({ write: v })} placeholder="assets/**" />
          </Field>
        </Section>
        <Section title="Shell">
          <Segmented value={p.shell} onChange={(v) => setP({ shell: v })} options={[{ value: "none", label: "None" }, { value: "allowlist", label: "Allowlist" }, { value: "any", label: "Any" }]} />
          {p.shell === "allowlist" && <TagInput mono values={p.shellAllow} onChange={(v) => setP({ shellAllow: v })} placeholder="npm test" />}
        </Section>
        <Section title="Network">
          <Segmented value={p.network} onChange={(v) => setP({ network: v })} options={[{ value: "none", label: "None" }, { value: "allowlist", label: "Allowlist" }, { value: "any", label: "Any" }]} />
          {p.network === "allowlist" && <TagInput mono values={p.networkAllow} onChange={(v) => setP({ networkAllow: v })} placeholder="docs.example.com" />}
        </Section>
        <Section title="Git">
          <Segmented value={p.git} onChange={(v) => setP({ git: v })} options={[{ value: "none", label: "None" }, { value: "commit", label: "Commit" }, { value: "push", label: "Push" }]} />
        </Section>
        <Section
          title="MCP servers · X-Ray"
          aside={
            onOpenSuite && (
              <button type="button" className="ghostbtn ghostbtn--sm" onClick={() => onOpenSuite("xray")}>
                <Radar size={11} /> X-Ray
              </button>
            )
          }
        >
          <TagInput values={p.mcpServers} onChange={(v) => setP({ mcpServers: v })} placeholder="blender, or * for all" />
          {suite && suite.mcpServers.length > 0 && (
            <div className="xray-picks">
              <span className="field__hint">Discovered locally (click to toggle):</span>
              <div className="xray-picks__grid">
                {suite.mcpServers.map((s) => {
                  const on = p.mcpServers.includes(s.name);
                  const bad = s.warnings.length > 0 || (s.xray?.alerts ?? 0) > 0;
                  return (
                    <button
                      key={s.name}
                      type="button"
                      className={`xpick ${on ? "is-on" : ""} ${bad ? "is-warn" : ""}`}
                      title={`${s.name} [${s.hosts.join(", ")}]${s.xray ? ` · ${s.xray.estimatedTokens} tok (${s.xray.toolCount} tools)` : ""}`}
                      onClick={() =>
                        setP({
                          mcpServers: on ? p.mcpServers.filter((x) => x !== s.name) : [...p.mcpServers, s.name],
                        })
                      }
                    >
                      <Plug size={10} />
                      <span>{s.name}</span>
                      {s.xray && <em>{s.xray.estimatedTokens >= 1000 ? `${(s.xray.estimatedTokens / 1000).toFixed(1)}k` : s.xray.estimatedTokens}t</em>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
