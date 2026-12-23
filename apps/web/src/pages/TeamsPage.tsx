import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, KeyRound, Plus, Search, Settings, Users, X } from 'lucide-react';
import { api } from '../api/client';
import { Team, User } from '../types';
import { AppShell, StatusBadge } from '../components/Layout';

export function TeamsPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const navigate = useNavigate();
  const [teams, setTeams] = useState<Team[]>([]);
  const [myPending, setMyPending] = useState<any[]>([]);
  const [discover, setDiscover] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create team modal
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  // Request access modal
  const [requestTeam, setRequestTeam] = useState<any | null>(null);
  const [reqNote, setReqNote] = useState('');

  // Team settings modal (members, pending requests, Integration Vault)
  const [settingsTeamId, setSettingsTeamId] = useState<string | null>(null);
  const [teamDetail, setTeamDetail] = useState<any | null>(null);
  const [settingsTab, setSettingsTab] = useState<'members' | 'requests' | 'integrations'>('requests');

  // Integration form state
  const [bsUser, setBsUser] = useState('');
  const [bsKey, setBsKey] = useState('');
  const [bsLocal, setBsLocal] = useState(false);
  const [snykMode, setSnykMode] = useState<'probely_api' | 'snyk_rest'>('probely_api');
  const [snykToken, setSnykToken] = useState('');
  const [snykRegion, setSnykRegion] = useState('US');
  const [snykOrg, setSnykOrg] = useState('');
  const [snykBaseUrl, setSnykBaseUrl] = useState('https://api.probely.com');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [mine, disc] = await Promise.all([
        api<{ teams: Team[]; myPendingRequests: any[] }>('/api/teams'),
        api<{ teams: any[] }>(`/api/teams/discover?q=${encodeURIComponent(search)}`),
      ]);
      setTeams(mine.teams);
      setMyPending(mine.myPendingRequests);
      setDiscover(disc.teams);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load teams');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const res = await api<{ teams: any[] }>(`/api/teams/discover?q=${encodeURIComponent(search)}`);
    setDiscover(res.teams);
  };

  const handleCreateTeam = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api('/api/teams', {
        method: 'POST',
        body: JSON.stringify({ name: newName, description: newDesc }),
      });
      setShowCreate(false);
      setNewName('');
      setNewDesc('');
      setNotice('Team created successfully.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create team');
    }
  };

  const handleRequestAccess = async (e: FormEvent) => {
    e.preventDefault();
    if (!requestTeam) return;
    setError('');
    try {
      const res = await api<{ message: string }>(`/api/teams/${requestTeam.id}/request-access`, {
        method: 'POST',
        body: JSON.stringify({ note: reqNote }),
      });
      setRequestTeam(null);
      setReqNote('');
      setNotice(res.message);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request access');
    }
  };

  const openTeamSettings = async (teamId: string) => {
    setSettingsTeamId(teamId);
    const detail = await api<any>(`/api/teams/${teamId}`);
    setTeamDetail(detail);
    setSettingsTab(detail.pendingRequests?.length > 0 ? 'requests' : 'members');
  };

  const reviewRequest = async (reqId: string, decision: 'approve' | 'reject', role = 'member') => {
    if (!settingsTeamId) return;
    await api(`/api/teams/${settingsTeamId}/requests/${reqId}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, role }),
    });
    const detail = await api<any>(`/api/teams/${settingsTeamId}`);
    setTeamDetail(detail);
    await loadAll();
  };

  const saveBrowserStack = async (e: FormEvent) => {
    e.preventDefault();
    if (!settingsTeamId) return;
    await api(`/api/teams/${settingsTeamId}/integrations`, {
      method: 'PUT',
      body: JSON.stringify({
        provider: 'browserstack',
        config: { username: bsUser, accessKey: bsKey, localEnabled: bsLocal },
      }),
    });
    setBsKey('');
    setNotice('BrowserStack credentials encrypted & saved to Integration Vault.');
    const detail = await api<any>(`/api/teams/${settingsTeamId}`);
    setTeamDetail(detail);
  };

  const saveSnyk = async (e: FormEvent) => {
    e.preventDefault();
    if (!settingsTeamId) return;
    await api(`/api/teams/${settingsTeamId}/integrations`, {
      method: 'PUT',
      body: JSON.stringify({
        provider: 'snyk',
        config: {
          providerMode: snykMode,
          apiToken: snykToken,
          region: snykRegion,
          orgId: snykOrg,
          baseUrl: snykMode === 'probely_api' ? snykBaseUrl : undefined,
        },
      }),
    });
    setSnykToken('');
    setNotice('Snyk DAST credentials encrypted & saved to Integration Vault.');
    const detail = await api<any>(`/api/teams/${settingsTeamId}`);
    setTeamDetail(detail);
  };

  return (
    <AppShell user={user} onLogout={onLogout} crumbs={[{ label: 'Teams' }]}>
      <div className="page-header">
        <div>
          <h1>Select a team workspace</h1>
          <p className="page-subtitle">
            Projects, baselines, and scan reports are strictly isolated per team. Select a team below,
            create a new workspace, or request access to an existing team.
          </p>
        </div>
        <div className="header-actions">
          <button id="btn-create-team" className="btn btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={15} /> Create team
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}
      {notice && <div className="alert alert-success" style={{ marginBottom: 16 }}>{notice}</div>}

      <div className="section-title">
        <span>Your teams ({teams.length})</span>
      </div>

      {loading ? (
        <div className="card hint">Loading workspaces…</div>
      ) : teams.length === 0 ? (
        <div className="empty-state">
          <h3>You aren’t a member of any team yet</h3>
          <p style={{ marginBottom: 16 }}>Create your own QA team or request access to an existing team below.</p>
          <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={15} /> Create first team
          </button>
        </div>
      ) : (
        <div className="grid-2">
          {teams.map((t) => (
            <div key={t.id} className="card card-interactive" onClick={() => navigate(`/teams/${t.id}/projects`)}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div>
                  <h3 style={{ fontSize: 17 }}>{t.name}</h3>
                  <span className="mono hint">@{t.slug}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="badge badge-brand">{t.role.replace('_', ' ')}</span>
                  {(t.role === 'owner' || t.role === 'admin') && (
                    <button
                      className="btn btn-ghost btn-sm"
                      title="Team settings & Integration Vault"
                      onClick={(e) => {
                        e.stopPropagation();
                        openTeamSettings(t.id);
                      }}
                    >
                      <Settings size={14} />
                      {t.pending_requests > 0 && <span className="badge badge-warn">{t.pending_requests}</span>}
                    </button>
                  )}
                </div>
              </div>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 10, minHeight: 38 }}>
                {t.description || 'Team QA automation workspace.'}
              </p>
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
                  {t.project_count} project{t.project_count === 1 ? '' : 's'} · {t.member_count} member{t.member_count === 1 ? '' : 's'}
                </span>
                <span style={{ color: 'var(--brand)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Open projects <ArrowRight size={13} />
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {myPending.length > 0 && (
        <>
          <div className="spacer-lg" />
          <div className="section-title">Your pending access requests</div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Team</th><th>Note</th><th>Status</th></tr>
              </thead>
              <tbody>
                {myPending.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.team_name}</strong> <span className="mono hint">@{r.team_slug}</span></td>
                    <td>{r.note || '—'}</td>
                    <td><StatusBadge status={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="spacer-lg" />
      <div className="section-title">
        <span>Request access to an existing team</span>
        <form onSubmit={handleSearch} className="form-row">
          <input
            className="input"
            style={{ width: 220 }}
            placeholder="Search teams…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="btn btn-secondary btn-sm" type="submit">
            <Search size={13} /> Search
          </button>
        </form>
      </div>

      {discover.length === 0 ? (
        <div className="card hint">No other teams available to request access.</div>
      ) : (
        <div className="grid-3">
          {discover.map((d) => (
            <div key={d.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <h4 style={{ fontSize: 15 }}>{d.name}</h4>
                <span className="mono hint">@{d.slug} · {d.member_count} member{d.member_count === 1 ? '' : 's'}</span>
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', flex: 1 }}>
                {d.description || 'Existing QA team workspace.'}
              </p>
              {d.request_status === 'pending' ? (
                <span className="badge badge-warn">Request pending approval</span>
              ) : (
                <button className="btn btn-secondary btn-sm" onClick={() => setRequestTeam(d)}>
                  Request access
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Create Team Modal */}
      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h3>Create a new team</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowCreate(false)}><X size={16} /></button>
            </div>
            <form onSubmit={handleCreateTeam} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field">
                <label htmlFor="team-name">Team name</label>
                <input id="team-name" className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Checkout QA Squad" required />
              </div>
              <div className="field">
                <label htmlFor="team-desc">Description</label>
                <textarea id="team-desc" className="textarea" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="What applications or services does this team test?" />
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
                <button id="btn-submit-team" type="submit" className="btn btn-primary">Create team</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Request Access Modal */}
      {requestTeam && (
        <div className="modal-backdrop" onClick={() => setRequestTeam(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <div className="modal-header">
              <h3>Request access to {requestTeam.name}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setRequestTeam(null)}><X size={16} /></button>
            </div>
            <form onSubmit={handleRequestAccess} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field">
                <label>Message for team admin (optional)</label>
                <textarea className="textarea" value={reqNote} onChange={(e) => setReqNote(e.target.value)} placeholder="Hi, I'm joining QA regression for Q1 release..." />
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setRequestTeam(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Send request</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Team Settings & Encrypted Integration Vault Modal */}
      {settingsTeamId && teamDetail && (
        <div className="modal-backdrop" onClick={() => setSettingsTeamId(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720 }}>
            <div className="modal-header">
              <div>
                <h3>{teamDetail.team.name} — Settings</h3>
                <span className="hint">Manage team members, access approvals, and encrypted tool credentials.</span>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => setSettingsTeamId(null)}><X size={16} /></button>
            </div>

            <div className="tabs">
              <button className={`tab ${settingsTab === 'requests' ? 'active' : ''}`} onClick={() => setSettingsTab('requests')}>
                Access Requests ({teamDetail.pendingRequests.length})
              </button>
              <button className={`tab ${settingsTab === 'members' ? 'active' : ''}`} onClick={() => setSettingsTab('members')}>
                <Users size={13} /> Members ({teamDetail.members.length})
              </button>
              <button className={`tab ${settingsTab === 'integrations' ? 'active' : ''}`} onClick={() => setSettingsTab('integrations')}>
                <KeyRound size={13} /> Integration Vault
              </button>
            </div>

            {settingsTab === 'requests' && (
              teamDetail.pendingRequests.length === 0 ? (
                <div className="hint" style={{ padding: 16 }}>No pending access requests.</div>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>User</th><th>Note</th><th>Actions</th></tr></thead>
                    <tbody>
                      {teamDetail.pendingRequests.map((r: any) => (
                        <tr key={r.id}>
                          <td><strong>{r.user_name}</strong><div className="hint">{r.user_email}</div></td>
                          <td>{r.note || '—'}</td>
                          <td>
                            <div className="form-row">
                              <button className="btn btn-primary btn-sm" onClick={() => reviewRequest(r.id, 'approve', 'member')}>Approve</button>
                              <button className="btn btn-danger btn-sm" onClick={() => reviewRequest(r.id, 'reject')}>Reject</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {settingsTab === 'members' && (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead>
                  <tbody>
                    {teamDetail.members.map((m: any) => (
                      <tr key={m.id}>
                        <td><strong>{m.name}</strong></td>
                        <td className="mono">{m.email}</td>
                        <td><span className="badge badge-brand">{m.role}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {settingsTab === 'integrations' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                <form onSubmit={saveBrowserStack} className="card" style={{ padding: 16 }}>
                  <div className="section-title">
                    <span>BrowserStack Accessibility SDK</span>
                    {teamDetail.integrations.some((i: any) => i.provider === 'browserstack')
                      ? <span className="badge badge-pass">Configured</span>
                      : <span className="badge badge-neutral">Not set</span>}
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label>Username</label>
                      <input className="input" value={bsUser} onChange={(e) => setBsUser(e.target.value)} placeholder="your_bs_username" required />
                    </div>
                    <div className="field">
                      <label>Access Key (encrypted at rest)</label>
                      <input className="input" type="password" value={bsKey} onChange={(e) => setBsKey(e.target.value)} placeholder="••••••••••••" required />
                    </div>
                  </div>
                  <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input type="checkbox" checked={bsLocal} onChange={(e) => setBsLocal(e.target.checked)} />
                      Enable BrowserStack Local by default
                    </label>
                    <button type="submit" className="btn btn-primary btn-sm">Save BrowserStack</button>
                  </div>
                </form>

                <form onSubmit={saveSnyk} className="card" style={{ padding: 16 }}>
                  <div className="section-title">
                    <span>Snyk DAST (API &amp; Web)</span>
                    {teamDetail.integrations.some((i: any) => i.provider === 'snyk')
                      ? <span className="badge badge-pass">Configured</span>
                      : <span className="badge badge-neutral">Simulated Preview</span>}
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label>API Mode</label>
                      <select className="select" value={snykMode} onChange={(e) => setSnykMode(e.target.value as any)}>
                        <option value="probely_api">Snyk API &amp; Web (Probely REST API)</option>
                        <option value="snyk_rest">Snyk Regional REST API (Service Account)</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>API Token (encrypted at rest)</label>
                      <input className="input" type="password" value={snykToken} onChange={(e) => setSnykToken(e.target.value)} placeholder="••••••••••••" required />
                    </div>
                    {snykMode === 'probely_api' ? (
                      <div className="field">
                        <label>API Base URL</label>
                        <input className="input mono" value={snykBaseUrl} onChange={(e) => setSnykBaseUrl(e.target.value)} />
                      </div>
                    ) : (
                      <>
                        <div className="field">
                          <label>Region</label>
                          <select className="select" value={snykRegion} onChange={(e) => setSnykRegion(e.target.value)}>
                            <option value="US">US (api.snyk.io)</option>
                            <option value="US-02">US-02 (api.us.snyk.io)</option>
                            <option value="EU">EU (api.eu.snyk.io)</option>
                            <option value="AU">AU (api.au.snyk.io)</option>
                          </select>
                        </div>
                        <div className="field">
                          <label>Snyk Org ID</label>
                          <input className="input mono" value={snykOrg} onChange={(e) => setSnykOrg(e.target.value)} placeholder="xxxxxxxx-xxxx-..." />
                        </div>
                      </>
                    )}
                  </div>
                  <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                    <button type="submit" className="btn btn-primary btn-sm">Save Snyk Credentials</button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
