import { describe, expect, it } from 'vitest';
import {
  formatLocalMinute,
  instantForLocalMinute,
  isWithinWindow,
  localDayKey,
  localParts,
  nextWindowOpenInstant,
  normalizeDays,
  windowEndInstant,
} from '../server/time';

const IST = 'Asia/Kolkata';
const DAILY = { allowedDays: [0, 1, 2, 3, 4, 5, 6], startMinute: 330, endMinute: 420, timezone: IST };

describe('local time conversion', () => {
  it('converts an instant to Asia/Kolkata wall clock', () => {
    const parts = localParts(Date.UTC(2026, 11, 17, 0, 35, 0), IST);
    expect(parts).toMatchObject({ year: 2026, month: 12, day: 17, hour: 6, minute: 5 });
  });

  it('round-trips a wall clock minute to an instant and back', () => {
    const instant = instantForLocalMinute(IST, 2026, 12, 17, 330);
    expect(instant).toBe(Date.UTC(2026, 11, 17, 0, 0, 0));
    const parts = localParts(instant, IST);
    expect(parts.hour).toBe(5);
    expect(parts.minute).toBe(30);
  });

  it('formats minutes of day', () => {
    expect(formatLocalMinute(330)).toBe('05:30');
    expect(formatLocalMinute(0)).toBe('00:00');
  });
});

describe('allowed hours window', () => {
  it('includes the exact start minute and excludes the exact end minute', () => {
    const start = instantForLocalMinute(IST, 2026, 12, 17, 330);
    const justBefore = start - 60_000;
    const end = instantForLocalMinute(IST, 2026, 12, 17, 420);
    expect(isWithinWindow(start, DAILY)).toBe(true);
    expect(isWithinWindow(justBefore, DAILY)).toBe(false);
    expect(isWithinWindow(end, DAILY)).toBe(false);
    expect(isWithinWindow(end - 60_000, DAILY)).toBe(true);
  });

  it('honours allowed weekdays using the start day of the window', () => {
    const thursday = new Date(Date.UTC(2026, 11, 17)).getUTCDay();
    const window = { ...DAILY, allowedDays: [thursday] };
    expect(isWithinWindow(instantForLocalMinute(IST, 2026, 12, 17, 360), window)).toBe(true);
    expect(isWithinWindow(instantForLocalMinute(IST, 2026, 12, 18, 360), window)).toBe(false);
  });

  it('handles a window that crosses midnight', () => {
    const thursday = new Date(Date.UTC(2026, 11, 17)).getUTCDay();
    const window = { allowedDays: [thursday], startMinute: 22 * 60, endMinute: 6 * 60, timezone: IST };
    // Thursday 23:00 local: inside, start day is Thursday.
    expect(isWithinWindow(instantForLocalMinute(IST, 2026, 12, 17, 23 * 60), window)).toBe(true);
    // Friday 05:00 local: inside, start day was Thursday.
    expect(isWithinWindow(instantForLocalMinute(IST, 2026, 12, 18, 5 * 60), window)).toBe(true);
    // Saturday 05:00 local: start day was Friday, not allowed.
    expect(isWithinWindow(instantForLocalMinute(IST, 2026, 12, 19, 5 * 60), window)).toBe(false);
    // Thursday 12:00 local: outside.
    expect(isWithinWindow(instantForLocalMinute(IST, 2026, 12, 17, 12 * 60), window)).toBe(false);
  });

  it('computes the end of a cross-midnight window on the following day', () => {
    const window = { allowedDays: [0, 1, 2, 3, 4, 5, 6], startMinute: 22 * 60, endMinute: 6 * 60, timezone: IST };
    const now = instantForLocalMinute(IST, 2026, 12, 17, 23 * 60);
    expect(windowEndInstant(now, window)).toBe(instantForLocalMinute(IST, 2026, 12, 18, 6 * 60));
  });

  it('computes the next opening when the window is closed', () => {
    const now = instantForLocalMinute(IST, 2026, 12, 17, 3 * 60);
    expect(nextWindowOpenInstant(now, DAILY)).toBe(instantForLocalMinute(IST, 2026, 12, 17, 330));
  });

  it('skips to the next allowed weekday when today is not allowed', () => {
    const thursday = new Date(Date.UTC(2026, 11, 17)).getUTCDay();
    const window = { ...DAILY, allowedDays: [thursday] };
    const friday = instantForLocalMinute(IST, 2026, 12, 18, 12 * 60);
    expect(nextWindowOpenInstant(friday, window)).toBe(instantForLocalMinute(IST, 2026, 12, 24, 330));
  });

  it('treats an empty day list as never allowed', () => {
    expect(isWithinWindow(instantForLocalMinute(IST, 2026, 12, 17, 360), { ...DAILY, allowedDays: [] })).toBe(false);
  });

  it('is DST safe across a spring-forward transition', () => {
    const NY = 'America/New_York';
    const window = { allowedDays: [0, 1, 2, 3, 4, 5, 6], startMinute: 6 * 60, endMinute: 7 * 60, timezone: NY };
    // 2026-03-08: clocks jump 02:00 -> 03:00. 06:00 EDT is 10:00 UTC.
    const sixAm = instantForLocalMinute(NY, 2026, 3, 8, 6 * 60);
    expect(sixAm).toBe(Date.UTC(2026, 2, 8, 10, 0, 0));
    expect(isWithinWindow(sixAm, window)).toBe(true);
    expect(isWithinWindow(sixAm - 60 * 60 * 1000, window)).toBe(false);
    expect(windowEndInstant(sixAm, window)).toBe(Date.UTC(2026, 2, 8, 11, 0, 0));
  });

  it('builds a local day key in the receiver zone', () => {
    expect(localDayKey(Date.UTC(2026, 11, 16, 19, 0, 0), IST)).toBe('2026-12-17');
    expect(localDayKey(Date.UTC(2026, 11, 17, 0, 35, 0), IST)).toBe('2026-12-17');
  });

  it('normalizes the day list', () => {
    expect(normalizeDays([3, 3, 9, -1, 1])).toEqual([1, 3]);
  });
});
