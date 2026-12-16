import { FormEvent, useState } from 'react';
import { ApiError, callAction, friendlyError } from '../api/client';
import { RedeemResult } from '../api/types';
import { Shell } from '../components/Shell';
import { Alert, Button, Card, Field } from '../components/ui';

export function Pair({ onPaired }: { onPaired: () => void }): JSX.Element {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '');

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await callAction<RedeemResult>('redeemPairCode', { code: normalized });
      if (result.status === 'ACTIVE') {
        onPaired();
        return;
      }
      setPending(result.receiverDisplayName);
    } catch (cause) {
      if (cause instanceof ApiError && cause.reason === 'INVALID_INVITE') {
        setError('That code is not valid or has expired. Ask him to generate a new one.');
      } else if (cause instanceof ApiError && cause.reason === 'RATE_LIMITED') {
        setError('Too many attempts. Wait a few minutes and try again.');
      } else {
        setError(friendlyError(cause));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Pair with his phone">
      {pending ? (
        <Card>
          <p className="card-lead">Waiting for approval</p>
          <p className="muted">
            {pending} needs to approve this pairing on the Android app. Keep this page open, it will update by itself.
          </p>
          <Button onClick={onPaired} variant="ghost" full>
            Check again
          </Button>
        </Card>
      ) : (
        <Card>
          <form onSubmit={onSubmit} className="stack">
            <p className="muted">Enter the 8-character code shown on his phone. It works once and expires in 10 minutes.</p>
            <Field
              label="Pairing code"
              value={normalized}
              onChange={setCode}
              placeholder="ABCD2345"
              maxLength={8}
              autoComplete="one-time-code"
            />
            {error ? <Alert>{error}</Alert> : null}
            <Button type="submit" disabled={busy || normalized.length !== 8} full>
              {busy ? 'Checking…' : 'Redeem code'}
            </Button>
          </form>
        </Card>
      )}
    </Shell>
  );
}
