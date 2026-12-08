import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Blocks,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ExternalLink,
  Film,
  Layers,
  LoaderCircle,
  Plug,
  Radar,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Stethoscope,
  X,
} from "lucide-react";
import type { Flow, NodeOf } from "../../shared/schema.js";
import type { SuiteToolId } from "../../shared/suite.js";
import type { Bridge, RemoteSkillHit, SuiteStatus } from "../bridge.js";
import { CopyButton } from "./dialogs.js";

export type SuiteTab = "overview" | "xray" | "skills" | "switchboard";

interface Props {
  bridge: Bridge;
  suite: SuiteStatus;
  flow: Flow | null;
  initialTab?: SuiteTab;
  initialSkillMode?: "local" | "github";
  onRefresh: () => Promise<void>;
  onAttachSkill?: (skillName: string) => void;
  onAllowServer?: (serverName: string) => void;
  onClose: () => void;
  toast: (msg: string, error?: boolean) => void;
}

const TOOL_META: Record<SuiteToolId, { icon: React.ReactNode; color: string; tab?: SuiteTab }> = {
  zhann: { icon: <Blocks size={17} />, color: "#b48cff" },
  "mcp-xray": { icon: <Radar size={17} />, color: "#38bdf8", tab: "xray" },
  "skill-doctor": { icon: <Stethoscope size={17} />, color: "#34d399", tab: "skills" },
  "find-my-skill": { icon: <Search size={17} />, color: "#e8743b", tab: "skills" },
  "mcp-switchboard": { icon: <SlidersHorizontal size={17} />, color: "#f59e0b", tab: "switchboard" },
  "agent-blackbox": { icon: <Film size={17} />, color: "#ff6b8b" },
};

export function SuiteDialog({
  bridge,
  suite,
  flow,
  initialTab = "overview",
  initialSkillMode = "local",
  onRefresh,
  onAttachSkill,
  onAllowServer,
  onClose,
  toast,
}: Props) {
  const [tab, setTab] = useState<SuiteTab>(initialTab);
  const [skillMode, setSkillMode] = useState<"local" | "github">(initialSkillMode);
  const [filter, setFilter] = useState("");
  const [ghQuery, setGhQuery] = useState("");
  const [ghHits, setGhHits] = useState<RemoteSkillHit[]>([]);
  const [ghBusy, setGhBusy] = useState(false);
  const [ghError, setGhError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const flowServers = useMemo(() => {
    const s = new Set<string>();
    if (!flow) return s;
    for (const z of flow.zones) for (const m of z.permissions.mcpServers) s.add(m.toLowerCase());
    for (const n of flow.nodes) if (n.type === "agent") for (const m of (n as NodeOf<"agent">).data.mcpServers) s.add(m.toLowerCase());
    return s;
  }, [flow]);

  const flowSkills = useMemo(() => {
    const s = new Set<string>();
    if (!flow) return s;
    for (const n of flow.nodes) if (n.type === "agent") for (const sk of (n as NodeOf<"agent">).data.skills) s.add(sk.toLowerCase());
    return s;
  }, [flow]);

  const filteredSkills = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return suite.skills;
    return suite.skills.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.scopeLabel.toLowerCase().includes(q));
  }, [suite.skills, filter]);

  const doRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
      toast("Suite status refreshed");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
    } finally {
      setRefreshing(false);
    }
  };

  const doGithubSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ghQuery.trim()) return;
    setGhBusy(true);
    setGhError(null);
    try {
      const res = await bridge.call<{ hits: RemoteSkillHit[] }>("app_search_skills", { query: ghQuery.trim(), limit: 10 });
      setGhHits(res.hits ?? []);
    } catch (err) {
      setGhError(err instanceof Error ? err.message : String(err));
    } finally {
      setGhBusy(false);
    }
  };

  return (
    <div className="modal" role="dialog" aria-modal onClick={onClose}>
      <div className="modal__card modal__card--wide suite" onClick={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <span className="modal__kind">ZHANN SUITE CONTROL PLANE</span>
            <h3>
              {suite.summary.installedTools}/{suite.summary.totalTools} tools integrated
            </h3>
          </div>
          <button type="button" className="ghostbtn ghostbtn--sm" onClick={() => void doRefresh()} disabled={refreshing}>
            <RefreshCw size={12} className={refreshing ? "spin" : ""} /> Rescan
          </button>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>

        <nav className="tabs">
          <button type="button" className={`tab ${tab === "overview" ? "is-on" : ""}`} onClick={() => setTab("overview")}>
            Overview
          </button>
          <button type="button" className={`tab ${tab === "xray" ? "is-on" : ""}`} onClick={() => setTab("xray")}>
            MCP X-Ray <span className="tab__cnt">{suite.summary.mcpServerCount}</span>
          </button>
          <button type="button" className={`tab ${tab === "skills" ? "is-on" : ""}`} onClick={() => setTab("skills")}>
            Skills &amp; Doctor <span className="tab__cnt">{suite.summary.skillCount}</span>
          </button>
          <button type="button" className={`tab ${tab === "switchboard" ? "is-on" : ""}`} onClick={() => setTab("switchboard")}>
            Host Sync
          </button>
        </nav>

        <div className="suite__body">
          {tab === "overview" && (
            <div className="suite__overview">
              <div className="suite__kpis">
                <div className="skpi">
                  <b>
                    {suite.summary.installedTools}/{suite.summary.totalTools}
                  </b>
                  <span>suite plugins active</span>
                </div>
                <div className="skpi">
                  <b>{suite.summary.mcpServerCount}</b>
                  <span>MCP servers across 5 hosts</span>
                </div>
                <div className="skpi">
                  <b>{suite.summary.skillCount}</b>
                  <span>local SKILL.md skills</span>
                </div>
                <div className="skpi">
                  <b className={suite.summary.skillWarnings ? "is-warn" : "is-ok"}>{suite.summary.skillWarnings}</b>
                  <span>skill hygiene findings</span>
                </div>
              </div>

              <div className="suite__grid">
                {suite.tools.map((t) => {
                  const meta = TOOL_META[t.id];
                  return (
                    <article key={t.id} className={`stool ${t.installed ? "is-installed" : ""}`} style={{ ["--accent" as string]: meta.color }}>
                      <div className="stool__top">
                        <span className="stool__icon">{meta.icon}</span>
                        <div className="stool__titles">
                          <b>{t.name}</b>
                          <span className={`stool__badge ${t.installed ? "is-on" : ""}`}>
                            {t.installed ? (
                              <>
                                <CheckCircle2 size={11} /> {t.version ? `v${t.version}` : "installed"}
                              </>
                            ) : (
                              "not installed"
                            )}
                          </span>
                        </div>
                        {bridge.openLink && (
                          <button type="button" className="iconbtn" title="Open on GitHub" onClick={() => bridge.openLink?.(t.repoUrl)}>
                            <ExternalLink size={13} />
                          </button>
                        )}
                      </div>
                      <p className="stool__role">{t.roleInZhann}</p>
                      <div className="stool__foot">
                        {meta.tab ? (
                          <button
                            type="button"
                            className="ghostbtn ghostbtn--sm"
                            onClick={() => {
                              setTab(meta.tab!);
                              if (t.id === "find-my-skill") setSkillMode("github");
                              if (t.id === "skill-doctor") setSkillMode("local");
                            }}
                          >
                            Open lens
                          </button>
                        ) : t.id === "agent-blackbox" ? (
                          <span className="muted small">Built into Run Panel → Export Replay</span>
                        ) : (
                          <span className="muted small">Active control plane</span>
                        )}
                        <CopyButton text={t.installCommand} label="CLI" />
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {tab === "xray" && (
            <div className="suite__pane">
              <div className="suite__bar">
                <p className="muted small">
                  Live MCP servers discovered across Antigravity, Claude Code, Cursor, Codex, and Gemini CLI. Cached probe metrics come from <code>mcp-xray</code>.
                </p>
                <CopyButton text="npx -y @oguzhan-yildirim/mcp-xray audit" label="Run X-Ray audit" />
              </div>
              {suite.summary.missingFlowServers.length > 0 && (
                <div className="callout callout--warn">
                  <AlertTriangle size={15} />
                  <div>
                    <b>Required by this flow but not configured locally:</b>
                    <span>{suite.summary.missingFlowServers.join(", ")}</span>
                  </div>
                </div>
              )}
              <table className="stable">
                <thead>
                  <tr>
                    <th>Server</th>
                    <th>Hosts</th>
                    <th>Transport</th>
                    <th>X-Ray metrics</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {suite.mcpServers.map((s) => {
                    const inFlow = flowServers.has(s.name.toLowerCase());
                    return (
                      <tr key={s.name}>
                        <td>
                          <div className="stable__name">
                            <Plug size={12} /> <code>{s.name}</code>
                            {inFlow && <span className="flag flag--best">in flow</span>}
                          </div>
                          <small className="muted">{s.commandOrUrl}</small>
                        </td>
                        <td>
                          <div className="hlist">
                            {s.hosts.map((h) => (
                              <span key={h} className="chip">
                                {h}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <span className="chip">{s.transport}</span>
                        </td>
                        <td className="mono small">
                          {s.xray ? (
                            <>
                              {s.xray.estimatedTokens.toLocaleString()} tok · {s.xray.toolCount} tools
                              {s.xray.latencyMs !== null ? ` · ${s.xray.latencyMs}ms` : ""}
                            </>
                          ) : (
                            <span className="muted">unprobed</span>
                          )}
                        </td>
                        <td>
                          {s.warnings.length || (s.xray?.alerts ?? 0) > 0 ? (
                            <span className="flag flag--regression" title={s.warnings.join("; ")}>
                              <ShieldAlert size={11} /> {(s.xray?.alerts ?? 0) + s.warnings.length} alert
                            </span>
                          ) : (
                            <span className="flag flag--best">
                              <ShieldCheck size={11} /> clean
                            </span>
                          )}
                        </td>
                        <td className="stable__act">
                          {onAllowServer && flow && !inFlow && (
                            <button type="button" className="ghostbtn ghostbtn--sm" onClick={() => onAllowServer(s.name)}>
                              Allow in bubble
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {suite.mcpServers.length === 0 && (
                    <tr>
                      <td colSpan={6} className="muted">
                        No local MCP servers detected yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === "skills" && (
            <div className="suite__pane">
              <div className="suite__bar">
                <div className="seg seg--compact">
                  <button type="button" className={`seg__opt ${skillMode === "local" ? "is-on" : ""}`} onClick={() => setSkillMode("local")}>
                    <Stethoscope size={12} /> Installed ({suite.summary.skillCount})
                  </button>
                  <button type="button" className={`seg__opt ${skillMode === "github" ? "is-on" : ""}`} onClick={() => setSkillMode("github")}>
                    <Search size={12} /> Find on GitHub
                  </button>
                </div>
                {skillMode === "local" ? (
                  <input
                    className="input suite__search"
                    placeholder="Filter local skills by name, scope or description…"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                ) : (
                  <form className="suite__searchform" onSubmit={(e) => void doGithubSearch(e)}>
                    <input
                      className="input"
                      placeholder="Search GitHub for SKILL.md (e.g. blender, postgres, react)…"
                      value={ghQuery}
                      onChange={(e) => setGhQuery(e.target.value)}
                    />
                    <button type="submit" className="btn btn--primary" disabled={ghBusy || !ghQuery.trim()}>
                      {ghBusy ? <LoaderCircle size={13} className="spin" /> : <Search size={13} />} Search
                    </button>
                  </form>
                )}
              </div>

              {skillMode === "local" ? (
                <div className="sklist">
                  {filteredSkills.slice(0, 80).map((sk) => {
                    const attached = flowSkills.has(sk.name.toLowerCase());
                    return (
                      <div key={sk.path} className="skrow">
                        <div className="skrow__main">
                          <div className="skrow__head">
                            <BookOpenCheck size={13} className="muted" />
                            <b>{sk.name}</b>
                            <span className="chip">{sk.scopeLabel}</span>
                            <span className="mono muted small">~{sk.estimatedTokens.toLocaleString()} tok</span>
                            {sk.issues.length ? (
                              <span className="flag flag--plateau" title={sk.issues.map((i) => i.message).join("\n")}>
                                {sk.issues.length} finding{sk.issues.length > 1 ? "s" : ""}
                              </span>
                            ) : (
                              <span className="flag flag--best">clean</span>
                            )}
                            {attached && <span className="flag flag--passed">attached</span>}
                          </div>
                          {sk.description && <p className="muted small">{sk.description}</p>}
                          {sk.issues.length > 0 && (
                            <p className="skrow__warn">
                              <AlertTriangle size={11} /> {sk.issues.map((i) => i.message).join(" · ")}
                            </p>
                          )}
                        </div>
                        {onAttachSkill && flow && (
                          <button type="button" className="ghostbtn ghostbtn--sm" disabled={attached} onClick={() => onAttachSkill(sk.name)}>
                            {attached ? (
                              <>
                                <Check size={12} /> Attached
                              </>
                            ) : (
                              "Attach to agent"
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {filteredSkills.length === 0 && <p className="muted">No matching local skills found.</p>}
                </div>
              ) : (
                <div className="sklist">
                  {ghError && <div className="callout callout--error">{ghError}</div>}
                  {!ghHits.length && !ghBusy && !ghError && (
                    <div className="suite__empty">
                      <Sparkles size={18} />
                      <p>Search GitHub for open-source SKILL.md repositories (Find My Skill bridge). Zero background calls — only queries GitHub when you press Search.</p>
                    </div>
                  )}
                  {ghHits.map((h) => (
                    <div key={h.repo} className="skrow">
                      <div className="skrow__main">
                        <div className="skrow__head">
                          <b>{h.repo}</b>
                          <span className="chip">★ {h.stars}</span>
                          <span className={`flag ${h.risk === "low" ? "flag--best" : h.risk === "high" ? "flag--regression" : "flag--plateau"}`}>
                            risk: {h.risk}
                          </span>
                        </div>
                        {h.description && <p className="muted small">{h.description}</p>}
                        {h.riskReasons.length > 0 && <p className="skrow__warn">{h.riskReasons.join(" · ")}</p>}
                      </div>
                      <div className="skrow__acts">
                        <CopyButton text={h.installHint} label="Inspect CLI" />
                        {onAttachSkill && flow && (
                          <button type="button" className="ghostbtn ghostbtn--sm" onClick={() => onAttachSkill(h.name)}>
                            Attach
                          </button>
                        )}
                        {bridge.openLink && (
                          <button type="button" className="iconbtn" onClick={() => bridge.openLink?.(h.url)} title="Open on GitHub">
                            <ExternalLink size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "switchboard" && (
            <div className="suite__pane">
              <div className="suite__bar">
                <p className="muted small">
                  Compares this flow&apos;s required MCP servers against every detected host configuration. Powered by the <code>mcp-switchboard</code> lens.
                </p>
                <CopyButton text="npx -y @oguzhan-yildirim/mcp-switchboard status" label="Run Switchboard" />
              </div>
              <table className="stable">
                <thead>
                  <tr>
                    <th>Platform</th>
                    <th>Config</th>
                    <th>zhann MCP</th>
                    <th>Flow MCP readiness</th>
                    <th>Configured</th>
                  </tr>
                </thead>
                <tbody>
                  {suite.hostReadiness.map((h) => (
                    <tr key={h.target}>
                      <td>
                        <b>{h.name}</b>
                      </td>
                      <td>
                        <span className={`flag ${h.configDetected ? "flag--best" : ""}`}>{h.configDetected ? "detected" : "not found"}</span>
                      </td>
                      <td>
                        <span className={`flag ${h.hasZhann ? "flag--best" : "flag--plateau"}`}>{h.hasZhann ? "registered" : "compile to add"}</span>
                      </td>
                      <td>
                        {h.requiredServers.length === 0 ? (
                          <span className="muted small">no extra servers needed</span>
                        ) : h.missingServers.length === 0 ? (
                          <span className="flag flag--best">
                            <Activity size={11} /> all {h.requiredServers.length} ready
                          </span>
                        ) : (
                          <span className="flag flag--plateau">missing: {h.missingServers.join(", ")}</span>
                        )}
                      </td>
                      <td className="mono small muted">{h.configuredServers.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <footer className="modal__foot">
          <span className="muted small">
            <Layers size={12} style={{ verticalAlign: "-2px", marginRight: 5 }} />
            100% local discovery · zero telemetry · MIT Suite by Oğuzhan Yıldırım
          </span>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
