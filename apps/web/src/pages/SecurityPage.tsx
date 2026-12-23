import { FormEvent, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AlertTriangle, Download, ExternalLink, Loader2, Play, Shield } from 'lucide-react';
import { api, downloadFile } from '../api/client';
import { SnykFinding, User } from '../types';
import { AppShell, StatusBadge } from '../components/Layout';
import { useProjectModule } from '../hooks/useProjectModule';

export function SecurityPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { teamId, projectId } = useParams<{ teamId: string; projectId: string }>();
  const mod = useProjectModule(teamId, projectId, 'security');

  const [envId, setEnvId] = useState('');
  const [scanProfile, setScanProfile] = useState<'passive' | 'lightning' | 'full'>('passive');
  const [targets, setTargets] = useState<any[]>([]);
  const [findings, setFindings] = useState<SnykFinding[]>([]);
  const [hasSnykToken, setHasSnykToken] = useState(false);
  const [targetInput, setTargetInput] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmProdModal, setConfirmProdModal] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState('');

  const loadSecurity = async () => {
    if (!projectId) return;
    const res = await api<{ targets: any[]; findings: SnykFinding[]; hasSnykToken: boolean }>(`/api/projects/${projectId}/security`);
    setTargets(res.targets);
    setFindings(res.findings);
    setHasSnykToken(res.hasSnykToken);
  };

  useEffect(() => {
    loadSecurity();
  }, [projectId, mod.activeRun?.status]);

  useEffect(() => {
    if (mod.envs.length > 0 && !envId) {
      const qa = mod.envs.find((e) => e.name.toLowerCase() === 'qa');
      setEnvId((qa || mod.envs[0]).id);
    }
  }, [mod.envs, envId]);

  const currentEnv = mod.envs.find((e) => e.id === envId);
  const mappedTarget = targets.find((t) => t.env_id === envId);

  const launchScan = async (confirmProdActive = false) => {
    if (!envId) return;
    setConfirmProdModal(false);
    setRunning(true);
    setNotice('');
    try {
      await mod.triggerRun({
        envId,
        config: { scanProfile, targetId: mappedTarget?.external_target_id, confirmProdActive },
      });
      setTimeout(loadSecurity, 2000);
    } catch (e) {
      mod.setError(e instanceof Error ? e.message : 'Scan trigger failed');
    } finally {
      setRunning(false);
    }
  };

  const handleRunClick = () => {
    if (currentEnv?.isProduction && scanProfile === 'full') {
      setConfirmProdModal(true);
      return;
    }
    launchScan(false);
  };

  const saveTargetLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!envId || !targetInput.trim()) return;
    await api(`/api/projects/${projectId}/security/targets`, {
      method: 'PUT',
      body: JSON.stringify({ envId, externalTargetId: targetInput.trim(), scanProfile }),
    });
    setTargetInput('');
    setNotice('Snyk Target ID mapped to environment.');
    await loadSecurity();
  };

  const updateFindingStatus = async (findingId: string, status: SnykFinding['status']) => {
    await api(`/api/projects/${projectId}/security/findings/${findingId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadSecurity();
  };

  const counts = findings.reduce(
    (acc, f) => {
      if (f.status === 'open') {
        acc[f.severity]++;
        acc.open++;
      }
      return acc;
    },
    { critical: 0, high: 0, medium: 0, low: 0, info: 0, open: 0 }
  );

  const isBusy = running || mod.activeRun?.status === 'running' || mod.activeRun?.status === 'queued';

  return (
    <AppShell
      user={user}
      onLogout={onLogout}
      crumbs={[
        { label: 'Teams', to: '/teams' },
        { label: mod.teamName, to: `/teams/${teamId}/projects` },
        { label: mod.projectName, to: `/teams/${teamId}/projects/${projectId}` },
        { label: 'Security Testing (Snyk DAST)' },
      ]}
    >
      <div className="page-header">
        <div>
          <h1>Security Testing — Snyk DAST</h1>
          <p className="page-subtitle">
            Orchestrate Snyk API &amp; Web scans per environment, enforce production active-scan guardrails, and triage discovered vulnerabilities directly in iQHub.
          </p>
        </div>
        <div className="header-actions">
          {mod.activeRun?.external_url && (
            <a href={mod.activeRun.external_url} target="_blank" rel="noreferrer" className="btn btn-secondary">
              <ExternalLink size={14} /> Open in Snyk
            </a>
          )}
          <button
            className="btn btn-secondary"
            onClick={() => downloadFile(`iqhub-snyk-findings-${projectId}.json`, JSON.stringify(findings, null, 2))}
          >
            <Download size={14} /> Export Findings
          </button>
        </div>
      </div>

      {!hasSnykToken && (
        <div className="alert alert-info" style={{ marginBottom: 16 }}>
          <Shield size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            <strong>Simulated Preview Mode:</strong> No Snyk API token is stored in your Team Integration Vault yet. Runs generate sample findings to preview the full triage workflow. Add your token under <strong>Teams → Settings → Integration Vault</strong> to trigger live Snyk API &amp; Web scans.
          </span>
        </div>
      )}

      <div className="run-bar">
        <div className="field">
          <label>Target environment</label>
          <select className="select" value={envId} onChange={(e) => setEnvId(e.target.value)}>
            {mod.envs.map((ev) => (
              <option key={ev.id} value={ev.id}>{ev.name}{ev.isProduction ? ' (Prod)' : ''}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Scan profile</label>
          <select className="select" value={scanProfile} onChange={(e) => setScanProfile(e.target.value as any)}>
            <option value="passive">Passive / Safe (headers, config, non-invasive)</option>
            <option value="lightning">Lightning Scan (fast crawl &amp; probes)</option>
            <option value="full">Full Active DAST (invasive — non-prod recommended)</option>
          </select>
        </div>
        <div style={{ flex: 1 }} />
        <button id="btn-run-security" className="btn btn-primary" onClick={handleRunClick} disabled={isBusy || !envId}>
          {isBusy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
          Trigger DAST Scan
        </button>
      </div>

      {mod.error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{mod.error}</div>}
      {notice && <div className="alert alert-success" style={{ marginBottom: 16 }}>{notice}</div>}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Open Findings</div>
          <div className="kpi-value">{counts.open}</div>
          <div className="kpi-sub">{findings.length} total tracked</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Critical</div>
          <div className="kpi-value" style={{ color: counts.critical > 0 ? 'var(--fail-fg)' : 'var(--pass-fg)' }}>{counts.critical}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">High</div>
          <div className="kpi-value" style={{ color: counts.high > 0 ? 'var(--fail-fg)' : 'var(--pass-fg)' }}>{counts.high}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Medium / Low</div>
          <div className="kpi-value tabular">{counts.medium} / {counts.low}</div>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 20 }}>
        <form onSubmit={saveTargetLink} className="card">
          <div className="section-title">Snyk Target Mapping ({currentEnv?.name || '—'})</div>
          <p className="hint" style={{ marginBottom: 10 }}>
            Link an existing Snyk API &amp; Web Target ID to this environment so iQHub dispatches scans directly to the right target.
            {mappedTarget && <> Currently linked: <code className="mono">{mappedTarget.external_target_id}</code></>}
          </p>
          <div className="form-row">
            <input className="input mono" style={{ flex: 1 }} placeholder="Snyk Target ID (e.g. a1b2c3d4)" value={targetInput} onChange={(e) => setTargetInput(e.target.value)} />
            <button type="submit" className="btn btn-secondary btn-sm">Link Target</button>
          </div>
        </form>

        <div className="card">
          <div className="section-title">Webhook Receiver (Auto-Sync)</div>
          <p className="hint" style={{ marginBottom: 8 }}>
            Configure Snyk API &amp; Web webhooks to push scan lifecycle events directly into iQHub:
          </p>
          <pre className="code-block" style={{ marginTop: 0 }}>POST /api/webhooks/snyk</pre>
        </div>
      </div>

      <div className="section-title">
        <span>Vulnerability Findings ({findings.length})</span>
      </div>
      {findings.length === 0 ? (
        <div className="empty-state">
          <h3>No findings recorded yet</h3>
          <p>Trigger a DAST scan above to populate and triage security findings.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Vulnerability</th>
                <th>Severity</th>
                <th>CVSS</th>
                <th>Environment</th>
                <th>Triage Status</th>
              </tr>
            </thead>
            <tbody>
              {findings.map((f) => (
                <>
                  <tr key={f.id} className="clickable" onClick={() => setExpandedId(expandedId === f.id ? null : f.id)}>
                    <td>
                      <strong>{f.title}</strong>
                      <div className="mono hint" style={{ fontSize: 11 }}>{f.affected_url} · {f.cwe}</div>
                    </td>
                    <td><StatusBadge status={f.severity} /></td>
                    <td className="tabular">{f.cvss != null ? f.cvss.toFixed(1) : '—'}</td>
                    <td>{f.env_name}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <select
                        className="select"
                        style={{ width: 145, padding: '4px 8px', fontSize: 12 }}
                        value={f.status}
                        onChange={(e) => updateFindingStatus(f.id, e.target.value as SnykFinding['status'])}
                      >
                        <option value="open">Open</option>
                        <option value="fixed">Fixed</option>
                        <option value="accepted_risk">Accepted Risk</option>
                        <option value="false_positive">False Positive</option>
                      </select>
                    </td>
                  </tr>
                  {expandedId === f.id && (
                    <tr key={`${f.id}-exp`}>
                      <td colSpan={5} style={{ background: 'var(--bg-subtle)', padding: 16 }}>
                        <p style={{ fontSize: 13, marginBottom: 10 }}>{f.description}</p>
                        {f.owasp && <div className="hint" style={{ marginBottom: 8 }}><strong>OWASP:</strong> {f.owasp}</div>}
                        {f.evidence && (
                          <div style={{ marginBottom: 10 }}>
                            <strong style={{ fontSize: 12 }}>Evidence</strong>
                            <pre className="code-block">{f.evidence}</pre>
                          </div>
                        )}
                        <div>
                          <strong style={{ fontSize: 12 }}>Remediation guidance</strong>
                          <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 4 }}>{f.remediation}</p>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {confirmProdModal && (
        <div className="modal-backdrop" onClick={() => setConfirmProdModal(false)}>
          <div className="modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="form-row">
                <AlertTriangle size={20} color="#b42318" />
                <h3>Production Active Scan Guardrail</h3>
              </div>
            </div>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              You are about to launch a <strong>Full Active DAST scan</strong> against{' '}
              <strong>{currentEnv?.name}</strong> (<span className="mono">{currentEnv?.baseUrl}</span>).
              Active scans send invasive probes and may trigger forms or alter application state. Confirm that exclusion rules are configured and you have Admin authorization.
            </p>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setConfirmProdModal(false)}>Cancel</button>
              <button className="btn btn-danger" onClick={() => launchScan(true)}>Confirm &amp; Launch Scan</button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
