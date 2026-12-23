import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, ExternalLink, Loader2, Play } from 'lucide-react';
import { downloadFile, formatRelative } from '../api/client';
import { User } from '../types';
import { AppShell, StatusBadge } from '../components/Layout';
import { useProjectModule } from '../hooks/useProjectModule';

export function AccessibilityPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { teamId, projectId } = useParams<{ teamId: string; projectId: string }>();
  const mod = useProjectModule(teamId, projectId, 'accessibility');

  const [envId, setEnvId] = useState('');
  const [wcagLevel, setWcagLevel] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (mod.envs.length > 0 && !envId) {
      const qa = mod.envs.find((e) => e.name.toLowerCase() === 'qa');
      setEnvId((qa || mod.envs[0]).id);
    }
  }, [mod.envs, envId]);

  useEffect(() => {
    if (mod.results.length > 0) setSelectedId(mod.results[0].id);
  }, [mod.results]);

  const handleRun = async () => {
    if (!envId) return;
    setRunning(true);
    try {
      await mod.triggerRun({
        envId,
        config: { wcagLevel, useBrowserStack: true, includeSupplementalAxe: true },
      });
    } catch (e) {
      mod.setError(e instanceof Error ? e.message : 'Accessibility scan failed');
    } finally {
      setRunning(false);
    }
  };

  const selected = mod.results.find((r) => r.id === selectedId) || null;
  const summary = mod.activeRun?.summary || {};
  const bs = summary.browserstack || {};
  const isBusy = running || mod.activeRun?.status === 'running' || mod.activeRun?.status === 'queued';

  const maxSev = Math.max(1, summary.critical || 0, summary.serious || 0, summary.moderate || 0, summary.minor || 0);

  return (
    <AppShell
      user={user}
      onLogout={onLogout}
      crumbs={[
        { label: 'Teams', to: '/teams' },
        { label: mod.teamName, to: `/teams/${teamId}/projects` },
        { label: mod.projectName, to: `/teams/${teamId}/projects/${projectId}` },
        { label: 'Accessibility Testing' },
      ]}
    >
      <div className="page-header">
        <div>
          <h1>Accessibility Testing</h1>
          <p className="page-subtitle">
            Automated WCAG compliance framework integrating <strong>BrowserStack Accessibility SDK</strong> (Spectra™ Rule Engine) with consolidated in-app violation reports.
          </p>
        </div>
        <div className="header-actions">
          {mod.activeRun?.external_url && (
            <a href={mod.activeRun.external_url} target="_blank" rel="noreferrer" className="btn btn-secondary">
              <ExternalLink size={14} /> Open BrowserStack Report
            </a>
          )}
          {mod.activeRun && (
            <button
              className="btn btn-secondary"
              onClick={() => downloadFile(`iqhub-a11y-${mod.activeRun!.id}.json`, JSON.stringify({ run: mod.activeRun, results: mod.results }, null, 2))}
            >
              <Download size={14} /> Export Report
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
        <div className="field">
          <label>WCAG Compliance Profile</label>
          <select className="select" value={wcagLevel} onChange={(e) => setWcagLevel(e.target.value)}>
            <option value="all">Max Coverage (WCAG 2.2 AA + Best Practices)</option>
            <option value="wcag22aa">WCAG 2.2 Level A &amp; AA</option>
            <option value="wcag21aa">WCAG 2.1 Level A &amp; AA</option>
            <option value="wcag2aa">WCAG 2.0 Level A &amp; AA</option>
            <option value="wcag2a">WCAG 2.0 Level A</option>
          </select>
        </div>
        <div style={{ flex: 1 }} />
        <button id="btn-run-a11y" className="btn btn-primary" onClick={handleRun} disabled={isBusy || !envId}>
          {isBusy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
          Run Accessibility Scan
        </button>
      </div>

      {mod.error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{mod.error}</div>}

      {isBusy && mod.activeRun && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontSize: 13 }}>
            <span>{mod.statusMsg || 'Running automated WCAG accessibility scan…'}</span>
            <span className="tabular">{mod.activeRun.progress_current}/{mod.activeRun.progress_total}</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${mod.activeRun.progress_total ? (mod.activeRun.progress_current / mod.activeRun.progress_total) * 100 : 10}%` }} />
          </div>
        </div>
      )}

      {!mod.activeRun ? (
        <div className="empty-state">
          <h3>No accessibility scans yet</h3>
          <p>Run a scan to audit every URL in this project. Configure your BrowserStack credentials under <strong>Team Settings → Integration Vault</strong> to trigger remote Spectra™ builds alongside the local consolidated report.</p>
        </div>
      ) : (
        <>
          {bs.note && (
            <div className={`alert ${bs.executed ? 'alert-success' : 'alert-info'}`} style={{ marginBottom: 16 }}>
              <span><strong>BrowserStack SDK adapter:</strong> {bs.note}</span>
            </div>
          )}

          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Total Issues</div>
              <div className="kpi-value">{summary.totalIssues ?? 0}</div>
              <div className="kpi-sub">{summary.totalPages ?? mod.results.length} pages scanned</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Critical</div>
              <div className="kpi-value" style={{ color: (summary.critical || 0) > 0 ? 'var(--fail-fg)' : 'var(--pass-fg)' }}>{summary.critical ?? 0}</div>
              <div className="kpi-sub">Blockers for assistive tech</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Serious</div>
              <div className="kpi-value" style={{ color: (summary.serious || 0) > 0 ? 'var(--fail-fg)' : 'var(--text-primary)' }}>{summary.serious ?? 0}</div>
              <div className="kpi-sub">High-impact WCAG failures</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Passed Checks</div>
              <div className="kpi-value" style={{ color: 'var(--pass-fg)' }}>{summary.passedChecks ?? 0}</div>
              <div className="kpi-sub">{summary.incompleteChecks ?? 0} need manual review</div>
            </div>
          </div>

          <div className="grid-2" style={{ marginBottom: 18 }}>
            <div className="card">
              <div className="section-title">Severity Breakdown</div>
              {[
                { label: 'Critical', val: summary.critical || 0, color: '#b42318' },
                { label: 'Serious', val: summary.serious || 0, color: '#d92d20' },
                { label: 'Moderate', val: summary.moderate || 0, color: '#d97706' },
                { label: 'Minor', val: summary.minor || 0, color: '#2563eb' },
              ].map((b) => (
                <div className="bar-row" key={b.label}>
                  <span style={{ fontWeight: 500 }}>{b.label}</span>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${(b.val / maxSev) * 100}%`, background: b.color }} />
                  </div>
                  <span className="tabular" style={{ textAlign: 'right', fontWeight: 600 }}>{b.val}</span>
                </div>
              ))}
            </div>

            <div className="card">
              <div className="section-title">Top Violated Rules</div>
              {(summary.topRules || []).length === 0 ? (
                <div className="hint">No automated violations found.</div>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Rule</th><th>Impact</th><th>Count</th></tr></thead>
                    <tbody>
                      {(summary.topRules || []).slice(0, 5).map((r: any) => (
                        <tr key={r.id}>
                          <td>
                            <a href={r.helpUrl} target="_blank" rel="noreferrer" className="mono" style={{ fontSize: 12 }}>{r.id}</a>
                            <div className="hint" style={{ fontSize: 11 }}>{r.description}</div>
                          </td>
                          <td><StatusBadge status={r.impact} /></td>
                          <td className="tabular"><strong>{r.count}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="form-row" style={{ marginBottom: 14 }}>
            <span className="hint">Run history:</span>
            <select className="select" style={{ width: 290 }} value={mod.activeRun.id} onChange={(e) => mod.selectRun(e.target.value)}>
              {mod.runs.map((r) => (
                <option key={r.id} value={r.id}>{r.env_name} ({r.status}) — {formatRelative(r.created_at)}</option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '280px minmax(0, 1fr)', gap: 16 }}>
            <div className="table-wrap" style={{ alignSelf: 'start' }}>
              <table className="table">
                <thead><tr><th>Page</th><th>Issues</th><th>Status</th></tr></thead>
                <tbody>
                  {mod.results.map((r) => (
                    <tr
                      key={r.id}
                      className="clickable"
                      style={{ background: r.id === selectedId ? 'var(--brand-soft)' : undefined }}
                      onClick={() => setSelectedId(r.id)}
                    >
                      <td className="mono" style={{ fontSize: 12 }}>{r.page_path}</td>
                      <td className="tabular">{r.metrics.totalIssues ?? 0}</td>
                      <td><StatusBadge status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selected && (
              <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 className="mono" style={{ fontSize: 16 }}>{selected.page_path}</h3>
                  <StatusBadge status={selected.status} />
                </div>

                {(selected.data.violations || []).length === 0 ? (
                  <div className="alert alert-success">Zero automated WCAG violations detected on this page!</div>
                ) : (
                  (selected.data.violations || []).map((v: any) => (
                    <div key={v.id} className="card" style={{ padding: 14, background: 'var(--bg-subtle)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
                        <div className="form-row">
                          <StatusBadge status={v.impact} />
                          <strong>{v.help}</strong>
                          <span className="mono hint" style={{ fontSize: 11 }}>{v.id}</span>
                        </div>
                        <a href={v.helpUrl} target="_blank" rel="noreferrer" className="hint" style={{ fontSize: 12 }}>
                          Guidance <ExternalLink size={11} />
                        </a>
                      </div>
                      <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 8 }}>{v.description}</p>
                      {(v.nodes || []).slice(0, 3).map((n: any, ni: number) => (
                        <div key={ni} style={{ marginTop: 6 }}>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--brand)' }}>{n.target}</div>
                          <pre className="code-block" style={{ marginTop: 4, fontSize: 11 }}>{n.html}</pre>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </>
      )}
    </AppShell>
  );
}
