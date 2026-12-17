/** Project local elapsed time onto the last server clock sample. */
export function serverNowMs(now: number, serverTimeMs: number | null, receivedAtMs: number | null): number {
  if (serverTimeMs === null || receivedAtMs === null) return now;
  return serverTimeMs + now - receivedAtMs;
}
