import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, callAction, friendlyError } from '../api/client';
import { RedeemResult } from '../api/types';
import { Shell } from '../components/Shell';
import { Alert, Button, Card } from '../components/ui';
import { useOnline } from '../hooks/useOnline';

export function Pair({ onPaired }: { onPaired: () => void }): JSX.Element {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const online = useOnline();

  // Match the server alphabet. Strip separators before checking the length so
  // pasting a grouped code from Messages does not lose its final character.
  const invalid = /[^A-HJ-NP-Z2-9]/.test(code) || code.length > 8;
  const canSubmit = online && !busy && !invalid && code.length === 8;

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await callAction<RedeemResult>('redeemPairCode', { code });
      // Pending and active pairings both live on the server. The dashboard
      // checks for approval and restores this flow even after a page reload.
      onPaired();
    } catch (cause) {
      if (cause instanceof ApiError && cause.reason === 'INVALID_INVITE') {
        setError('That code is invalid, expired or already used. Check Wake for a pending request or ask for a new code.');
      } else if (cause instanceof ApiError && cause.reason === 'RATE_LIMITED') {
        setError('Too many attempts. Wait 10 minutes, then ask for a new code.');
      } else if (cause instanceof ApiError && cause.reason === 'NETWORK') {
        setError('Could not confirm your request. Check Wake when you reconnect before trying another code.');
      } else {
        setError(friendlyError(cause));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell title="Pair with a phone">
      <Card>
        <form onSubmit={onSubmit} className="stack">
          <p className="muted" id="pair-help">
            Ask your friend to open Pairing on Android and create a code. It works once for 10 minutes.
            They’ll approve your request on their phone.
          </p>
          <label className="field">
            <span className="field-label">Pairing code</span>
            <input
              className="pair-code"
              value={code}
              onChange={(event) => {
                setCode(event.target.value.toUpperCase().replace(/[\s-]/g, ''));
                setError(null);
              }}
              placeholder="ABCD2345"
              autoComplete="one-time-code"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={busy}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'pair-help pair-format' : 'pair-help'}
            />
          </label>
          {invalid && <p id="pair-format" className="muted" role="status">Use 8 letters or digits, without I, O, 1 or 0.</p>}
          {!online && <Alert kind="warn">Connect to the internet to request pairing.</Alert>}
          {error && <Alert>{error}</Alert>}
          <Button type="submit" disabled={!canSubmit} full>
            {busy ? 'Requesting…' : 'Request pairing'}
          </Button>
          <Link className="btn btn-ghost btn-full" to="/">Back to Wake</Link>
        </form>
      </Card>
    </Shell>
  );
}
