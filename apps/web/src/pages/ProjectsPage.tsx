import { FormEvent, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Globe, Lock, Plus, Trash2, X } from 'lucide-react';
import { api, formatRelative } from '../api/client';
import { ProjectSummary, User } from '../types';
import { AppShell } from '../components/Layout';

interface EnvDraft {
  name: string;
  baseUrl: string;
  isProduction: boolean;
  basicAuthUsername: string;
  basicAuthPassword: string;
}

export function ProjectsPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { teamId } = useParams<{ teamId: string }>();
  const navigate = useNavigate();
  const [teamName, setTeamName] = useState('Team');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Create Project modal
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [urlText, setUrlText] = useState('/\n/pricing\n/contact');
  const [envs, setEnvs] = useState<EnvDraft[]>([
    { name: 'Dev', baseUrl: 'https://dev.example.com', isProduction: false, basicAuthUsername: '', basicAuthPassword: '' },
    { name: 'QA', baseUrl: 'https://qa.example.com', isProduction: false, basicAuthUsername: '', basicAuthPassword: '' },
    { name: 'UAT', baseUrl: 'https://uat.example.com', isProduction: false, basicAuthUsername: '', basicAuthPassword: '' },
    { name: 'Production', baseUrl: 'https://www.example.com', isProduction: true, basicAuthUsername: '', basicAuthPassword: '' },
  ]);

  const load = async () => {
    if (!teamId) return;
    setLoading(true);
    setError('');
    try {
      const [td, pr] = await Promise.all([
        api<any>(`/api/teams/${teamId}`),
        api<{ projects: ProjectSummary[] }>(`/api/teams/${teamId}/projects`),
      ]);
      setTeamName(td.team.name);
      setProjects(pr.projects);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load team projects');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [teamId]);

  const updateEnv = (idx: number, patch: Partial<EnvDraft>) => {
    setEnvs((prev) => prev.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  };

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!teamId) return;
    setError('');
    const urls = urlText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [path, label] = line.split(',').map((s) => s.trim());
        return { path, label: label || path };
      });
    try {
      const res = await api<{ id: string }>(`/api/teams/${teamId}/projects`, {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          environments: envs.filter((ev) => ev.name.trim() && ev.baseUrl.trim()),
          urls,
        }),
      });
      setShowCreate(false);
      navigate(`/teams/${teamId}/projects/${res.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    }
  };

  return (
    <AppShell
      user={user}
      onLogout={onLogout}
      crumbs={[
        { label: 'Teams', to: '/teams' },
        { label: teamName },
      ]}
    >
      <div className="page-header">
        <div>
          <h1>{teamName} — Projects</h1>
          <p className="page-subtitle">
            Each project defines its list of URLs, environments (Dev, QA, UAT, Production), domain mappings, and encrypted Basic Auth credentials.
          </p>
        </div>
        <div className="header-actions">
          <button id="btn-create-project" className="btn btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={15} /> New project
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}

      {loading ? (
        <div className="card hint">Loading projects…</div>
      ) : projects.length === 0 ? (
        <div className="empty-state">
          <h3>No projects under {teamName} yet</h3>
          <p style={{ marginBottom: 16 }}>Create your first project with URLs, environments, and domains to launch automated tests.</p>
          <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={15} /> Create project
          </button>
        </div>
      ) : (
        <div className="grid-2">
          {projects.map((p) => (
            <div
              key={p.id}
              className="card card-interactive"
              onClick={() => navigate(`/teams/${teamId}/projects/${p.id}`)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <h3 style={{ fontSize: 17 }}>{p.name}</h3>
                <span className="badge badge-neutral tabular">{p.run_count} runs</span>
              </div>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 8, minHeight: 38 }}>
                {p.description || 'No description provided.'}
              </p>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                {p.tags.map((tag) => (
                  <span key={tag} className="badge badge-brand">{tag}</span>
                ))}
              </div>
              <div
                style={{
                  marginTop: 14,
                  paddingTop: 12,
                  borderTop: '1px solid var(--border-subtle)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                }}
              >
                <span className="tabular">
                  <Globe size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                  {p.env_count} envs · {p.url_count} URLs · Last run: {formatRelative(p.last_run_at)}
                </span>
                <span style={{ color: 'var(--brand)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Open hub <ArrowRight size={13} />
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760 }}>
            <div className="modal-header">
              <div>
                <h3>Create new project</h3>
                <span className="hint">Configure environments, domains, optional Basic Auth, and target URL paths.</span>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowCreate(false)}><X size={16} /></button>
            </div>
            <form onSubmit={handleCreateProject} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="prj-name">Project name</label>
                  <input id="prj-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer Portal Web" required />
                </div>
                <div className="field">
                  <label htmlFor="prj-desc">Description</label>
                  <input id="prj-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Main marketing & account portal" />
                </div>
              </div>

              <div>
                <div className="section-title">
                  <span>Environments &amp; Domains (Basic Auth encrypted at rest)</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setEnvs((prev) => [...prev, { name: '', baseUrl: '', isProduction: false, basicAuthUsername: '', basicAuthPassword: '' }])
                    }
                  >
                    <Plus size={12} /> Add env
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {envs.map((ev, idx) => (
                    <div key={idx} className="card" style={{ padding: 12, background: 'var(--bg-subtle)' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr 1fr 1fr auto', gap: 8, alignItems: 'center' }}>
                        <input className="input" placeholder="Env name" value={ev.name} onChange={(e) => updateEnv(idx, { name: e.target.value })} required />
                        <input className="input mono" placeholder="https://qa.example.com" value={ev.baseUrl} onChange={(e) => updateEnv(idx, { baseUrl: e.target.value })} required />
                        <input className="input" placeholder="Basic Auth user (opt)" value={ev.basicAuthUsername} onChange={(e) => updateEnv(idx, { basicAuthUsername: e.target.value })} />
                        <input className="input" type="password" placeholder="Password (opt)" value={ev.basicAuthPassword} onChange={(e) => updateEnv(idx, { basicAuthPassword: e.target.value })} />
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEnvs((prev) => prev.filter((_, i) => i !== idx))}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <div style={{ marginTop: 6, display: 'flex', gap: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <input type="checkbox" checked={ev.isProduction} onChange={(e) => updateEnv(idx, { isProduction: e.target.checked })} />
                          Production environment (enables safety guardrails)
                        </label>
                        {ev.basicAuthUsername && ev.basicAuthPassword && (
                          <span style={{ color: 'var(--pass-fg)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Lock size={11} /> Will encrypt Basic Auth
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="field">
                <label htmlFor="prj-urls">URL paths (one per line, optional `, Label`)</label>
                <textarea
                  id="prj-urls"
                  className="textarea mono"
                  value={urlText}
                  onChange={(e) => setUrlText(e.target.value)}
                  placeholder={'/\n/pricing, Pricing Plans\n/checkout, Checkout Flow'}
                />
                <span className="hint">Relative paths are mapped automatically across every environment domain.</span>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
                <button id="btn-submit-project" type="submit" className="btn btn-primary">Create project</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
