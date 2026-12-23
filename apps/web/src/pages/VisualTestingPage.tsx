import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Check, Loader2, Play, XCircle } from 'lucide-react';
import { api, artifactUrl, formatRelative } from '../api/client';
import { User } from '../types';
import { AppShell, StatusBadge } from '../components/Layout';
import { useProjectModule } from '../hooks/useProjectModule';

const VIEWPORT_OPTIONS = [
  { key: 'desktop-1440', label: 'Desktop 1440×900' },
  { key: 'desktop-1920', label: 'Desktop 1920×1080' },
  { key: 'tablet-768', label: 'Tablet 768×1024' },
  { key: 'mobile-390', label: 'iPhone 14 (390×844)' },
  { key: 'mobile-412', label: 'Pixel 7 (412×915)' },
];

export function VisualTestingPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { teamId, projectId } = useParams<{ teamId: string; projectId: string }>();
  const mod = useProjectModule(teamId, projectId, 'visual');

  const [envId, setEnvId] = useState('');
  const [baselineEnvId, setBaselineEnvId] = useState('');
  const [viewports, setViewports] = useState<string[]>(['desktop-1440', 'mobile-390']);
  const [maskSelectors, setMaskSelectors] = useState('');
  const [fullPage, setFullPage] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'side_by_side' | 'slider' | 'onion'>('side_by_side');
  const [sliderPos, setSliderPos] = useState(50);
  const [onionOpacity, setOnionOpacity] = useState(50);
  const [note, setNote] = useState('');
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
    if (mod.results.length > 0) setSelectedId(mod.results[0].id);
    else setSelectedId(null);
  }, [mod.results]);

  const toggleVp = (k: string) => {
    setViewports((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  };

  const handleRun = async (asBaseline = false) => {
    const targetEnv = asBaseline ? baselineEnvId : envId;
    if (!targetEnv || viewports.length === 0) return;
    setRunning(true);
    setNotice('');
    try {
      await mod.triggerRun({
        envId: targetEnv,
        baselineEnvId: asBaseline ? targetEnv : baselineEnvId,
        config: {
          viewports,
          fullPage,
          maskSelectors: maskSelectors.split(',').map((s) => s.trim()).filter(Boolean),
          autoSetBaselineIfMissing: true,
        },
      });
    } catch (e) {
      mod.setError(e instanceof Error ? e.message : 'Visual run failed');
    } finally {
      setRunning(false);
    }
  };

  const submitReview = async (resultId: string, reviewStatus: 'approved' | 'changes_requested', promote: boolean) => {
    await api(`/api/results/${resultId}/review`, {
      method: 'POST',
      body: JSON.stringify({ reviewStatus, note, promoteToBaseline: promote }),
    });
    setNote('');
    setNotice(promote ? 'Snapshot approved & promoted as new visual baseline.' : 'Review status saved.');
    if (mod.activeRun) await mod.loadRunDetail(mod.activeRun.id);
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
        { label: 'Visual Testing' },
      ]}
    >
      <div className="page-header">
        <div>
          <h1>Visual Testing</h1>
          <p className="page-subtitle">
            Percy-style screenshot regression engine across devices and environments with pixel diff highlighting, split-slider reviews, and baseline approval.
          </p>
        </div>
      </div>

      <div className="run-bar" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        <div className="form-row" style={{ alignItems: 'flex-end' }}>
          <div className="field">
            <label>Target environment</label>
            <select className="select" value={envId} onChange={(e) => setEnvId(e.target.value)}>
              {mod.envs.map((ev) => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Baseline environment</label>
            <select className="select" value={baselineEnvId} onChange={(e) => setBaselineEnvId(e.target.value)}>
              {mod.envs.map((ev) => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 1, minWidth: 200 }}>
            <label>Mask dynamic selectors (opt)</label>
            <input className="input mono" value={maskSelectors} onChange={(e) => setMaskSelectors(e.target.value)} placeholder=".ad-slot, .live-clock" />
          </div>
          <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <input type="checkbox" checked={fullPage} onChange={(e) => setFullPage(e.target.checked)} /> Full page
          </label>
          <button className="btn btn-secondary" onClick={() => handleRun(true)} disabled={isBusy || viewports.length === 0}>
            Capture Baseline
          </button>
          <button id="btn-run-visual" className="btn btn-primary" onClick={() => handleRun(false)} disabled={isBusy || viewports.length === 0}>
            {isBusy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
            Run Visual Diff
          </button>
        </div>
        <div className="form-row" style={{ fontSize: 12 }}>
          <span className="hint" style={{ fontWeight: 600 }}>Devices / Viewports:</span>
          {VIEWPORT_OPTIONS.map((vp) => (
            <label key={vp.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input type="checkbox" checked={viewports.includes(vp.key)} onChange={() => toggleVp(vp.key)} />
              {vp.label}
            </label>
          ))}
        </div>
      </div>

      {mod.error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{mod.error}</div>}
      {notice && <div className="alert alert-success" style={{ marginBottom: 16 }}>{notice}</div>}

      {isBusy && mod.activeRun && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontSize: 13 }}>
            <span>{mod.statusMsg || 'Capturing device screenshots & computing pixel diffs…'}</span>
            <span className="tabular">{mod.activeRun.progress_current}/{mod.activeRun.progress_total}</span>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${mod.activeRun.progress_total ? (mod.activeRun.progress_current / mod.activeRun.progress_total) * 100 : 10}%` }}
            />
          </div>
        </div>
      )}

      {!mod.activeRun ? (
        <div className="empty-state">
          <h3>No visual snapshots yet</h3>
          <p>Capture a baseline on Production first, then run Visual Diff on QA to review pixel changes side-by-side.</p>
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Total Snapshots</div>
              <div className="kpi-value">{summary.totalSnapshots ?? mod.results.length}</div>
              <div className="kpi-sub">{summary.newBaselines ?? 0} new baselines</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Visual Diffs</div>
              <div className="kpi-value" style={{ color: (summary.changedCount || 0) > 0 ? 'var(--fail-fg)' : 'var(--pass-fg)' }}>
                {summary.changedCount ?? 0}
              </div>
              <div className="kpi-sub">Flagged for review</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Clean Matches</div>
              <div className="kpi-value" style={{ color: 'var(--pass-fg)' }}>{summary.passedCount ?? 0}</div>
              <div className="kpi-sub">Within threshold</div>
            </div>
          </div>

          <div className="form-row" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
            <div className="form-row">
              <span className="hint">Build:</span>
              <select className="select" style={{ width: 290 }} value={mod.activeRun.id} onChange={(e) => mod.selectRun(e.target.value)}>
                {mod.runs.map((r) => (
                  <option key={r.id} value={r.id}>{r.env_name} ({r.status}) — {formatRelative(r.created_at)}</option>
                ))}
              </select>
            </div>
            <div className="form-row">
              <button className={`btn btn-sm ${viewMode === 'side_by_side' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setViewMode('side_by_side')}>Side-by-side</button>
              <button className={`btn btn-sm ${viewMode === 'slider' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setViewMode('slider')}>Split slider</button>
              <button className={`btn btn-sm ${viewMode === 'onion' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setViewMode('onion')}>Onion skin</button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '290px minmax(0, 1fr)', gap: 16 }}>
            <div className="table-wrap" style={{ alignSelf: 'start' }}>
              <table className="table">
                <thead><tr><th>Page / Device</th><th>Diff %</th><th>Status</th></tr></thead>
                <tbody>
                  {mod.results.map((r) => (
                    <tr
                      key={r.id}
                      className="clickable"
                      style={{ background: r.id === selectedId ? 'var(--brand-soft)' : undefined }}
                      onClick={() => setSelectedId(r.id)}
                    >
                      <td>
                        <div className="mono" style={{ fontSize: 12 }}>{r.page_path}</div>
                        <div className="hint" style={{ fontSize: 11 }}>{r.viewport_key}</div>
                      </td>
                      <td className="tabular">{r.metrics.diffPercent ?? '—'}%</td>
                      <td><StatusBadge status={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selected && (
              <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <h3 className="mono" style={{ fontSize: 16 }}>
                      {selected.page_path} · {selected.data.viewportLabel || selected.viewport_key}
                    </h3>
                    <span className="hint tabular">
                      Mismatch: <strong>{selected.metrics.diffPercent ?? 0}%</strong> ({selected.metrics.diffPixels ?? 0} px)
                      {selected.data.heightChanged ? ' · Height changed' : ''}
                    </span>
                  </div>
                  <StatusBadge status={selected.review_status} />
                </div>

                {selected.data.error && <div className="alert alert-error">{selected.data.error}</div>}

                {selected.artifact_path && viewMode === 'side_by_side' && (
                  <div className="visual-grid-3">
                    <div className="visual-frame">
                      <div className="visual-frame-label"><span>Baseline</span><span>{selected.data.baselineEnvName || 'Baseline'}</span></div>
                      {selected.baseline_artifact_path ? (
                        <img src={artifactUrl(selected.baseline_artifact_path)} alt="Baseline screenshot" />
                      ) : (
                        <div className="hint" style={{ padding: 20 }}>No baseline yet</div>
                      )}
                    </div>
                    <div className="visual-frame">
                      <div className="visual-frame-label"><span>Highlighted Diff</span><span className="tabular">{selected.metrics.diffPercent ?? 0}%</span></div>
                      {selected.diff_artifact_path ? (
                        <img src={artifactUrl(selected.diff_artifact_path)} alt="Pixel diff overlay" />
                      ) : (
                        <div className="hint" style={{ padding: 20 }}>Initial baseline capture</div>
                      )}
                    </div>
                    <div className="visual-frame">
                      <div className="visual-frame-label"><span>Current</span><span>{selected.data.currentEnvName || 'Current'}</span></div>
                      <img src={artifactUrl(selected.artifact_path)} alt="Current screenshot" />
                    </div>
                  </div>
                )}

                {selected.artifact_path && selected.baseline_artifact_path && viewMode === 'slider' && (
                  <div>
                    <div className="slider-stage">
                      <img src={artifactUrl(selected.artifact_path)} alt="Current" />
                      <div className="slider-overlay" style={{ width: `${sliderPos}%` }}>
                        <img
                          src={artifactUrl(selected.baseline_artifact_path)}
                          alt="Baseline"
                          style={{ width: `${sliderPos > 0 ? 10000 / sliderPos : 100}%`, maxWidth: 'none' }}
                        />
                      </div>
                      <div className="slider-handle" style={{ left: `${sliderPos}%` }} />
                    </div>
                    <div className="form-row" style={{ marginTop: 10 }}>
                      <span className="hint">Baseline</span>
                      <input type="range" min={0} max={100} value={sliderPos} onChange={(e) => setSliderPos(Number(e.target.value))} style={{ flex: 1 }} />
                      <span className="hint">Current ({sliderPos}%)</span>
                    </div>
                  </div>
                )}

                {selected.artifact_path && selected.baseline_artifact_path && viewMode === 'onion' && (
                  <div>
                    <div className="slider-stage">
                      <img src={artifactUrl(selected.baseline_artifact_path)} alt="Baseline" />
                      <img
                        src={artifactUrl(selected.artifact_path)}
                        alt="Current overlay"
                        style={{ position: 'absolute', inset: 0, opacity: onionOpacity / 100 }}
                      />
                    </div>
                    <div className="form-row" style={{ marginTop: 10 }}>
                      <span className="hint">Baseline (0%)</span>
                      <input type="range" min={0} max={100} value={onionOpacity} onChange={(e) => setOnionOpacity(Number(e.target.value))} style={{ flex: 1 }} />
                      <span className="hint">Current ({onionOpacity}%)</span>
                    </div>
                  </div>
                )}

                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 200 }}
                    placeholder="Optional reviewer note…"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                  <button className="btn btn-danger btn-sm" onClick={() => submitReview(selected.id, 'changes_requested', false)}>
                    <XCircle size={13} /> Request changes
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => submitReview(selected.id, 'approved', true)}>
                    <Check size={13} /> Approve &amp; Promote Baseline
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </AppShell>
  );
}
