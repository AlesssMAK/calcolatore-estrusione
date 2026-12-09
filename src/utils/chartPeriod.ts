// «Grafico» by periods: a shift, two, a working day (from the first shift's
// start), a week (from Monday's) — the one now is in, or the ones before /
// after it (‹ ›); or all of it.

import { dayStartHour, shiftRuns, type Shift, type ShiftRun } from '../lib/shifts';

export type PeriodKind = 'shift' | 'shifts2' | 'day' | 'week' | 'all';
export const PERIOD_KINDS: PeriodKind[] = ['shift', 'shifts2', 'day', 'week', 'all'];

export interface Period {
  kind: Exclude<PeriodKind, 'all'>;
  start: Date;
  end: Date;
  /** The shifts it is (a shift, two). */
  runs: ShiftRun[];
  /** Now in it. */
  current: boolean;
  /** Days / weeks from now's (a day, a week). */
  offset: number;
}

const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/** When the working day `at` is in starts (it starts at `h0` hours). */
export function workingDayOf(at: Date, h0: number): Date {
  const d = new Date(at);
  d.setHours(Math.floor(h0), h0 % 1 ? 30 : 0, 0, 0);
  return d > at ? addDays(d, -1) : d;
}

/** The kinds there are: by shifts only when the company has them. */
export const periodKinds = (shifts: Shift[]): PeriodKind[] =>
  shifts.length > 0 ? PERIOD_KINDS : PERIOD_KINDS.filter((k) => k !== 'shift' && k !== 'shifts2');

/**
 * The period of `kind`, `offset` of them from the one now is in (a shift:
 * the one on now, else the next). Null: all of it — or by shifts, with none.
 */
export function periodOf(
  kind: PeriodKind,
  offset: number,
  now: Date,
  shifts: Shift[],
): Period | null {
  if (kind === 'all') return null;
  const h0 = dayStartHour(shifts);
  if (kind === 'day') {
    const start = addDays(workingDayOf(now, h0), offset);
    const end = addDays(start, 1);
    return { kind, start, end, runs: [], current: start <= now && now < end, offset };
  }
  if (kind === 'week') {
    const day = workingDayOf(now, h0);
    const start = addDays(day, -((day.getDay() + 6) % 7) + 7 * offset);
    const end = addDays(start, 7);
    return { kind, start, end, runs: [], current: start <= now && now < end, offset };
  }
  if (shifts.length === 0) return null;
  const per = kind === 'shifts2' ? 2 : 1;
  const days = Math.ceil((Math.abs(offset) * per + 2) / shifts.length) + 2;
  const runs = shiftRuns(shifts, addDays(now, -days), addDays(now, days));
  let at = runs.findIndex((r) => r.start <= now && now < r.end);
  if (at < 0) at = runs.findIndex((r) => r.start > now);
  const pick = at < 0 || at + offset * per < 0 ? [] : runs.slice(at + offset * per, at + offset * per + per);
  if (pick.length < per) return null;
  const start = pick[0].start;
  const end = new Date(Math.max(...pick.map((r) => r.end.getTime())));
  return { kind, start, end, runs: pick, current: start <= now && now < end, offset };
}
