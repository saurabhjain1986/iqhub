import { FormEvent, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Accessibility,
  ArrowRight,
  Eye,
  FileText,
  Lock,
  Plus,
  Settings,
  ShieldAlert,
  Tag,
  Trash2,
} from 'lucide-react';
import { api, formatRelative } from '../api/client';
import { ProjectEnv, ProjectUrl, TestRun, User } from '../types';
import { AppShell, StatusBadge } from '../components/Layout';

const MODULE_META = [
  {
    key: 'content',
    slug: 'content',
    title: 'Content Testing',
    icon: FileText,
    description: 'Baseline all visible text and embedded links, then compare across environments to highlight content regressions.',
  },
  {
    key: 'visual',
    slug: 'visual',
    title: 'Visual Testing',
    icon: Eye,
    description: 'Percy-style multi-viewport screenshot capture with pixel diffing, slider reviews, and baseline approval workflow.',
  },
  {
    key: 'tag_audit',
    slug: 'tags',
    title: 'Tag Audit Testing',
    icon: Tag,
    description: 'Inspect GTM, GA4 & Adobe Analytics tags, verify events and payloads, detect PII/duplicates, and get fix snippets.',
  },
  {
    key: 'accessibility',
    slug: 'accessibility',
    title: 'Accessibility Testing',
    icon: Accessibility,
    description: 'BrowserStack Accessibility SDK runner framework with consolidated WCAG 2.1/2.2 reporting across all project URLs.',
  },
  {
    key: 'security',
    slug: 'security',
    title: 'Security Testing',
    icon: ShieldAlert,
    description: 'Trigger, manage, and triage Snyk DAST (API & Web) scans with production safety guardrails.',
  },
] as const;

function summarizeMetric(modKey: string, latest: any): string {
  if (!latest) return 'No runs yet';
  const s = latest.summary || {};
  if (latest.status === 'running' || latest.status === 'queued') return `Run ${latest.status}…`;
  if (latest.status === 'failed') return 'Last run failed';
  switch (modKey) {
    case 'content':
      return `${s.avgSimilarity ?? 0}% match · ${s.diffPages ?? 0} changed`;
    case 'visual':
      return `${s.changedCount ?? 0} diffs · ${s.passedCount ?? 0} clean`;
    case 'tag_audit':
      return `Score ${s.avgScore ?? 0}/100 · ${s.totalSuggestions ?? 0} tips`;
    case 'accessibility':
      return `${s.totalIssues ?? 0} issues (${s.critical ?? 0} critical)`;
    case 'security':
      return `${s.totalFindings ?? 0} findings · ${s.high ?? 0} high`;
    default:
      return 'Completed';
  }
}

export function TestingHubPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { teamId, projectId } = useParams<{ teamId: string; projectId: string }>();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'hub' | 'settings'>('hub');
  const [data, setData] = useState<any | null>(null);
  const [teamName, setTeamName] = useState('Team');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Settings form state
  const [bulkUrls, setBulkUrls] = useState('');
  const [envName, setEnvName] = useState('');
  const [envUrl, setEnvUrl] = useState('');
  const [envUser, setEnvUser] = useState('');
  const [envPass, setEnvPass] = useState('');
  const [envProd, setEnvProd] = useState(false);

  const load = async () => {
    if (!projectId || !teamId) return;
    try {
      const [td, pd] = await Promise.all([
        api<any>(`/api/teams/${teamId}`),
        api<any>(`/api/projects/${projectId}`),
      ]);
      setTeamName(td.team.name);
      setData(pd);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load project');
    }
  };

  useEffect(() => {
    load();
  }, [projectId]);

  const addUrls = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    const parsed = bulkUrls
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [path, label] = l.split(',').map((s) => s.trim());
        return { path, label: label || path };
      });
    if (parsed.length === 0) return;
    await api(`/api/projects/${projectId}/urls`, {
      method: 'POST',
      body: JSON.stringify({ urls: parsed }),
    });
    setBulkUrls('');
    setNotice(`Added ${parsed.length} URL(s).`);
    await load();
  };

  const removeUrl = async (urlId: string) => {
    await api(`/api/projects/${projectId}/urls/${urlId}`, { method: 'DELETE' });
    await load();
  };

  const addEnv = async (e: FormEvent) => {
    e.preventDefault();
    await api(`/api/projects/${projectId}/environments`, {
      method: 'POST',
      body: JSON.stringify({
        name: envName,
        baseUrl: envUrl,
        isProduction: envProd,
        basicAuthUsername: envUser || undefined,
        basicAuthPassword: envPass || undefined,
      }),
    });
    setEnvName('');
    setEnvUrl('');
    setEnvUser('');
    setEnvPass('');
    setEnvProd(false);
    setNotice('Environment saved.');
    await load();
  };

  if (!data) {
    return (
      <AppShell user={user} onLogout={onLogout} crumbs={[{ label: 'Teams', to: '/teams' }]}>
        {error ? <div className="alert alert-error">{error}</div> : <div className="card hint">Loading project hub…</div>}
      </AppShell>
    );
  }

  const project = data.project;
  const envs: ProjectEnv[] = data.environments;
  const urls: ProjectUrl[] = data.urls;
  const recentRuns: TestRun[] = data.recentRuns;

  return (
    <AppShell
      user={user}
      onLogout={onLogout}
      crumbs={[
        { label: 'Teams', to: '/teams' },
        { label: teamName, to: `/teams/${teamId}/projects` },
        { label: project.name },
      ]}
    >
      <div className="page-header">
        <div>
          <h1>{project.name}</h1>
          <p className="page-subtitle">{project.description || 'Select a testing module below to launch automated QA runs.'}</p>
          <div className="env-pill-row" style={{ marginTop: 10 }}>
            {envs.map((ev) => (
              <span key={ev.id} className={`badge ${ev.isProduction ? 'badge-fail' : 'badge-neutral'}`}>
                {ev.name}
                {ev.hasBasicAuth && <Lock size={10} />}
              </span>
            ))}
            <span className="badge badge-info tabular">{urls.length} URLs configured</span>
          </div>
        </div>
        <div className="header-actions">
          <button
            className={`btn ${tab === 'hub' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTab('hub')}
          >
            Testing Hub
          </button>
          <button
            className={`btn ${tab === 'settings' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTab('settings')}
          >
            <Settings size={14} /> URLs &amp; Environments
          </button>
        </div>
      </div>

      {notice && <div className="alert alert-success" style={{ marginBottom: 16 }}>{notice}</div>}
      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}

      {tab === 'hub' && (
        <>
          <div className="module-tiles">
            {MODULE_META.map((m) => {
              const Icon = m.icon;
              const latest = data.moduleSummaries?.[m.key];
              return (
                <div
                  key={m.key}
                  id={`tile-${m.key}`}
                  className="module-tile"
                  onClick={() => navigate(`/teams/${teamId}/projects/${projectId}/${m.slug}`)}
                >
                  <div className="module-tile-top">
                    <span className="module-icon">
                      <Icon size={19} />
                    </span>
                    {latest ? <StatusBadge status={latest.status} /> : <span className="badge badge-neutral">Ready</span>}
                  </div>
                  <div>
                    <h3>{m.title}</h3>
                    <p>{m.description}</p>
                  </div>
                  <div className="module-tile-metric">
                    <span className="tabular">{summarizeMetric(m.key, latest)}</span>
                    <span style={{ color: 'var(--brand)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      Open <ArrowRight size={13} />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="section-title">
            <span>Recent automated runs</span>
          </div>
          {recentRuns.length === 0 ? (
            <div className="card hint">
              No runs yet. Choose any testing tile above to execute your first automated check against{' '}
              <strong>{envs[0]?.name || 'your environment'}</strong>.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Module</th>
                    <th>Environment</th>
                    <th>Status</th>
                    <th>Triggered By</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRuns.map((r) => {
                    const slug = r.module === 'tag_audit' ? 'tags' : r.module;
                    return (
                      <tr
                        key={r.id}
                        className="clickable"
                        onClick={() => navigate(`/teams/${teamId}/projects/${projectId}/${slug}?runId=${r.id}`)}
                      >
                        <td><strong>{r.module.replace('_', ' ')}</strong></td>
                        <td>{r.env_name}</td>
                        <td><StatusBadge status={r.status} /></td>
                        <td>{r.triggered_by_name || '—'}</td>
                        <td className="hint tabular">{formatRelative(r.created_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === 'settings' && (
        <div className="grid-2">
          <div className="card">
            <div className="section-title"><span>Target URL Paths ({urls.length})</span></div>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table className="table">
                <thead><tr><th>Path</th><th>Label</th><th></th></tr></thead>
                <tbody>
                  {urls.map((u) => (
                    <tr key={u.id}>
                      <td className="mono">{u.path}</td>
                      <td>{u.label}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button className="btn btn-ghost btn-sm" onClick={() => removeUrl(u.id)}>
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form onSubmit={addUrls} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="field">
                <label>Bulk add paths (one per line, optional `, Label`)</label>
                <textarea className="textarea mono" value={bulkUrls} onChange={(e) => setBulkUrls(e.target.value)} placeholder="/about, About Us&#10;/blog, Blog Index" />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                <Plus size={13} /> Add URLs
              </button>
            </form>
          </div>

          <div className="card">
            <div className="section-title"><span>Environments &amp; Domains</span></div>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table className="table">
                <thead><tr><th>Name</th><th>Domain</th><th>Auth</th></tr></thead>
                <tbody>
                  {envs.map((ev) => (
                    <tr key={ev.id}>
                      <td>
                        <strong>{ev.name}</strong>{' '}
                        {ev.isProduction && <span className="badge badge-fail">Prod</span>}
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>{ev.baseUrl}</td>
                      <td>
                        {ev.hasBasicAuth ? (
                          <span className="badge badge-pass"><Lock size={10} /> Encrypted</span>
                        ) : (
                          <span className="hint">None</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form onSubmit={addEnv} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Environment name</label>
                  <input className="input" value={envName} onChange={(e) => setEnvName(e.target.value)} placeholder="Staging" required />
                </div>
                <div className="field">
                  <label>Base domain</label>
                  <input className="input mono" value={envUrl} onChange={(e) => setEnvUrl(e.target.value)} placeholder="https://staging.example.com" required />
                </div>
                <div className="field">
                  <label>Basic Auth user (opt)</label>
                  <input className="input" value={envUser} onChange={(e) => setEnvUser(e.target.value)} />
                </div>
                <div className="field">
                  <label>Basic Auth pass (opt)</label>
                  <input className="input" type="password" value={envPass} onChange={(e) => setEnvPass(e.target.value)} />
                </div>
              </div>
              <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={envProd} onChange={(e) => setEnvProd(e.target.checked)} />
                Mark as Production (enables safety guardrails)
              </label>
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                <Plus size={13} /> Add environment
              </button>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
