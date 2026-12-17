/**
 * Small fixed-window counters stored in Firestore and mutated inside the same
 * transaction as the action they guard, so the limit is atomic rather than a
 * frontend debounce.
 */

export interface CounterDoc {
  windowStartMs: number;
  count: number;
  cooldownUntilMs: number;
  expiresAtMs: number;
}

export interface FailureConsumption {
  next: CounterDoc;
  blocked: boolean;
}

/** Records a failed attempt (for example a wrong invite code) and reports whether the actor is now blocked. */
export function consumeFailure(
  current: CounterDoc | null,
  nowMs: number,
  limit: number,
  windowMs: number,
  cooldownMs: number,
): FailureConsumption {
  const insideWindow = current !== null && nowMs - current.windowStartMs < windowMs;
  const base: CounterDoc = insideWindow && current
    ? current
    : { windowStartMs: nowMs, count: 0, cooldownUntilMs: current?.cooldownUntilMs ?? 0, expiresAtMs: 0 };
  const count = base.count + 1;
  const blocked = count >= limit;
  return {
    next: {
      windowStartMs: base.windowStartMs,
      count,
      cooldownUntilMs: blocked ? nowMs + cooldownMs : base.cooldownUntilMs,
      expiresAtMs: Math.max(nowMs + windowMs, blocked ? nowMs + cooldownMs : 0),
    },
    blocked,
  };
}

export function isBlocked(current: CounterDoc | null, nowMs: number): boolean {
  return current !== null && current.cooldownUntilMs > nowMs;
}
