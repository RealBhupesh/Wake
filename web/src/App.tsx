import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import { Alert, Button, Card } from './components/ui';
import { Dashboard } from './pages/Dashboard';
import { Install } from './pages/Install';
import { Pair } from './pages/Pair';
import { Settings } from './pages/Settings';
import { SignIn } from './pages/SignIn';

function Splash(): JSX.Element {
  return (
    <div className="app app-centered">
      <main className="app-main narrow">
        <div className="hero">
          <img className="brand-icon brand-icon-large pulse" src="/icons/icon-512.png" alt="" aria-hidden="true" width={64} height={64} />
          <p className="muted" role="status">Checking your account…</p>
        </div>
      </main>
    </div>
  );
}

function PairRoute(): JSX.Element {
  const navigate = useNavigate();
  return <Pair onPaired={() => navigate('/', { replace: true })} />;
}

export function App(): JSX.Element {
  const { user, loading, role, approved, error, retry, signOut } = useAuth();

  if (loading) return <Splash />;
  if (error || (user && !approved)) {
    return (
      <div className="app app-centered">
        <main className="app-main narrow">
          <Card>
            <h1 className="page-title">WakeMate</h1>
            <Alert>{error ?? 'This account is not approved. Ask the owner to grant access or use a different account.'}</Alert>
            <Button onClick={retry} full>Check again</Button>
            {user && <Button variant="ghost" onClick={() => void signOut()} full>Sign out</Button>}
          </Card>
        </main>
      </div>
    );
  }
  if (!user) return <SignIn />;

  return (
    <BrowserRouter key={user.uid}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        {role === 'controller' && <Route path="/pair" element={<PairRoute />} />}
        <Route path="/settings" element={<Settings />} />
        <Route path="/install" element={<Install />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
