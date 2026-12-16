/**
 * Time handling. Instants are UTC epoch milliseconds; allowed hours are
 * evaluated in the receiver's IANA time zone with explicit start-day semantics.
 */

export const MINUTES_PER_DAY = 1440;

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday. */
  weekday: number;
}

export interface WindowSpec {
  allowedDays: number[];
  startMinute: number;
  endMinute: number;
  timezone: string;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  formatterCache.set(timeZone, created);
  return created;
}

export function isValidTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== 'string' || timeZone.length === 0 || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function localParts(instantMs: number, timeZone: string): LocalParts {
  const parts = formatter(timeZone).formatToParts(new Date(instantMs));
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '0';
  const weekdayIndex = WEEKDAY_NAMES.indexOf(pick('weekday') as (typeof WEEKDAY_NAMES)[number]);
  return {
    year: Number(pick('year')),
    month: Number(pick('month')),
    day: Number(pick('day')),
    hour: Number(pick('hour')),
    minute: Number(pick('minute')),
    second: Number(pick('second')),
    weekday: weekdayIndex < 0 ? 0 : weekdayIndex,
  };
}

function offsetMs(instantMs: number, timeZone: string): number {
  const parts = localParts(instantMs, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/** The UTC instant of a wall-clock minute in the given zone, DST-safe. */
export function instantForLocalMinute(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  minuteOfDay: number,
): number {
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let instant = guess;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = guess - offsetMs(instant, timeZone);
    if (next === instant) break;
    instant = next;
  }
  return instant;
}

export function addLocalDays(
  year: number,
  month: number,
  day: number,
  delta: number,
): { year: number; month: number; day: number } {
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + delta);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function minutesOfDay(parts: LocalParts): number {
  return parts.hour * 60 + parts.minute;
}

export function normalizeDays(days: readonly number[]): number[] {
  const seen = new Set<number>();
  for (const day of days) {
    if (Number.isInteger(day) && day >= 0 && day <= 6) seen.add(day);
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * Allowed-hours check. The window is half-open [start, end).
 * - start < end: same day.
 * - start > end: crosses midnight; the *start* day must be an allowed day.
 * - start === end: the whole day is allowed (documented choice).
 */
export function isWithinWindow(nowMs: number, window: WindowSpec): boolean {
  const days = normalizeDays(window.allowedDays);
  if (days.length === 0) return false;
  const parts = localParts(nowMs, window.timezone);
  const minute = minutesOfDay(parts);

  if (window.startMinute === window.endMinute) return days.includes(parts.weekday);
  if (window.startMinute < window.endMinute) {
    return days.includes(parts.weekday) && minute >= window.startMinute && minute < window.endMinute;
  }
  if (minute >= window.startMinute) return days.includes(parts.weekday);
  if (minute < window.endMinute) return days.includes((parts.weekday + 6) % 7);
  return false;
}

/** When the currently open window closes. Only meaningful while the window is open. */
export function windowEndInstant(nowMs: number, window: WindowSpec): number {
  const parts = localParts(nowMs, window.timezone);
  const minute = minutesOfDay(parts);

  if (window.startMinute === window.endMinute) {
    const next = addLocalDays(parts.year, parts.month, parts.day, 1);
    return instantForLocalMinute(window.timezone, next.year, next.month, next.day, 0);
  }
  if (window.startMinute > window.endMinute && minute >= window.startMinute) {
    const next = addLocalDays(parts.year, parts.month, parts.day, 1);
    return instantForLocalMinute(window.timezone, next.year, next.month, next.day, window.endMinute);
  }
  return instantForLocalMinute(window.timezone, parts.year, parts.month, parts.day, window.endMinute);
}

/** Next instant the window opens. Searches forward up to 8 local days. */
export function nextWindowOpenInstant(nowMs: number, window: WindowSpec): number {
  const days = normalizeDays(window.allowedDays);
  const parts = localParts(nowMs, window.timezone);
  for (let delta = 0; delta <= 8; delta += 1) {
    const date = addLocalDays(parts.year, parts.month, parts.day, delta);
    const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
    if (!days.includes(weekday)) continue;
    const instant = instantForLocalMinute(window.timezone, date.year, date.month, date.day, window.startMinute);
    if (instant > nowMs) return instant;
  }
  return nowMs + MINUTES_PER_DAY * 60_000;
}

/** Local calendar day in the receiver's zone, used for the daily attempt cap. */
export function localDayKey(nowMs: number, timeZone: string): string {
  const parts = localParts(nowMs, timeZone);
  const month = String(parts.month).padStart(2, '0');
  const day = String(parts.day).padStart(2, '0');
  return `${parts.year}-${month}-${day}`;
}

export function formatLocalMinute(minuteOfDay: number): string {
  const hour = Math.floor(minuteOfDay / 60) % 24;
  const minute = minuteOfDay % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}
