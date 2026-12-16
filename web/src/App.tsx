import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import { Alert, Card } from './components/ui';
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
          <p className="muted">Loading…</p>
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
  const { user, loading, approved } = useAuth();

  if (loading) return <Splash />;
  if (!user) return <SignIn />;

  if (!approved) {
    return (
      <div className="app app-centered">
        <main className="app-main narrow">
          <Card>
            <Alert>This account has not been approved for WakeMate. Ask the owner to provision it.</Alert>
          </Card>
        </main>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/pair" element={<PairRoute />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/install" element={<Install />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
