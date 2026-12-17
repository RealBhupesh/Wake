// Shared pure time helpers use the owner's IANA time zone, including
// overnight windows for which the start day determines permission.
import { formatLocalMinute, localDayKey, localParts, minutesOfDay, normalizeDays } from '../../../server/time';
export { isWithinWindow } from '../../../server/time';

const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function describeWindow(days: number[], start: number, end: number, zone: string): string {
  const ordered = normalizeDays(days);
  const label = ordered.length === 7 ? 'Every day'
    : ordered.join() === '1,2,3,4,5' ? 'Weekdays'
    : ordered.join() === '0,6' ? 'Weekends'
    : ordered.map(d => WEEK[d]).join(', ');
  const range = start === end ? 'all day'
    : `${formatLocalMinute(start)}–${formatLocalMinute(end)}${end < start ? ' next day' : ''}`;
  return `${label}, ${range} (${zone})`;
}

export function formatClock(ms: number | null, zone: string): string {
  return ms === null ? '—' : formatLocalMinute(minutesOfDay(localParts(ms, zone)));
}

export function formatContact(ms: number | null, nowMs: number, zone: string): string {
  if (ms == null) return '—';
  const date = localDayKey(ms, zone);
  const when = date === localDayKey(nowMs, zone) ? '' : date + ' · ';
  return when + formatClock(ms, zone);
}

export function formatCountdown(ms: number): string {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}
