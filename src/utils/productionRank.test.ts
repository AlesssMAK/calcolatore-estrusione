import { describe, expect, it } from 'vitest';
import type { ScheduledOrder } from '../types';
import { productionRanks } from './productionRank';

const at = (h: number) => new Date(2026, 11, 7, h);
const size = (start: number, remainingMinutes = 60) => ({
  start: at(start),
  end: at(start + 1),
  remainingMinutes,
});
const row = (
  id: string,
  start: number,
  sizes?: ReturnType<typeof size>[],
  remainingMinutes = 60
) =>
  ({
    order: { id },
    start: at(start),
    end: at(start + 1),
    remainingMinutes,
    sizeDetails: sizes,
  }) as unknown as ScheduledOrder;

describe('productionRanks', () => {
  it('production as the list: nothing to mark', () => {
    expect(
      productionRanks([row('A', 6, [size(6), size(7)]), row('B', 8)])
    ).toBeNull();
  });

  it('a size of another order made sooner: every step its place', () => {
    // A: 6:00 and 9:00 · B (one size) 7:00 · C: its second size 8:00 first
    const ranks = productionRanks([
      row('A', 6, [size(6), size(9)]),
      row('B', 7),
      row('C', 8, [size(10), size(8)]),
    ])!;
    expect([...ranks]).toEqual([
      ['A:0', 1],
      ['B:0', 2],
      ['C:1', 3],
      ['A:1', 4],
      ['C:0', 5],
    ]);
  });

  it('what is done does not count', () => {
    expect(
      productionRanks([row('A', 6, undefined, 0), row('B', 8), row('C', 7)])
    ).toEqual(
      new Map([
        ['C:0', 1],
        ['B:0', 2],
      ])
    );
    expect(
      productionRanks([row('A', 6, [size(9, 0), size(7)]), row('B', 8)])
    ).toBeNull();
  });
});
