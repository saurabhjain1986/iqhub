import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Download, Loader2, Play } from 'lucide-react';
import { api, downloadFile, formatRelative } from '../api/client';
import { User } from '../types';
import { AppShell, StatusBadge } from '../components/Layout';
import { useProjectModule } from '../hooks/useProjectModule';

export function ContentTestingPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { teamId, projectId } = useParams<{ teamId: string; projectId: string }>();
  const mod = useProjectModule(teamId, projectId, 'content');

  const [envId, setEnvId] = useState('');
  const [baselineEnvId, setBaselineEnvId] = useState('');
  const [excludeSelectors, setExcludeSelectors] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (mod.envs.length > 0 && !envId) {
      const qa = mod.envs.find((e) => e.name.toLowerCase() === 'qa');
      const prod = mod.envs.find((e) => e.isProduction);
      setEnvId((qa || mod.envs[0]).id);
      setBaselineEnvId((prod || mod.envs[0]).id);
    }
  }, [mod.envs, envId]);

  useEffect(() => {
    if (mod.results.length > 0) {
      setSelectedId(mod.results[0].id);
    } else {
      setSelectedId(null);
    }
  }, [mod.results]);

  const handleRun = async () => {
    if (!envId) return;
    setRunning(true);
    setNotice('');
    try {
      await mod.triggerRun({
        envId,
        baselineEnvId: baselineEnvId || null,
        config: {
          excludeSelectors: excludeSelectors
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          normalizeHosts: true,
        },
      });
    } catch (e) {
      mod.setError(e instanceof Error ? e.message : 'Run failed');
    } finally {
      setRunning(false);
    }
  };

  const promoteBaseline = async (resultId: string) => {
    await api(`/api/results/${resultId}/review`, {
      method: 'POST',
      body: JSON.stringify({ reviewStatus: 'approved', note: 'Promoted to content baseline', promoteToBaseline: true }),
    });
    setNotice('Snapshot promoted as active content baseline.');
    if (mod.activeRun) await mod.loadRunDetail(mod.activeRun.id);
  };

  const captureProdBaseline = async () => {
    if (!baselineEnvId) return;
    setRunning(true);
    setNotice('');
    try {
      await mod.triggerRun({
        envId: baselineEnvId,
        baselineEnvId,
        config: { autoSetBaselineIfMissing: true, normalizeHosts: true },
      });
    } finally {
      setRunning(false);
    }
  };

  const exportJson = () => {
    if (!mod.activeRun) return;
    downloadFile(
      `iqhub-content-${mod.activeRun.id}.json`,
      JSON.stringify({ run: mod.activeRun, results: mod.results }, null, 2)
    );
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
        { label: 'Content Testing' },
      ]}
    >
      <div className="page-header">
        <div>
          <h1>Content Testing</h1>
          <p className="page-subtitle">
            Capture text and embedded link baselines, compare runs across environments (with automatic hostname normalization), and inspect line/link diffs.
          </p>
        </div>
        <div className="header-actions">
          {mod.activeRun && (
            <button className="btn btn-secondary" onClick={exportJson}>
              <Download size={14} /> Export JSON
            </button>
          )}
        </div>
      </div>

      <div className="run-bar">
        <div className="field">
          <label>Target environment</label>
          <select className="select" value={envId} onChange={(e) => setEnvId(e.target.value)}>
            {mod.envs.map((ev) => (
              <option key={ev.id} value={ev.id}>{ev.name}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Compare against baseline env</label>
          <select className="select" value={baselineEnvId} onChange={(e) => setBaselineEnvId(e.target.value)}>
            {mod.envs.map((ev) => (
              <option key={ev.id} value={ev.id}>{ev.name}</option>
            ))}
          </select>
        </div>
        <div className="field" style={{ flex: 1, minWidth: 200 }}>
          <label>Exclude CSS selectors (comma-separated, opt)</label>
          <input className="input mono" value={excludeSelectors} onChange={(e) => setExcludeSelectors(e.target.value)} placeholder=".cookie-banner, #timestamp" />
        </div>
        <button className="btn btn-secondary" onClick={captureProdBaseline} disabled={isBusy || !baselineEnvId}>
          Capture Baseline
        </button>
        <button id="btn-run-content" className="btn btn-primary" onClick={handleRun} disabled={isBusy || !envId}>
          {isBusy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
          Run Content Check
        </button>
      </div>

      {mod.error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{mod.error}</div>}
      {notice && <div className="alert alert-success" style={{ marginBottom: 16 }}>{notice}</div>}

      {isBusy && mod.activeRun && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontSize: 13 }}>
            <span>{mod.statusMsg || 'Running Playwright content capture…'}</span>
            <span className="tabular">{mod.activeRun.progress_current}/{mod.activeRun.progress_total}</span>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: `${mod.activeRun.progress_total ? (mod.activeRun.progress_current / mod.activeRun.progress_total) * 100 : 10}%`,
              }}
            />
          </div>
        </div>
      )}

      {!mod.activeRun ? (
        <div className="empty-state">
          <h3>No content runs yet</h3>
          <p>Tip: click <strong>Capture Baseline</strong> on Production first, then run a Content Check on QA to compare text and links side-by-side.</p>
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Avg Similarity</div>
              <div className="kpi-value">{summary.avgSimilarity ?? '—'}%</div>
              <div className="kpi-sub">{mod.activeRun.env_name} vs {mod.activeRun.baseline_env_name || mod.activeRun.env_name}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Pages Checked</div>
              <div className="kpi-value">{summary.totalPages ?? mod.results.length}</div>
              <div className="kpi-sub">{summary.newBaselines ?? 0} new baseline(s)</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Pages with Diffs</div>
              <div className="kpi-value" style={{ color: (summary.diffPages || 0) > 0 ? 'var(--warn-fg)' : 'var(--pass-fg)' }}>
                {summary.diffPages ?? 0}
              </div>
              <div className="kpi-sub">{summary.matchedPages ?? 0} exact match</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Link Changes</div>
              <div className="kpi-value">{summary.totalLinkDiffs ?? 0}</div>
              <div className="kpi-sub">Added, removed or modified hrefs</div>
            </div>
          </div>

          <div className="form-row" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
            <div className="form-row">
              <span className="hint">Run history:</span>
              <select className="select" style={{ width: 290 }} value={mod.activeRun.id} onChange={(e) => mod.selectRun(e.target.value)}>
                {mod.runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.env_name} ({r.status}) — {formatRelative(r.created_at)}
                  </option>
                ))}
              </select>
            </div>
            <StatusBadge status={mod.activeRun.status} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '320px minmax(0, 1fr)', gap: 16 }}>
            <div className="table-wrap" style={{ alignSelf: 'start' }}>
              <table className="table">
                <thead><tr><th>Page</th><th>Match</th><th>Status</th></tr></thead>
                <tbody>
                  {mod.results.map((r) => (
                    <tr
                      key={r.id}
                      className="clickable"
                      style={{ background: r.id === selectedId ? 'var(--brand-soft)' : undefined }}
                      onClick={() => setSelectedId(r.id)}
                    >
                      <td className="mono" style={{ fontSize: 12 }}>{r.page_path}</td>
                      <td className="tabular">{r.metrics.similarity ?? '—'}%</td>
                      <td><StatusBadge status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selected && (
              <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div>
                    <h3 className="mono" style={{ fontSize: 16 }}>{selected.page_path}</h3>
                    <span className="hint">
                      {selected.metrics.blocks ?? 0} text blocks · {selected.metrics.links ?? 0} links · {selected.data.title || 'No title'}
                    </span>
                  </div>
                  <div className="form-row">
                    <StatusBadge status={selected.review_status} />
                    {selected.artifact_path && (
                      <button className="btn btn-secondary btn-sm" onClick={() => promoteBaseline(selected.id)}>
                        <CheckCircle2 size={13} /> Promote to Baseline
                      </button>
                    )}
                  </div>
                </div>

                {selected.data.error && <div className="alert alert-error">{selected.data.error}</div>}
                {selected.data.baselineMissing && (
                  <div className="alert alert-info">No baseline exists yet for the selected baseline environment. Click <strong>Capture Baseline</strong> on that env first, or promote this snapshot.</div>
                )}

                {selected.data.metaChanges?.length > 0 && (
                  <div>
                    <div className="section-title">Metadata differences</div>
                    <div className="table-wrap">
                      <table className="table">
                        <thead><tr><th>Field</th><th>Baseline</th><th>Current</th></tr></thead>
                        <tbody>
                          {selected.data.metaChanges.map((m: any, idx: number) => (
                            <tr key={idx}>
                              <td className="mono">{m.field}</td>
                              <td style={{ color: 'var(--fail-fg)' }}>{m.before || '—'}</td>
                              <td style={{ color: 'var(--pass-fg)' }}>{m.after || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div>
                  <div className="section-title">Text Content Diff</div>
                  {selected.data.textDiff?.length > 0 ? (
                    <div className="diff-block">
                      {selected.data.textDiff.map((part: any, i: number) => (
                        <div
                          key={i}
                          className={`diff-line ${part.added ? 'diff-added' : part.removed ? 'diff-removed' : ''}`}
                        >
                          {part.added ? '+ ' : part.removed ? '- ' : '  '}
                          {part.value.trimEnd()}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="hint">No text differences detected between baseline and current snapshot.</div>
                  )}
                </div>

                <div>
                  <div className="section-title">Embedded Link Differences</div>
                  {selected.data.linkDiffs &&
                  (selected.data.linkDiffs.added.length > 0 ||
                    selected.data.linkDiffs.removed.length > 0 ||
                    selected.data.linkDiffs.changed.length > 0) ? (
                    <div className="table-wrap">
                      <table className="table">
                        <thead><tr><th>Type</th><th>Link Text</th><th>Destination</th></tr></thead>
                        <tbody>
                          {selected.data.linkDiffs.added.map((l: any, i: number) => (
                            <tr key={`a${i}`}>
                              <td><span className="badge badge-pass">Added</span></td>
                              <td>{l.text}</td>
                              <td className="mono" style={{ fontSize: 12 }}>{l.normalizedHref}</td>
                            </tr>
                          ))}
                          {selected.data.linkDiffs.removed.map((l: any, i: number) => (
                            <tr key={`r${i}`}>
                              <td><span className="badge badge-fail">Removed</span></td>
                              <td>{l.text}</td>
                              <td className="mono" style={{ fontSize: 12 }}>{l.normalizedHref}</td>
                            </tr>
                          ))}
                          {selected.data.linkDiffs.changed.map((l: any, i: number) => (
                            <tr key={`c${i}`}>
                              <td><span className="badge badge-warn">Changed</span></td>
                              <td>{l.text}</td>
                              <td className="mono" style={{ fontSize: 12 }}>{l.before} → {l.after}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="hint">All embedded links match the baseline.</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </AppShell>
  );
}
