interface Status {
  sessionStatus?: string | null;
  deviceStatus?: string | null;
  dispatchStatus?: string | null;
  updatedAtMs?: number | null;
  expiresAtMs?: number;
  ringEndsAtMs?: number;
  receiverName?: string;
  nowMs: number;
}

export function describeSession(input: Status) {
  const { sessionStatus, deviceStatus, dispatchStatus, nowMs, updatedAtMs } = input;
  const view = (label: string, detail: string, tone: string, stale = false) => ({ label, detail, tone, stale });
  const expired = input.expiresAtMs != null && nowMs >= input.expiresAtMs;
  const stale = input.ringEndsAtMs != null ? nowMs >= input.ringEndsAtMs
    : updatedAtMs == null || nowMs - updatedAtMs >= 90_000;
  if (!sessionStatus) return view('No wake-up yet', 'The phone will report back when sound starts.', 'neutral');
  if (sessionStatus === 'AWAKE_CONFIRMED') {
    return view(`${input.receiverName ?? 'He'} confirmed he is awake`, 'He selected “I’m awake” on his phone.', 'good');
  }
  if (sessionStatus === 'CANCELED') return view('Wake-up canceled', 'The settings or pairing changed.', 'warn');
  if (sessionStatus === 'ENDED') return view('Wake-up ended', 'No further attempts in this session.', 'neutral');

  // Acknowledgements from Android outrank the transport result. Only RINGING
  // proves playback started; even that is not proof the person woke up.
  switch (deviceStatus) {
    case 'RINGING':
      return stale
        ? view('Last reported ringing', 'No later update from the phone. Sound may have stopped.', 'warn', true)
        : view('Alarm started ringing', 'The phone reported playback. Waiting for a response.', 'ringing');
    case 'STOPPED': return view('Alarm stopped, not confirmed awake', 'He stopped the alarm on his phone.', 'neutral');
    case 'TIMED_OUT': return view('Alarm timed out', 'The phone reached the ring limit without confirmation.', 'warn');
    case 'INTERRUPTED': return view('Alarm interrupted', 'The phone reported that playback was interrupted.', 'warn');
    case 'REJECTED': return view('Request declined', 'The phone did not allow this wake-up.', 'warn');
    case 'FAILED': return view('Playback failed', 'Ask him to check the alarm and sound settings.', 'bad');
    case 'RECEIVED':
      return stale
        ? view('Phone received the request', 'No playback confirmation followed.', 'warn', true)
        : view('Phone received the request', 'Waiting for playback confirmation.', 'pending');
  }
  if (dispatchStatus === 'SEND_FAILED') return view('Not sent', 'The service did not confirm sending. Check for a phone update.', 'bad');
  if (expired || dispatchStatus === 'EXPIRED' || sessionStatus === 'EXPIRED') {
    return view('No confirmation', 'The delivery window closed without a response from the phone.', 'warn');
  }
  if (dispatchStatus === 'FCM_ACCEPTED') return view('Sent, waiting for the phone', 'Playback has not been confirmed.', 'pending');
  return view('Sending request', 'Waiting for the delivery service.', 'pending');
}

interface Eligibility {
  nowMs: number;
  sessionStatus?: string | null;
  sessionExpiresAtMs?: number;
  nextRetryAtMs?: number | null;
  blockedUntilMs?: number;
  attemptCount?: number | null;
  maxAttempts?: number;
  attemptsLeftToday?: number;
  armed?: boolean;
  deviceReady?: boolean;
  withinWindow?: boolean;
}

export function retryEligibility(input: Eligibility) {
  const hold = (reason: string, waitMs = 0) => ({ canRetry: false, reason, waitMs });
  if (input.armed === false) return hold('Remote wake-ups are turned off on the phone.');
  if (input.deviceReady === false) return hold('The phone is not ready. Ask him to check setup.');
  if (input.withinWindow === false) return hold('Outside the hours he allows.');
  if (input.attemptsLeftToday === 0) return hold('The daily wake-up limit has been reached.');
  if (input.sessionExpiresAtMs == null || input.nowMs < input.sessionExpiresAtMs) {
    if (input.sessionStatus === 'AWAKE_CONFIRMED') return hold('No more wake-ups during this window.');
    if ((input.attemptCount ?? 0) >= (input.maxAttempts ?? 5)) return hold('No attempts left in this session.');
    const until = Math.max(input.nextRetryAtMs ?? 0, input.blockedUntilMs ?? 0);
    if (until > input.nowMs) return hold('', Math.min(until, input.sessionExpiresAtMs ?? until) - input.nowMs);
  }
  return { canRetry: true, reason: '', waitMs: 0 };
}
