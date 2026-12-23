import { FormEvent, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Copy, Download, Loader2, Play, Plus, Trash2 } from 'lucide-react';
import { api, downloadFile, formatRelative } from '../api/client';
import { User } from '../types';
import { AppShell, StatusBadge } from '../components/Layout';
import { useProjectModule } from '../hooks/useProjectModule';

export function TagAuditPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { teamId, projectId } = useParams<{ teamId: string; projectId: string }>();
  const mod = useProjectModule(teamId, projectId, 'tag_audit');

  const [envId, setEnvId] = useState('');
  const [simulateClicks, setSimulateClicks] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'elements' | 'suggestions' | 'payloads' | 'rules'>('elements');
  const [rules, setRules] = useState<any[]>([]);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState('');

  // Rule form
  const [rName, setRName] = useState('');
  const [rVendor, setRVendor] = useState<'gtm' | 'ga4' | 'adobe' | 'any'>('gtm');
  const [rEvent, setREvent] = useState('');
  const [rUrl, setRUrl] = useState('*');
  const [rParams, setRParams] = useState('');

  useEffect(() => {
    if (mod.envs.length > 0 && !envId) {
      const qa = mod.envs.find((e) => e.name.toLowerCase() === 'qa');
      setEnvId((qa || mod.envs[0]).id);
    }
  }, [mod.envs, envId]);

  useEffect(() => {
    if (mod.results.length > 0) setSelectedId(mod.results[0].id);
  }, [mod.results]);

  const loadRules = async () => {
    if (!projectId) return;
    const res = await api<{ rules: any[] }>(`/api/projects/${projectId}/tag-rules`);
    setRules(res.rules);
  };

  useEffect(() => {
    loadRules();
  }, [projectId]);

  const handleRun = async () => {
    if (!envId) return;
    setRunning(true);
    try {
      await mod.triggerRun({ envId, config: { simulateInteractions: simulateClicks, maxInteractionsPerPage: 10 } });
    } catch (e) {
      mod.setError(e instanceof Error ? e.message : 'Tag audit failed');
    } finally {
      setRunning(false);
    }
  };

  const addRule = async (e: FormEvent) => {
    e.preventDefault();
    await api(`/api/projects/${projectId}/tag-rules`, {
      method: 'POST',
      body: JSON.stringify({
        name: rName,
        vendor: rVendor,
        eventName: rEvent,
        urlPattern: rUrl || '*',
        requiredParams: rParams.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    });
    setRName('');
    setREvent('');
    setRParams('');
    await loadRules();
  };

  const delRule = async (ruleId: string) => {
    await api(`/api/projects/${projectId}/tag-rules/${ruleId}`, { method: 'DELETE' });
    await loadRules();
  };

  const copySnippet = (text: string, id: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopied(id);
    setTimeout(() => setCopied(''), 1500);
  };

  const selected = mod.results.find((r) => r.id === selectedId) || null;
  const summary = mod.activeRun?.summary || {};
  const isBusy = running || mod.activeRun?.status === 'running' || mod.activeRun?.status === 'queued';

  return (
    <AppShell
      user={user}
      onLogout={onLogout}
      crumbs={[
        { label: 'Teams', to: '/teams' },
        { label: mod.teamName, to: `/teams/${teamId}/projects` },
        { label: mod.projectName, to: `/teams/${teamId}/projects/${projectId}` },
        { label: 'Tag Audit Testing' },
      ]}
    >
      <div className="page-header">
        <div>
          <h1>Tag Audit Testing</h1>
          <p className="page-subtitle">
            Detect GTM, GA4, and Adobe Analytics containers, safely exercise interactive elements, validate payload schemas &amp; PII risks, and review fix snippets.
          </p>
        </div>
        <div className="header-actions">
          {mod.activeRun && (
            <button
              className="btn btn-secondary"
              onClick={() => downloadFile(`iqhub-tag-audit-${mod.activeRun!.id}.json`, JSON.stringify({ run: mod.activeRun, results: mod.results }, null, 2))}
            >
              <Download size={14} /> Export JSON
            </button>
          )}
        </div>
      </div>

      <div className="run-bar">
        <div className="field">
          <label>Target environment</label>
          <select className="select" value={envId} onChange={(e) => setEnvId(e.target.value)}>
            {mod.envs.map((ev) => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
          </select>
        </div>
        <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <input type="checkbox" checked={simulateClicks} onChange={(e) => setSimulateClicks(e.target.checked)} />
          Safely trigger non-destructive click events
        </label>
        <div style={{ flex: 1 }} />
        <button id="btn-run-tags" className="btn btn-primary" onClick={handleRun} disabled={isBusy || !envId}>
          {isBusy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
          Run Tag Audit
        </button>
      </div>

      {mod.error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{mod.error}</div>}

      {isBusy && mod.activeRun && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontSize: 13 }}>
            <span>{mod.statusMsg || 'Auditing analytics containers & beacons…'}</span>
            <span className="tabular">{mod.activeRun.progress_current}/{mod.activeRun.progress_total}</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${mod.activeRun.progress_total ? (mod.activeRun.progress_current / mod.activeRun.progress_total) * 100 : 10}%` }} />
          </div>
        </div>
      )}

      {!mod.activeRun ? (
        <div className="empty-state">
          <h3>No tag audit runs yet</h3>
          <p>Run Tag Audit to verify GTM / Adobe Analytics firing, dataLayer quality, duplicate events, and missing CTA tags.</p>
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Avg Audit Score</div>
              <div className="kpi-value">{summary.avgScore ?? 0}/100</div>
              <div className="kpi-sub">{summary.totalPages ?? mod.results.length} pages scanned</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Rules Passed / Failed</div>
              <div className="kpi-value tabular">{summary.passedRules ?? 0} / {summary.failedRules ?? 0}</div>
              <div className="kpi-sub">Custom tracking plan</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Network Beacons</div>
              <div className="kpi-value">{summary.totalBeacons ?? 0}</div>
              <div className="kpi-sub">{summary.failedBeacons ?? 0} failed</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Suggestions</div>
              <div className="kpi-value" style={{ color: (summary.totalSuggestions || 0) > 0 ? 'var(--warn-fg)' : 'var(--pass-fg)' }}>
                {summary.totalSuggestions ?? 0}
              </div>
              <div className="kpi-sub">Missing tags, PII &amp; data fixes</div>
            </div>
          </div>

          <div className="form-row" style={{ marginBottom: 14 }}>
            <span className="hint">Run:</span>
            <select className="select" style={{ width: 290 }} value={mod.activeRun.id} onChange={(e) => mod.selectRun(e.target.value)}>
              {mod.runs.map((r) => (
                <option key={r.id} value={r.id}>{r.env_name} ({r.status}) — {formatRelative(r.created_at)}</option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '280px minmax(0, 1fr)', gap: 16 }}>
            <div className="table-wrap" style={{ alignSelf: 'start' }}>
              <table className="table">
                <thead><tr><th>Page</th><th>Score</th><th>Status</th></tr></thead>
                <tbody>
                  {mod.results.map((r) => (
                    <tr
                      key={r.id}
                      className="clickable"
                      style={{ background: r.id === selectedId ? 'var(--brand-soft)' : undefined }}
                      onClick={() => setSelectedId(r.id)}
                    >
                      <td className="mono" style={{ fontSize: 12 }}>{r.page_path}</td>
                      <td className="tabular">{r.metrics.score ?? 0}</td>
                      <td><StatusBadge status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selected && (
              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <h3 className="mono" style={{ fontSize: 16 }}>{selected.page_path}</h3>
                    <div className="form-row" style={{ marginTop: 6 }}>
                      {selected.data.containers?.gtmIds?.map((id: string) => (
                        <span key={id} className="badge badge-info mono">{id}</span>
                      ))}
                      {selected.data.containers?.adobeLaunch && <span className="badge badge-brand">Adobe Launch</span>}
                      {selected.data.containers?.adobeWebSdk && <span className="badge badge-brand">Adobe Alloy SDK</span>}
                      {!selected.data.containers?.gtmIds?.length && !selected.data.containers?.adobeLaunch && !selected.data.containers?.adobeWebSdk && (
                        <span className="badge badge-fail">No tag container detected</span>
                      )}
                    </div>
                  </div>
                  <StatusBadge status={selected.status} />
                </div>

                <div className="tabs">
                  <button className={`tab ${tab === 'elements' ? 'active' : ''}`} onClick={() => setTab('elements')}>
                    Element Matrix ({selected.data.elements?.length || 0})
                  </button>
                  <button className={`tab ${tab === 'suggestions' ? 'active' : ''}`} onClick={() => setTab('suggestions')}>
                    Suggestions ({selected.data.suggestions?.length || 0})
                  </button>
                  <button className={`tab ${tab === 'payloads' ? 'active' : ''}`} onClick={() => setTab('payloads')}>
                    dataLayer &amp; Beacons
                  </button>
                  <button className={`tab ${tab === 'rules' ? 'active' : ''}`} onClick={() => setTab('rules')}>
                    Tracking Rules ({rules.length})
                  </button>
                </div>

                {tab === 'elements' && (
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>Element</th><th>Type</th><th>Fired Events</th><th>Status</th></tr></thead>
                      <tbody>
                        {(selected.data.elements || []).map((el: any) => (
                          <tr key={el.id}>
                            <td>
                              <strong>{el.text}</strong>
                              <div className="mono hint" style={{ fontSize: 11 }}>{el.selector}</div>
                            </td>
                            <td>{el.tag}</td>
                            <td className="mono" style={{ fontSize: 12 }}>
                              {el.firedEvents?.length > 0 ? el.firedEvents.join(', ') : <span className="hint">—</span>}
                            </td>
                            <td><StatusBadge status={el.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {tab === 'suggestions' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {(selected.data.suggestions || []).length === 0 ? (
                      <div className="hint">No issues or suggestions flagged for this page.</div>
                    ) : (
                      (selected.data.suggestions || []).map((sg: any, idx: number) => (
                        <div key={idx} className="card" style={{ padding: 14, background: 'var(--bg-subtle)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                            <div className="form-row">
                              <StatusBadge status={sg.severity} />
                              <strong>{sg.category}</strong>
                            </div>
                            {sg.snippet && (
                              <button className="btn btn-secondary btn-sm" onClick={() => copySnippet(sg.snippet, `sg-${idx}`)}>
                                <Copy size={12} /> {copied === `sg-${idx}` ? 'Copied' : 'Copy snippet'}
                              </button>
                            )}
                          </div>
                          <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{sg.message}</p>
                          {sg.snippet && <pre className="code-block">{sg.snippet}</pre>}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {tab === 'payloads' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    <div>
                      <div className="section-title">Rule Validation Results</div>
                      {(selected.data.ruleResults || []).length === 0 ? (
                        <div className="hint">No tracking rules match this page.</div>
                      ) : (
                        <div className="table-wrap">
                          <table className="table">
                            <thead><tr><th>Rule</th><th>Event</th><th>Missing Params</th><th>Status</th></tr></thead>
                            <tbody>
                              {(selected.data.ruleResults || []).map((rr: any) => (
                                <tr key={rr.ruleId}>
                                  <td><strong>{rr.name}</strong></td>
                                  <td className="mono">{rr.eventName}</td>
                                  <td className="mono">{rr.missingParams?.length ? rr.missingParams.join(', ') : '—'}</td>
                                  <td><StatusBadge status={rr.passed ? 'passed' : 'failed'} /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="section-title">Captured dataLayer Snapshot</div>
                      <pre className="code-block">{JSON.stringify(selected.data.dataLayer || [], null, 2)}</pre>
                    </div>
                  </div>
                )}

                {tab === 'rules' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div className="table-wrap">
                      <table className="table">
                        <thead><tr><th>Name</th><th>Vendor</th><th>Event</th><th>URL</th><th>Required Params</th><th></th></tr></thead>
                        <tbody>
                          {rules.map((r) => (
                            <tr key={r.id}>
                              <td><strong>{r.name}</strong></td>
                              <td className="mono">{r.vendor}</td>
                              <td className="mono">{r.event_name}</td>
                              <td className="mono">{r.url_pattern}</td>
                              <td className="mono">{(r.requiredParams || []).join(', ') || '—'}</td>
                              <td>
                                <button className="btn btn-ghost btn-sm" onClick={() => delRule(r.id)}>
                                  <Trash2 size={13} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <form onSubmit={addRule} className="card" style={{ padding: 14, background: 'var(--bg-subtle)' }}>
                      <div className="form-grid">
                        <div className="field"><label>Rule name</label><input className="input" value={rName} onChange={(e) => setRName(e.target.value)} placeholder="Checkout Start" required /></div>
                        <div className="field"><label>Event name</label><input className="input mono" value={rEvent} onChange={(e) => setREvent(e.target.value)} placeholder="begin_checkout" required /></div>
                        <div className="field">
                          <label>Vendor</label>
                          <select className="select" value={rVendor} onChange={(e) => setRVendor(e.target.value as any)}>
                            <option value="gtm">GTM / dataLayer</option>
                            <option value="ga4">GA4</option>
                            <option value="adobe">Adobe Analytics</option>
                            <option value="any">Any</option>
                          </select>
                        </div>
                        <div className="field"><label>URL pattern</label><input className="input mono" value={rUrl} onChange={(e) => setRUrl(e.target.value)} placeholder="*" /></div>
                      </div>
                      <div className="field" style={{ marginTop: 10 }}>
                        <label>Required parameters (comma-separated)</label>
                        <input className="input mono" value={rParams} onChange={(e) => setRParams(e.target.value)} placeholder="page_name, value, currency" />
                      </div>
                      <button className="btn btn-primary btn-sm" type="submit" style={{ marginTop: 10 }}>
                        <Plus size={13} /> Add tracking rule
                      </button>
                    </form>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </AppShell>
  );
}
