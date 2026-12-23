import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { api } from './api/client';
import { User } from './types';
import { AuthPage } from './pages/AuthPage';
import { TeamsPage } from './pages/TeamsPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { TestingHubPage } from './pages/TestingHubPage';
import { ContentTestingPage } from './pages/ContentTestingPage';
import { VisualTestingPage } from './pages/VisualTestingPage';
import { TagAuditPage } from './pages/TagAuditPage';
import { AccessibilityPage } from './pages/AccessibilityPage';
import { SecurityPage } from './pages/SecurityPage';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    api<{ user: User | null }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#667085', fontFamily: 'Inter, sans-serif' }}>
        Loading iQHub…
      </div>
    );
  }

  const guard = (el: JSX.Element) => (user ? el : <Navigate to="/login" replace />);

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/teams" replace /> : <AuthPage mode="login" onAuthSuccess={setUser} />} />
        <Route path="/register" element={user ? <Navigate to="/teams" replace /> : <AuthPage mode="register" onAuthSuccess={setUser} />} />
        <Route path="/forgot-password" element={<AuthPage mode="forgot" onAuthSuccess={setUser} />} />
        <Route path="/reset-password" element={<AuthPage mode="reset" onAuthSuccess={setUser} />} />

        <Route path="/teams" element={guard(<TeamsPage user={user!} onLogout={() => setUser(null)} />)} />
        <Route path="/teams/:teamId/projects" element={guard(<ProjectsPage user={user!} onLogout={() => setUser(null)} />)} />
        <Route path="/teams/:teamId/projects/:projectId" element={guard(<TestingHubPage user={user!} onLogout={() => setUser(null)} />)} />
        <Route path="/teams/:teamId/projects/:projectId/content" element={guard(<ContentTestingPage user={user!} onLogout={() => setUser(null)} />)} />
        <Route path="/teams/:teamId/projects/:projectId/visual" element={guard(<VisualTestingPage user={user!} onLogout={() => setUser(null)} />)} />
        <Route path="/teams/:teamId/projects/:projectId/tags" element={guard(<TagAuditPage user={user!} onLogout={() => setUser(null)} />)} />
        <Route path="/teams/:teamId/projects/:projectId/accessibility" element={guard(<AccessibilityPage user={user!} onLogout={() => setUser(null)} />)} />
        <Route path="/teams/:teamId/projects/:projectId/security" element={guard(<SecurityPage user={user!} onLogout={() => setUser(null)} />)} />

        <Route path="*" element={<Navigate to={user ? '/teams' : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
  );
}
