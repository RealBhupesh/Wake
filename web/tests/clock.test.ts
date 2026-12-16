import { describe, expect, it } from 'vitest';
import { serverNowMs } from '../src/lib/clock';

describe('serverNowMs', () => {
  it('returns the device clock when no snapshot has been seen', () => {
    expect(serverNowMs(1_000, null, null)).toBe(1_000);
    expect(serverNowMs(1_000, 5_000, null)).toBe(1_000);
  });

  it('adds the offset between the server stamp and the moment it arrived', () => {
    // The device is two hours slow: it thinks the snapshot arrived at t=0 while
    // the server stamped it at t=7_200_000.
    expect(serverNowMs(1_000, 7_200_000, 0)).toBe(7_201_000);
  });

  it('subtracts the offset when the device clock runs ahead', () => {
    expect(serverNowMs(10_000, 1_000, 9_000)).toBe(2_000);
  });

  it('keeps a server-stamped countdown in seconds on a skewed device', () => {
    const serverStamp = 500_000;
    const receivedAt = 12_000; // device clock, running behind
    const nextRetryAtMs = serverStamp + 12_000;
    const deviceNow = receivedAt + 1_000;
    expect(nextRetryAtMs - serverNowMs(deviceNow, serverStamp, receivedAt)).toBe(11_000);
  });
});
