import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { callAction, friendlyError } from '../api/client';
import { TriggerResult } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Shell } from '../components/Shell';
import { Alert, Button, Card, StatusPill } from '../components/ui';
import { useLiveSession } from '../hooks/useLiveSession';
import { useMyState } from '../hooks/useMyState';
import { useNow } from '../hooks/useNow';
import { useOnline } from '../hooks/useOnline';
import { serverNowMs } from '../lib/clock';
import { newIdempotencyKey } from '../lib/idempotency';
import { sendGuard } from '../lib/offline';
import { describeSession, retryEligibility } from '../lib/status';
import { describeWindow, formatContact, formatClock, formatCountdown, isWithinWindow } from '../lib/window';

export function Dashboard(): JSX.Element {
  const { state, loading, refreshing, error, refresh, updatedAtMs } = useMyState();
  const { signOut } = useAuth();
  const online = useOnline();
  const now = useNow(1000);
  const [inFlight, setInFlight] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const sending = useRef(false);
  const [receipt, setReceipt] = useState<TriggerResult | null>(null);

  const sessionId = state?.session?.sessionId ?? null;
  const live = useLiveSession(sessionId);
  const snapshot = state?.session ?? null;
  const session = live && (live.updatedAtMs ?? 0) > (snapshot?.updatedAtMs ?? 0) ? live : snapshot;
  const attempt = session?.activeAttempt ?? null;

  if (loading && !state) {
    return (
      <Shell>
        <Card>
          <p className="muted">Loading…</p>
        </Card>
      </Shell>
    );
  }

  if (!state) {
    return (
      <Shell>
        <Card>
          <Alert>{error ?? 'Could not load your state.'}</Alert>
          <Button onClick={() => void refresh()} variant="ghost" full>
            Try again
          </Button>
        </Card>
      </Shell>
    );
  }

  if (state.role === 'receiver') {
    return (
      <Shell title="This is the friend's page">
        <Card>
          <p className="card-lead">Use the Android app on your phone.</p>
          <p className="muted">
            The receiver controls (arming, pairing approval, stop) live in the WakeMate Android app. This web page is for
            the friend who rings the alarm.
          </p>
          <Button variant="ghost" onClick={() => void signOut()} full>
            Sign out
          </Button>
        </Card>
      </Shell>
    );
  }

  if (!state.pair) {
    return (
      <Shell title="No pairing yet">
        <Card>
          <p className="muted">Pair with his phone to be able to ring the alarm.</p>
          <Link className="btn btn-primary btn-full" to="/pair">
            Enter a pairing code
          </Link>
        </Card>
      </Shell>
    );
  }

  if (state.pair.status !== 'ACTIVE' || !state.receiver) {
    return (
      <Shell title="Waiting for approval">
        <Card>
          <p className="muted">{state.pair.receiverDisplayName} needs to approve the request in the Android app, then turn on remote wake-ups.</p>
          {error ? <Alert>{error}</Alert> : null}
          <Button onClick={() => void refresh()} disabled={refreshing || !online} full>
            {refreshing ? 'Checking…' : 'Check again'}
          </Button>
          <Link className="btn btn-ghost btn-full" to="/settings">Cancel request in Settings</Link>
        </Card>
      </Shell>
    );
  }

  const receiver = state.receiver;
  const device = receiver?.device ?? null;
  const deviceReady = Boolean(device?.enabled && device?.ready && device?.fcmTokenValid);
  // nextRetryAtMs is on the server clock; the ticking clock is the device's.
  const serverNow = serverNowMs(Math.max(now, updatedAtMs ?? now), state.serverTimeMs, updatedAtMs);
  const ringEndsAtMs = attempt ? attempt.requestedAtMs + (attempt.ringSeconds ?? receiver.maxRingSeconds) * 1000 : undefined;
  const busy = attempt && ['NO_ACK', 'RECEIVED', 'RINGING'].includes(attempt.deviceStatus);
  const eligibility = retryEligibility({
    withinWindow: isWithinWindow(serverNow, receiver),
    attemptsLeftToday: receiver.remainingAttemptsToday,
    sessionExpiresAtMs: session?.expiresAtMs,
    blockedUntilMs: busy ? ringEndsAtMs : undefined,
    nowMs: serverNow,
    sessionStatus: session?.status ?? null,
    nextRetryAtMs: session?.nextRetryAtMs ?? null,
    attemptCount: session?.attemptCount ?? null,
    maxAttempts: session?.maxAttempts ?? state.limits.maxAttemptsPerSession,
    armed: receiver?.armed,
    deviceReady,
  });
  const guard = sendGuard({ online, inFlight: inFlight || refreshing || !!error, canRetry: eligibility.canRetry, retryReason: eligibility.reason });
  const status = describeSession({
    sessionStatus: session?.status ?? null,
    dispatchStatus: attempt?.dispatchStatus ?? null,
    deviceStatus: attempt?.deviceStatus ?? null,
    updatedAtMs: session?.updatedAtMs,
    expiresAtMs: attempt?.expiresAtMs,
    ringEndsAtMs,
    nowMs: serverNow,
    receiverName: receiver?.displayName ?? state.pair.receiverDisplayName,
  });

  const needsConfirmation = session?.status === 'OPEN' && serverNow < session.expiresAtMs &&
    (attempt?.deviceStatus === 'STOPPED' || attempt?.deviceStatus === 'TIMED_OUT');
  const unseenReceipt = receipt && receipt.attemptId !== attempt?.attemptId &&
    receipt.attemptExpiresAtMs > serverNow;

  async function wake(): Promise<void> {
    if (!state?.pair || sending.current || !guard.canSend || document.hidden || !navigator.onLine) return;
    if (needsConfirmation && !window.confirm('The last alarm ended without confirming he is awake. Ring again?')) return;
    sending.current = true;
    setInFlight(true);
    setActionError(null);
    setReceipt(null);
    try {
      const result = await callAction<TriggerResult>('triggerAlarm', {
        pairId: state.pair.pairId,
        idempotencyKey: newIdempotencyKey(),
        intentExpiresAtMs: serverNow + 15_000,
      });
      setReceipt(result);
    } catch (cause) {
      setActionError(friendlyError(cause));
    } finally {
      await refresh();
      sending.current = false;
      setInFlight(false);
    }
  }

  return (
    <Shell>
      <Card className="receiver-card">
        <div className="receiver-head">
          <div>
            <p className="eyebrow">Paired with</p>
            <p className="receiver-name">{receiver?.displayName ?? state.pair.receiverDisplayName}</p>
          </div>
          <StatusPill tone={receiver?.armed ? 'good' : 'neutral'}>{receiver?.armed ? 'Remote on' : 'Remote off'}</StatusPill>
        </div>
        <dl className="facts">
          <div>
            <dt>Allowed</dt>
            <dd>
              {receiver
                ? describeWindow(receiver.allowedDays, receiver.startMinute, receiver.endMinute, receiver.timezone)
                : '—'}
            </dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd>{deviceReady ? 'Setup complete' : device?.enabled ? 'Needs setup' : 'Not registered'}</dd>
          </div>
          <div>
            <dt>Last contact</dt>
            <dd>{formatContact(device?.lastContactAtMs ?? null, serverNow, receiver.timezone)}</dd>
          </div>
        </dl>
      </Card>

      {error ? <Alert kind="warn">Showing the last update. {error}</Alert> : null}
      <Card className={`status-card tone-${status.tone}`}>
        <p className="eyebrow">Latest wake-up</p>
        <div role="status" aria-live="polite" aria-atomic="true">
          <p className="status-label">{status.label}</p>
          <p className="muted">{status.detail}</p>
        </div>
        {session ? (
          <p className="fineprint">
            Attempt {session.attemptCount} of {session.maxAttempts}
            {attempt ? ` · ${formatClock(attempt.requestedAtMs, receiver.timezone)}` : ''}
            {status.stale ? ' · showing the last reported state' : ''}
          </p>
        ) : null}
        {session && eligibility.waitMs > 0 ? (
          <p className="fineprint">Retry available in {formatCountdown(eligibility.waitMs)}</p>
        ) : null}
      </Card>

      {actionError ? <Alert>{actionError}</Alert> : null}
      {unseenReceipt && receipt ? (
        <Alert kind="info">
          {receipt.dispatch.status === 'FCM_ACCEPTED' || receipt.dispatch.reason === 'ALREADY_SENT'
            ? 'Sent. Waiting for the phone to respond.'
            : 'The request was recorded. Refresh to check delivery.'}
        </Alert>
      ) : null}

      <Button variant="wake" onClick={() => void wake()} disabled={!guard.canSend || !!unseenReceipt} full>
        {inFlight ? 'Sending…' : `Wake ${receiver.displayName}`}
      </Button>
      {error ? <Button variant="ghost" onClick={() => void refresh()} full>Refresh</Button> : null}
      {!guard.canSend && guard.reason ? <p className="fineprint centered">{guard.reason}</p> : null}
      <p className="fineprint centered">
        He can always stop the alarm on the phone. Sound only starts if he has armed remote wake-ups for this window.
      </p>
    </Shell>
  );
}
