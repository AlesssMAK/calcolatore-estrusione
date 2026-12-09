import { describe, expect, it } from 'vitest';
import type { Shift } from '../lib/shifts';
import { periodKinds, periodOf, workingDayOf } from './chartPeriod';

const d = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m); // Fri 11.12.2026
const S = (name: string, start: number, end: number): Shift => ({ id: name, name, start, end });
const three = [S('T1', 6, 14), S('T2', 14, 22), S('T3', 22, 6)];
const two = [S('T1', 6, 14), S('T2', 14, 22)];
const span = (p: ReturnType<typeof periodOf>) => p && [p.start, p.end, p.runs.map((r) => r.shift.name), p.current];

describe('the working day', () => {
  it("starts at the first shift's start", () => {
    expect(workingDayOf(d(11, 5), 6)).toEqual(d(10, 6));
    expect(workingDayOf(d(11, 6), 6)).toEqual(d(11, 6));
    expect(workingDayOf(d(11, 5), 0)).toEqual(d(11, 0));
  });

  it('by shifts only with shifts', () => {
    expect(periodKinds([])).toEqual(['day', 'week', 'all']);
    expect(periodKinds(three)).toEqual(['shift', 'shifts2', 'day', 'week', 'all']);
    expect(periodOf('shift', 0, d(11, 10), [])).toBeNull();
    expect(periodOf('all', 0, d(11, 10), three)).toBeNull();
  });
});

describe('periodOf', () => {
  it("a day: today's, the ones before and after", () => {
    expect(span(periodOf('day', 0, d(11, 10), three))).toEqual([d(11, 6), d(12, 6), [], true]);
    // (at night, still the day before's)
    expect(span(periodOf('day', 0, d(12, 3), three))).toEqual([d(11, 6), d(12, 6), [], true]);
    expect(span(periodOf('day', -1, d(11, 10), three))).toEqual([d(10, 6), d(11, 6), [], false]);
    // no shifts: midnight to midnight
    expect(span(periodOf('day', 1, d(11, 10), []))).toEqual([d(12, 0), d(13, 0), [], false]);
  });

  it('a week: from Monday', () => {
    expect(span(periodOf('week', 0, d(11, 10), three))).toEqual([d(7, 6), d(14, 6), [], true]);
    // Monday before its first shift: the week before's
    expect(span(periodOf('week', 0, d(14, 5), three))).toEqual([d(7, 6), d(14, 6), [], true]);
    expect(span(periodOf('week', 1, d(11, 10), three))).toEqual([d(14, 6), d(21, 6), [], false]);
  });

  it('a shift: the one on now, the next ones, the ones before', () => {
    const p = periodOf('shift', 0, d(11, 15), three);
    expect(span(p)).toEqual([d(11, 14), d(11, 22), ['T2'], true]);
    expect(span(periodOf('shift', 1, d(11, 15), three))).toEqual([d(11, 22), d(12, 6), ['T3'], false]);
    expect(span(periodOf('shift', -2, d(11, 15), three))).toEqual([d(10, 22), d(11, 6), ['T3'], false]);
    expect(span(periodOf('shift', 6, d(11, 15), three))).toEqual([d(13, 14), d(13, 22), ['T2'], false]);
  });

  it('two shifts: this and the next, two by two', () => {
    expect(span(periodOf('shifts2', 0, d(11, 15), three))).toEqual([d(11, 14), d(12, 6), ['T2', 'T3'], true]);
    expect(span(periodOf('shifts2', -1, d(11, 15), three))).toEqual([d(10, 22), d(11, 14), ['T3', 'T1'], false]);
  });

  it('between shifts: the next one', () => {
    expect(span(periodOf('shift', 0, d(11, 23), two))).toEqual([d(12, 6), d(12, 14), ['T1'], false]);
    expect(span(periodOf('shifts2', 0, d(11, 23), two))).toEqual([d(12, 6), d(12, 22), ['T1', 'T2'], false]);
  });
});
