import { describe, expect, it } from 'vitest';
import { MAX_SHIFTS, fmtHour, normalizeShifts, shiftHours, shiftRuns, shiftSpan, type Shift } from './shifts';

const S = (start: number, end: number, name = ''): Shift => ({ id: `${start}`, name, start, end });
const d = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m); // December 2026

describe('normalizeShifts', () => {
  it('keeps the good ones, names the nameless, drops a shift of nothing', () => {
    expect(normalizeShifts(undefined)).toEqual([]);
    expect(normalizeShifts('x')).toEqual([]);
    const out = normalizeShifts([
      { id: 'a', name: ' Mattina ', start: 6, end: 14 },
      { id: 'b', name: '', start: 22, end: 6 },
      { start: 8, end: 8 },
      { start: 0, end: 24 },
      { name: 'no hours' },
      { start: 6.3, end: '18' },
    ]);
    expect(out.map((s) => [s.name, s.start, s.end])).toEqual([
      ['Mattina', 6, 14],
      ['Turno 2', 22, 6],
      ['Turno 3', 6.5, 18],
    ]);
    expect(out[2].id).toBe('shift6');
  });

  it('no more than MAX_SHIFTS', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ start: i, end: i + 1 }));
    expect(normalizeShifts(many)).toHaveLength(MAX_SHIFTS);
  });
});

describe('the words', () => {
  it('hours, spans, a night shift', () => {
    expect(shiftHours(S(6, 14))).toBe(8);
    expect(shiftHours(S(22, 6))).toBe(8);
    expect(shiftHours(S(18, 6))).toBe(12);
    expect(fmtHour(6.5)).toBe('06:30');
    expect(shiftSpan(S(22, 6))).toBe('22:00–06:00');
  });
});

describe('shiftRuns', () => {
  const three = [S(6, 14, 'T1'), S(14, 22, 'T2'), S(22, 6, 'T3')];

  it("a day's: the night shift from the day before first, the last into the next day", () => {
    const runs = shiftRuns(three, d(11, 0), d(11, 23, 59));
    expect(runs.map((r) => [r.shift.name, r.start, r.end])).toEqual([
      ['T3', d(10, 22), d(11, 6)],
      ['T1', d(11, 6), d(11, 14)],
      ['T2', d(11, 14), d(11, 22)],
      ['T3', d(11, 22), d(12, 6)],
    ]);
    expect(runs.map((r) => r.idx)).toEqual([2, 0, 1, 2]);
  });

  it('only those that overlap; none for none', () => {
    expect(shiftRuns(three, d(11, 8), d(11, 9)).map((r) => r.shift.name)).toEqual(['T1']);
    expect(shiftRuns(three, d(11, 14), d(11, 22)).map((r) => r.shift.name)).toEqual(['T2']);
    expect(shiftRuns([], d(11, 0), d(12, 0))).toEqual([]);
    expect(shiftRuns(three, d(12, 0), d(11, 0))).toEqual([]);
  });

  it('a shift to midnight ends at midnight', () => {
    const runs = shiftRuns([S(16, 24)], d(11, 0), d(11, 23));
    expect(runs.map((r) => [r.start, r.end])).toEqual([[d(11, 16), d(12, 0)]]);
  });
});
