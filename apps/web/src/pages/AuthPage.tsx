import { FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ShieldCheck } from 'lucide-react';
import { api } from '../api/client';
import { User } from '../types';

export function AuthPage({
  mode,
  onAuthSuccess,
}: {
  mode: 'login' | 'register' | 'forgot' | 'reset';
  onAuthSuccess: (user: User) => void;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState(params.get('token') || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [devResetUrl, setDevResetUrl] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setDevResetUrl('');
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await api<{ user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onAuthSuccess(res.user);
        navigate('/teams');
      } else if (mode === 'register') {
        const res = await api<{ user: User }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ name, email, password }),
        });
        onAuthSuccess(res.user);
        navigate('/teams');
      } else if (mode === 'forgot') {
        const res = await api<{ message: string; devResetUrl?: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setNotice(res.message);
        if (res.devResetUrl) setDevResetUrl(res.devResetUrl);
      } else if (mode === 'reset') {
        const res = await api<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token, password }),
        });
        setNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const fillDemo = () => {
    setEmail('demo@iqhub.local');
    setPassword('DemoPass123!');
  };

  return (
    <div className="auth-page">
      <section className="auth-hero">
        <div>
          <div className="brand-mark" style={{ color: '#fff', fontSize: 20, marginBottom: 42 }}>
            <span className="brand-icon" style={{ background: 'rgba(255,255,255,0.2)', width: 34, height: 34 }}>
              <ShieldCheck size={19} />
            </span>
            <span>iQHub</span>
          </div>
          <h1>Automate every QA check from one workspace.</h1>
          <p>
            Run content baselines, Percy-style visual diffs, GTM and Adobe Analytics tag audits,
            BrowserStack accessibility checks, and Snyk DAST scans across every team environment.
          </p>

          <div className="auth-feature-list">
            {[
              'Content & link baselines with cross-environment diffing',
              'Multi-viewport visual regression reviews and approvals',
              'GTM, GA4 & Adobe Analytics tag auditing with fix suggestions',
              'BrowserStack Accessibility SDK & Snyk DAST scan orchestration',
            ].map((item) => (
              <div className="auth-feature-item" key={item}>
                <span className="auth-feature-dot">
                  <Check size={13} strokeWidth={3} />
                </span>
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>
        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.68)' }}>
          Team-isolated workspaces · AES-256-GCM encrypted credentials · Self-hosted ready
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          <h2>
            {mode === 'login' && 'Sign in to iQHub'}
            {mode === 'register' && 'Create your account'}
            {mode === 'forgot' && 'Reset your password'}
            {mode === 'reset' && 'Set a new password'}
          </h2>
          <p className="hint">
            {mode === 'login' && 'Access your team workspaces and automated testing dashboards.'}
            {mode === 'register' && 'Register to create a team or request access to an existing one.'}
            {mode === 'forgot' && 'Enter your account email to generate a secure password reset link.'}
            {mode === 'reset' && 'Paste your reset token and choose a new password (min 8 characters).'}
          </p>

          {error && <div className="alert alert-error" style={{ marginTop: 14 }}>{error}</div>}
          {notice && (
            <div className="alert alert-success" style={{ marginTop: 14, flexDirection: 'column', gap: 6 }}>
              <span>{notice}</span>
              {devResetUrl && (
                <a href={devResetUrl} className="mono" style={{ fontSize: 11, wordBreak: 'break-all' }}>
                  {devResetUrl}
                </a>
              )}
            </div>
          )}

          <form onSubmit={submit}>
            {mode === 'register' && (
              <div className="field">
                <label htmlFor="auth-name">Full name</label>
                <input
                  id="auth-name"
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Maya Nair"
                  required
                />
              </div>
            )}

            {mode !== 'reset' && (
              <div className="field">
                <label htmlFor="auth-email">Work email</label>
                <input
                  id="auth-email"
                  className="input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  required
                />
              </div>
            )}

            {mode === 'reset' && (
              <div className="field">
                <label htmlFor="auth-token">Reset token</label>
                <input
                  id="auth-token"
                  className="input mono"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  required
                />
              </div>
            )}

            {mode !== 'forgot' && (
              <div className="field">
                <label htmlFor="auth-password">
                  {mode === 'reset' ? 'New password' : 'Password'}
                </label>
                <input
                  id="auth-password"
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Enter password' : 'Minimum 8 characters'}
                  minLength={mode === 'login' ? 1 : 8}
                  required
                />
              </div>
            )}

            <button
              id="btn-auth-submit"
              className="btn btn-primary btn-lg"
              type="submit"
              disabled={busy}
            >
              {busy
                ? 'Please wait…'
                : mode === 'login'
                ? 'Sign in'
                : mode === 'register'
                ? 'Create account'
                : mode === 'forgot'
                ? 'Send reset link'
                : 'Update password'}
            </button>
          </form>

          {mode === 'login' && (
            <div className="demo-box">
              <div>
                <strong>Demo workspace:</strong>{' '}
                <span className="mono">demo@iqhub.local</span> / <span className="mono">DemoPass123!</span>
              </div>
              <button id="btn-fill-demo" type="button" className="btn btn-secondary btn-sm" onClick={fillDemo}>
                Fill
              </button>
            </div>
          )}

          <div style={{ marginTop: 20, display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            {mode === 'login' && (
              <>
                <Link to="/register">Create account</Link>
                <Link to="/forgot-password">Forgot password?</Link>
              </>
            )}
            {mode === 'register' && <Link to="/login">Already have an account? Sign in</Link>}
            {(mode === 'forgot' || mode === 'reset') && <Link to="/login">Back to sign in</Link>}
          </div>
        </div>
      </section>
    </div>
  );
}
