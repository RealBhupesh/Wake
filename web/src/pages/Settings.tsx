import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, callAction, friendlyError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Shell } from '../components/Shell';
import { Alert, Button, Card } from '../components/ui';
import { useMyState } from '../hooks/useMyState';
import { useOnline } from '../hooks/useOnline';

export function Settings(): JSX.Element {
  const { state, loading, refreshing, error, refresh } = useMyState();
  const { user, signOut } = useAuth();
  const online = useOnline();
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState<string | null>(null);
  const pair = state?.pair;
  const pending = pair?.status === 'PENDING';
  const partner = state?.role === 'receiver' ? pair?.controllerDisplayName : pair?.receiverDisplayName;
  const action = pending ? 'Cancel request' : 'Remove pairing';

  async function unpair(): Promise<void> {
    if (!pair || busy || !online) return;
    const prompt = pending
      ? `Cancel the request to pair with ${partner}? You’ll need a new code to try again.`
      : `Remove the pairing with ${partner}? Remote wake-ups will require a new code and approval.`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setActionError(null);
    try {
      await callAction('revokePair', { pairId: pair.pairId });
      setRemoved(pending ? 'Pairing request canceled.' : 'Pairing removed.');
    } catch (cause) {
      if (cause instanceof ApiError && cause.reason === 'PAIR_REVOKED') {
        setRemoved('This pairing is no longer active.');
      } else {
        setActionError(friendlyError(cause));
      }
    } finally {
      await refresh();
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
            <dd>{loading ? 'Checking…' : error ? 'Could not verify' : pair ? `${partner} · ${pair.status.toLowerCase()}` : 'None'}</dd>
          </div>
        </dl>
        {!online && <Alert kind="warn">You’re offline. Reconnect to check or change your pairing.</Alert>}
        {error && online && (
          <>
            <Alert>{error}</Alert>
            <Button onClick={() => void refresh()} disabled={refreshing} variant="ghost" full>Try again</Button>
          </>
        )}
        {actionError && <Alert>{actionError}</Alert>}
        {removed && !pair && <Alert kind="info">{removed}</Alert>}
      </Card>
      {!error && pair && (pending || pair.status === 'ACTIVE') ? (
        <Card>
          <h2 className="card-lead">{pending ? 'Waiting for approval' : 'Unpair'}</h2>
          <p className="muted">
            {pending
              ? 'A request must be approved on the Android phone before it can ring.'
              : 'Removing access prevents new wake-ups. An alarm already ringing can be stopped on Android.'}
          </p>
          <Button variant="danger" onClick={() => void unpair()} disabled={busy || !online || refreshing} full>
            {busy ? 'Updating…' : action}
          </Button>
        </Card>
      ) : state?.role === 'controller' && !error && !pair ? (
        <Link className="btn btn-primary btn-full" to="/pair">Enter a pairing code</Link>
      ) : null}
      <Card>
        <h2 className="card-lead">Account</h2>
        <p className="muted">Signing out on this device does not remove your pairing.</p>
        <Button variant="ghost" onClick={() => void signOut()} disabled={busy} full>
          Sign out
        </Button>
      </Card>
      <Card>
        <h2 className="card-lead">Privacy</h2>
        <p className="muted">
          WakeMate stores your account identity, the pairing, the Android phone’s push token and wake-up attempts.
          It does not use location, microphone, contacts or camera access.
        </p>
      </Card>
    </Shell>
  );
}
