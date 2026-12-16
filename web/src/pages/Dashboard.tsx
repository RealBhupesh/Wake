import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, callAction, friendlyError } from '../api/client';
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
import { describeWindow, formatClock, formatCountdown } from '../lib/window';

export function Dashboard(): JSX.Element {
  const { state, loading, error, refresh, updatedAtMs } = useMyState();
  const { signOut } = useAuth();
  const online = useOnline();
  const now = useNow(1000);
  const [inFlight, setInFlight] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const sessionId = state?.session?.sessionId ?? null;
  const live = useLiveSession(sessionId);
  const session = live ?? state?.session ?? null;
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

  const receiver = state.receiver;
  const device = receiver?.device ?? null;
  const deviceReady = Boolean(device?.enabled && device?.ready && device?.fcmTokenValid);
  // nextRetryAtMs is on the server clock; the ticking clock is the device's.
  const serverNow = serverNowMs(now, state.serverTimeMs, updatedAtMs);
  const eligibility = retryEligibility({
    nowMs: serverNow,
    sessionStatus: session?.status ?? null,
    nextRetryAtMs: session?.nextRetryAtMs ?? null,
    attemptCount: session?.attemptCount ?? null,
    maxAttempts: session?.maxAttempts ?? state.limits.maxAttemptsPerSession,
    armed: receiver?.armed,
    deviceReady,
  });
  const guard = sendGuard({ online, inFlight, canRetry: eligibility.canRetry, retryReason: eligibility.reason });
  const status = describeSession({
    sessionStatus: session?.status ?? null,
    dispatchStatus: attempt?.dispatchStatus ?? null,
    deviceStatus: attempt?.deviceStatus ?? null,
    updatedAtMs: live?.updatedAtMs ?? updatedAtMs,
    nowMs: now,
    receiverName: receiver?.displayName ?? state.pair.receiverDisplayName,
  });

  const needsConfirmation = attempt?.deviceStatus === 'STOPPED' || attempt?.deviceStatus === 'TIMED_OUT';

  async function wake(): Promise<void> {
    if (!state?.pair) return;
    if (needsConfirmation && !window.confirm('The last alarm was stopped without a confirmation. Ring again?')) return;
    const idempotencyKey = newIdempotencyKey();
    setInFlight(true);
    setActionError(null);
    setNotice(null);
    try {
      const result = await callAction<TriggerResult>('triggerAlarm', { pairId: state.pair.pairId, idempotencyKey });
      setNotice(
        result.dispatch.status === 'FCM_ACCEPTED'
          ? 'Request sent. Waiting for the phone to confirm.'
          : result.dispatch.status === 'SKIPPED'
            ? 'The request was not sent. Check the status below.'
            : 'The request could not be sent to the phone.',
      );
      await refresh();
    } catch (cause) {
      if (cause instanceof ApiError && cause.reason === 'COOLDOWN') {
        const next = Number((cause.details as { nextRetryAtMs?: number }).nextRetryAtMs ?? 0);
        setActionError(`A new attempt is allowed in ${formatCountdown(Math.max(0, next - now))}.`);
      } else if (cause instanceof ApiError && cause.reason === 'ALREADY_RINGING') {
        setActionError('The alarm is already ringing on the phone.');
      } else {
        setActionError(friendlyError(cause));
      }
      await refresh();
    } finally {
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
            <dd>{deviceReady ? 'Ready' : device?.enabled ? 'Needs setup' : 'Not registered'}</dd>
          </div>
          <div>
            <dt>Last contact</dt>
            <dd>{formatClock(device?.lastContactAtMs ?? null, receiver?.timezone ?? 'Asia/Kolkata')}</dd>
          </div>
        </dl>
      </Card>

      <Card className={`status-card tone-${status.tone}`}>
        <p className="eyebrow">Latest wake-up</p>
        <p className="status-label">{status.label}</p>
        <p className="muted">{status.detail}</p>
        {session ? (
          <p className="fineprint">
            Attempt {session.attemptCount} of {session.maxAttempts}
            {status.stale ? ' · showing the last reported state' : ''}
          </p>
        ) : null}
        {session && eligibility.waitMs > 0 ? (
          <p className="fineprint">Ring again in {formatCountdown(eligibility.waitMs)}</p>
        ) : null}
      </Card>

      {actionError ? <Alert>{actionError}</Alert> : null}
      {notice ? <Alert kind="info">{notice}</Alert> : null}

      <Button variant="wake" onClick={() => void wake()} disabled={!guard.canSend} full ariaLabel="Ring his alarm now">
        {inFlight ? 'Ringing…' : 'Wake him up'}
      </Button>
      {!guard.canSend && guard.reason ? <p className="fineprint centered">{guard.reason}</p> : null}
      <p className="fineprint centered">
        He can always stop the alarm on the phone. Sound only starts if he has armed remote wake-ups for this window.
      </p>
    </Shell>
  );
}
