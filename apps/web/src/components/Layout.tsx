import { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, LogOut, ShieldCheck } from 'lucide-react';
import { User } from '../types';
import { api } from '../api/client';

export interface Crumb {
  label: string;
  to?: string;
}

export function AppShell({
  user,
  onLogout,
  crumbs = [],
  children,
}: {
  user: User;
  onLogout: () => void;
  crumbs?: Crumb[];
  children: ReactNode;
}) {
  const navigate = useNavigate();

  const handleLogout = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    onLogout();
    navigate('/login');
  };

  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <Link to="/teams" className="brand-mark" id="nav-brand-home">
            <span className="brand-icon">
              <ShieldCheck size={16} strokeWidth={2.4} />
            </span>
            <span>iQHub</span>
          </Link>
          {crumbs.length > 0 && (
            <nav className="breadcrumbs" aria-label="Breadcrumb">
              {crumbs.map((c, idx) => (
                <span key={idx} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <ChevronRight size={14} />
                  {c.to && idx < crumbs.length - 1 ? (
                    <Link to={c.to}>{c.label}</Link>
                  ) : (
                    <span className="crumb-current">{c.label}</span>
                  )}
                </span>
              ))}
            </nav>
          )}
        </div>

        <div className="topbar-right">
          <div className="user-chip" title={user.email}>
            <span className="avatar">{initials}</span>
            <span>{user.name}</span>
          </div>
          <button
            id="btn-logout"
            className="btn btn-ghost btn-sm"
            onClick={handleLogout}
            title="Sign out"
          >
            <LogOut size={14} />
            <span>Sign out</span>
          </button>
        </div>
      </header>
      <main className="page-container">{children}</main>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  let cls = 'badge-neutral';
  let label = status.replace(/_/g, ' ');
  if (['passed', 'completed', 'approved', 'auto_passed', 'fixed', 'fired', 'baseline_created'].includes(s)) {
    cls = 'badge-pass';
  } else if (['changed', 'warning', 'unreviewed', 'pending', 'medium', 'moderate', 'accepted_risk'].includes(s)) {
    cls = 'badge-warn';
  } else if (['failed', 'error', 'critical', 'high', 'missing', 'serious', 'rejected', 'changes_requested'].includes(s)) {
    cls = 'badge-fail';
  } else if (['running', 'queued', 'new_baseline', 'info', 'low', 'minor'].includes(s)) {
    cls = 'badge-info';
  } else if (['skipped_safe', 'ignored', 'false_positive', 'no_baseline'].includes(s)) {
    cls = 'badge-neutral';
  }
  return <span className={`badge ${cls}`}>{label}</span>;
}
