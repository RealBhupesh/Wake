import { useState } from 'react';
import { ApiError, callAction, friendlyError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Shell } from '../components/Shell';
import { Alert, Button, Card } from '../components/ui';
import { useMyState } from '../hooks/useMyState';

export function Settings(): JSX.Element {
  const { state, refresh } = useMyState();
  const { user, signOut } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function unpair(): Promise<void> {
    if (!state?.pair) return;
    if (!window.confirm('Remove this pairing? You will not be able to ring his alarm until he pairs with you again.')) return;
    setBusy(true);
    setError(null);
    try {
      await callAction('revokePair', { pairId: state.pair.pairId });
      await refresh();
    } catch (cause) {
      if (cause instanceof ApiError && cause.reason === 'PAIR_REVOKED') {
        await refresh();
      } else {
        setError(friendlyError(cause));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Settings">
      <Card>
        <dl className="facts">
          <div>
            <dt>Signed in as</dt>
            <dd>{user?.email ?? '—'}</dd>
          </div>
          <div>
            <dt>Pairing</dt>
            <dd>{state?.pair ? `${state.pair.receiverDisplayName} · ${state.pair.status.toLowerCase()}` : 'None'}</dd>
          </div>
        </dl>
      </Card>
      {error ? <Alert>{error}</Alert> : null}
      {state?.pair && state.pair.status === 'ACTIVE' ? (
        <Card>
          <p className="card-lead">Unpair</p>
          <p className="muted">Removes your authority to ring his alarm. He can pair with someone else afterwards.</p>
          <Button variant="danger" onClick={() => void unpair()} disabled={busy} full>
            {busy ? 'Removing…' : 'Remove pairing'}
          </Button>
        </Card>
      ) : null}
      <Card>
        <p className="card-lead">Account</p>
        <p className="muted">Signing out clears this page&apos;s state. Nothing is stored on this device.</p>
        <Button variant="ghost" onClick={() => void signOut()} full>
          Sign out
        </Button>
      </Card>
      <Card>
        <p className="card-lead">Privacy</p>
        <p className="muted">
          WakeMate stores your account identity, the pairing, the phone&apos;s push token and the wake-up attempts. It does
          not use location, microphone, contacts or the camera. Alarm logs are kept for 30 days.
        </p>
      </Card>
    </Shell>
  );
}
