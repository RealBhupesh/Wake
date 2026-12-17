import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  user: { getIdToken: async () => 'id-token' } as { getIdToken: () => Promise<string> } | null,
}));

vi.mock('../src/firebase', () => ({
  firebaseAuth: () => ({ get currentUser() { return session.user; } }),
  firestoreDb: () => ({}),
  firebaseConfigured: true,
}));

const { ApiError, callAction, friendlyError } = await import('../src/api/client');

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('callAction', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the result and sends the bearer token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { result: { ok: true } }));
    const result = await callAction<{ ok: boolean }>('getMyState', {});
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/getMyState');
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer id-token' });
    expect((init as RequestInit).redirect).toBe('error');
    expect((init as RequestInit).cache).toBe('no-store');
  });

  it('refuses to call without a signed-in user', async () => {
    const original = session.user;
    session.user = null;
    try {
      await expect(callAction('getMyState', {})).rejects.toMatchObject({ reason: 'UNAUTHENTICATED' });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      session.user = original;
    }
  });

  it('does not retry a rejected request', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { error: { reason: 'INVALID_INVITE', message: 'That code is not valid.' } }));
    await expect(callAction('redeemPairCode', { code: 'ABCDEFGH' })).rejects.toMatchObject({
      reason: 'INVALID_INVITE',
      status: 400,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry an authentication or approval failure', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(403, { error: { reason: 'UNAPPROVED', message: 'No.' } }));
    await expect(callAction('getMyState', {})).rejects.toMatchObject({ reason: 'UNAPPROVED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a gateway failure and reuses the same idempotency key', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(503, { error: { reason: 'TEMPORARILY_UNAVAILABLE', message: 'Later.' } }))
      .mockResolvedValueOnce(jsonResponse(200, { result: { attemptId: 'a1' } }));

    const payload = { pairId: 'p1', idempotencyKey: 'key-fixed-1' };
    const result = await callAction<{ attemptId: string }>('triggerAlarm', payload);
    expect(result.attemptId).toBe('a1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      expect(JSON.parse((call[1] as RequestInit).body as string).idempotencyKey).toBe('key-fixed-1');
    }
  });

  it('does not replay a one-use code after a lost response', async () => {
    fetchMock.mockRejectedValue(new TypeError('Disconnected'));
    await expect(callAction('redeemPairCode', { code: 'ABCD2345' })).rejects.toMatchObject({ reason: 'NETWORK' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('recognizes proxy HTML instead of exposing its contents to the user', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>private</html>', { status: 502 }));
    await expect(callAction('revokePair', {})).rejects.toMatchObject({ reason: 'INVALID_RESPONSE' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not start a new alarm in a suspended tab', async () => {
    const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      await expect(callAction('triggerAlarm', { idempotencyKey: 'one-gesture' })).rejects.toMatchObject({ reason: 'NETWORK' });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
    }
  });

  it('retries a network error and then reports it', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(callAction('triggerAlarm', { pairId: 'p1', idempotencyKey: 'k' })).rejects.toMatchObject({ reason: 'NETWORK' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('friendlyError', () => {
  it('explains the offline case without implying a queue', () => {
    expect(friendlyError(new ApiError('NETWORK', 'x'))).toMatch(/never queued/);
  });

  it('passes through safe server copy', () => {
    expect(friendlyError(new ApiError('OUTSIDE_WINDOW', 'Wake-ups are not allowed at this time.'))).toBe(
      'Wake-ups are not allowed at this time.',
    );
  });

  it('falls back for unknown errors', () => {
    expect(friendlyError(new Error('boom'))).toBe('Something went wrong. Try again.');
  });
});
