import { describe, expect, it } from 'vitest';
import type { ScheduledOrder } from '../types';
import { lineStops, resultStops } from './lineStops';

const at = (h: number, m = 0) => new Date(2026, 11, 11, h, m);
const span = (a: Date, b: Date) => ({ start: a, end: b });

describe('lineStops', () => {
  it('the gaps between production and pauses, in time order', () => {
    const busy = [
      span(at(14), at(15)), // a pause
      span(at(6), at(14)),
      span(at(15), at(22)),
      span(new Date(2026, 11, 14, 6), new Date(2026, 11, 14, 9)),
    ];
    expect(lineStops(busy, at(6), new Date(2026, 11, 14, 9))).toEqual([
      span(at(22), new Date(2026, 11, 14, 6)),
    ]);
  });

  it('overlapping spans are one; under a minute is rounding', () => {
    const busy = [
      span(at(6), at(10)),
      span(at(8), at(12)),
      span(at(12, 0.5), at(13)),
      span(at(14), at(15)),
    ];
    expect(lineStops(busy, at(6), at(15))).toEqual([span(at(13), at(14))]);
  });

  it('none in one go; nothing after the end', () => {
    expect(lineStops([span(at(6), at(9))], at(6), at(9))).toEqual([]);
    expect(
      lineStops([span(at(6), at(9)), span(at(11), at(12))], at(6), at(9))
    ).toEqual([]);
    expect(lineStops([], at(6), at(9))).toEqual([]);
  });
});

describe('resultStops', () => {
  const day = (d: number, h: number) => new Date(2026, 11, d, h);
  const row = (o: Partial<ScheduledOrder>) => o as ScheduledOrder;

  it('the schedule’s own, when it gave them', () => {
    const stops = [span(day(12, 5), day(14, 6))];
    expect(
      resultStops({ rows: [], startAt: day(11, 6), endAt: day(14, 9), stops })
    ).toBe(stops);
  });

  it('else read off the orders: windows, pauses after them and between sizes', () => {
    const rows = [
      row({
        start: day(11, 6),
        end: day(14, 8),
        segments: [
          { start: day(11, 6), end: day(12, 5), minutes: 0, metersM: 0 },
          { start: day(14, 6), end: day(14, 8), minutes: 0, metersM: 0 },
        ],
        gapStart: day(14, 8),
        gapEnd: day(14, 9),
      }),
      row({
        start: day(14, 9),
        end: day(14, 12),
        sizeDetails: [
          {
            start: day(14, 9),
            end: day(14, 10),
            gapStart: day(14, 10),
            gapEnd: day(14, 11),
          },
          { start: day(14, 11), end: day(14, 12) },
        ] as ScheduledOrder['sizeDetails'],
      }),
    ];
    expect(
      resultStops({ rows, startAt: day(11, 6), endAt: day(14, 12) })
    ).toEqual([span(day(12, 5), day(14, 6))]);
  });
});
