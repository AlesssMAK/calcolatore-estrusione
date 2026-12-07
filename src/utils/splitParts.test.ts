import { describe, expect, it } from 'vitest';
import type { ScheduledOrder } from '../types';
import {
  sizeParts,
  sizeSplit,
  splitParts,
  spread,
  stopsBetweenSizes,
} from './splitParts';

const t0 = new Date(2026, 11, 12, 1, 0);
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
const DAY = 24 * 60;
const seg = (from: number, to: number) => ({
  start: at(from),
  end: at(to),
  minutes: to - from,
  metersM: to - from,
});

/** 100 sheets of 2 m, 200 min: 120 min before the weekend, 80 after. */
const single = {
  order: { id: 'a', sizes: [{ sheets: 100, length: 2000 }] },
  productionMinutes: 200,
  remainingMinutes: 200,
  start: at(0),
  end: at(2 * DAY + 80),
  segments: [seg(0, 120), seg(2 * DAY, 2 * DAY + 80)],
} as unknown as ScheduledOrder;

describe('spread', () => {
  it('whole pieces adding up to the total', () => {
    expect(spread(10, [1, 1, 1])).toEqual([3, 4, 3]);
    expect(spread(100, [120, 80])).toEqual([60, 40]);
    expect(spread(5, [0, 0])).toEqual([0, 0]);
  });
});

describe('splitParts', () => {
  it('made in one go: none', () => {
    expect(splitParts({ ...single, segments: undefined }, 'sheets')).toBeNull();
  });

  it('what each part makes, what is left as it starts', () => {
    const p = splitParts(single, 'sheets')!;
    expect(p.map(x => x.pieces)).toEqual([60, 40]);
    expect(p.map(x => x.leftPieces)).toEqual([100, 40]);
    expect(p.map(x => x.metersM)).toEqual([120, 80]);
    expect(p.map(x => x.leftM)).toEqual([200, 80]);
    expect(p[1].start).toEqual(at(2 * DAY));
    expect(p[0].sizes).toBeUndefined();
  });

  it('only what is still to make, once some is produced', () => {
    const p = splitParts({ ...single, remainingSheets: 50 }, 'sheets')!;
    expect(p.map(x => x.pieces)).toEqual([30, 20]);
    const q = splitParts({ ...single, remainingProfiles: 10 }, 'profiles')!;
    expect(q.map(x => x.pieces)).toEqual([6, 4]);
  });

  it('an order by total meters: meters only', () => {
    const p = splitParts(
      { ...single, order: { id: 'a', useTotalLength: true, totalLengthM: 200 } } as unknown as ScheduledOrder,
      'sheets'
    )!;
    expect(p.map(x => x.pieces)).toEqual([undefined, undefined]);
    expect(p.map(x => x.leftPieces)).toEqual([undefined, undefined]);
    expect(p.map(x => x.leftM)).toEqual([200, 80]);
  });

  // 30 × 1 m (60 min), then 50 × 2 m (120 min) — over the weekend.
  const multi = {
    ...single,
    order: {
      id: 'b',
      sizes: [
        { sheets: 30, length: 1000 },
        { sheets: 50, length: 2000 },
      ],
    },
    productionMinutes: 180,
    remainingMinutes: 180,
    end: at(2 * DAY + 60),
    segments: [seg(0, 120), seg(2 * DAY, 2 * DAY + 60)],
    sizeDetails: [
      { sheets: 30, length: 1000, productionMinutes: 60, remainingMinutes: 60, start: at(0), end: at(60) },
      { sheets: 50, length: 2000, productionMinutes: 120, remainingMinutes: 120, start: at(60), end: at(2 * DAY + 60) },
    ],
  } as unknown as ScheduledOrder;

  it('several sizes: what of each in each part', () => {
    const p = splitParts(multi, 'sheets')!;
    expect(p[0].sizes).toEqual([
      { sizeIdx: 0, pieces: 30, length: 1000 },
      { sizeIdx: 1, pieces: 25, length: 2000 },
    ]);
    expect(p[1].sizes).toEqual([{ sizeIdx: 1, pieces: 25, length: 2000 }]);
    expect(p.map(x => x.pieces)).toEqual([55, 25]);
    expect(p.map(x => x.leftPieces)).toEqual([80, 25]);
  });

  it('a size done is left out', () => {
    const done = {
      ...multi,
      sizeDetails: [
        { ...multi.sizeDetails![0], remainingMinutes: 0 },
        multi.sizeDetails![1],
      ],
    };
    expect(splitParts(done, 'sheets')![0].sizes).toEqual([
      { sizeIdx: 1, pieces: 25, length: 2000 },
    ]);
  });
});

describe('sizeSplit', () => {
  it('the parts of one size: where it runs in each', () => {
    const multi = {
      ...single,
      order: { id: 'b', sizes: [{ sheets: 30, length: 1000 }, { sheets: 50, length: 2000 }] },
      segments: [seg(0, 120), seg(2 * DAY, 2 * DAY + 60)],
      sizeDetails: [
        { sheets: 30, length: 1000, metersM: 30, productionMinutes: 60, remainingMinutes: 60, start: at(0), end: at(60) },
        { sheets: 50, length: 2000, metersM: 100, productionMinutes: 120, remainingMinutes: 120, start: at(60), end: at(2 * DAY + 60) },
      ],
    } as unknown as ScheduledOrder;
    expect(sizeSplit(multi, 0, 'sheets')).toBeNull();
    const s = sizeSplit(multi, 1, 'sheets')!;
    expect(s.map(x => [x.start, x.end, x.pieces, x.metersM])).toEqual([
      [at(60), at(120), 25, 50],
      [at(2 * DAY), at(2 * DAY + 60), 25, 50],
    ]);
  });

  it('an order of one size: its own parts', () => {
    expect(sizeSplit(single, 0, 'sheets')!.map(x => x.pieces)).toEqual([60, 40]);
    expect(sizeSplit(single, null, 'sheets')!.map(x => x.pieces)).toEqual([60, 40]);
  });
});

// 30 × 1 m (60 min) and 50 × 2 m (120 min), the weekend inside the second.
const twoSizes = (second: { start: number; end: number }, extra = {}) =>
  ({
    ...single,
    order: { id: 'c', sizes: [{ sheets: 30, length: 1000 }, { sheets: 50, length: 2000 }] },
    productionMinutes: 180,
    remainingMinutes: 180,
    sizeDetails: [
      { sheets: 30, length: 1000, metersM: 30, productionMinutes: 60, remainingMinutes: 60, start: at(0), end: at(60) },
      {
        sheets: 50,
        length: 2000,
        metersM: 100,
        productionMinutes: 120,
        remainingMinutes: 120,
        start: at(second.start),
        end: at(second.end),
        ...extra,
      },
    ],
  }) as unknown as ScheduledOrder;

describe('sizeParts', () => {
  it('the size the stop falls in: its parts, what is left as each starts', () => {
    const row = {
      ...twoSizes({ start: 60, end: 2 * DAY + 60 }),
      segments: [seg(0, 120), seg(2 * DAY, 2 * DAY + 60)],
    };
    expect(sizeParts(row, 0, 'sheets')).toBeNull();
    const p = sizeParts(row, 1, 'sheets')!;
    expect(p.map(x => [x.start, x.end, x.minutes])).toEqual([
      [at(60), at(120), 60],
      [at(2 * DAY), at(2 * DAY + 60), 60],
    ]);
    expect(p.map(x => x.pieces)).toEqual([25, 25]);
    expect(p.map(x => x.leftPieces)).toEqual([50, 25]);
    expect(p.map(x => x.metersM)).toEqual([50, 50]);
    expect(p.map(x => x.leftM)).toEqual([100, 50]);
    expect(p[0].sizes).toBeUndefined();
  });

  it('only what is left of it', () => {
    const row = {
      ...twoSizes({ start: 60, end: 2 * DAY + 60 }, { remainingMinutes: 60, remainingSheetsAtSize: 25 }),
      segments: [seg(0, 90), seg(2 * DAY, 2 * DAY + 30)],
    };
    const p = sizeParts(row, 1, 'sheets')!;
    expect(p.map(x => x.pieces)).toEqual([13, 12]);
    expect(p.map(x => x.leftM)).toEqual([50, 25]);
  });
});

describe('stopsBetweenSizes', () => {
  it('a stop right after a size: by that size', () => {
    const row = {
      ...twoSizes({ start: 2 * DAY, end: 2 * DAY + 120 }),
      segments: [seg(0, 60), seg(2 * DAY, 2 * DAY + 120)],
    };
    expect([...stopsBetweenSizes(row)]).toEqual([[0, { start: at(60), end: at(2 * DAY) }]]);
    expect(sizeParts(row, 0, 'sheets')).toBeNull();
    expect(sizeParts(row, 1, 'sheets')).toBeNull();
  });

  it('none inside a size, nor after a size with its own pause', () => {
    const inside = {
      ...twoSizes({ start: 60, end: 2 * DAY + 60 }),
      segments: [seg(0, 120), seg(2 * DAY, 2 * DAY + 60)],
    };
    expect(stopsBetweenSizes(inside).size).toBe(0);
    const paused = {
      ...twoSizes({ start: 2 * DAY, end: 2 * DAY + 120 }),
      segments: [seg(0, 60), seg(2 * DAY, 2 * DAY + 120)],
    } as ScheduledOrder;
    paused.sizeDetails![0].gapAfterMin = 30;
    expect(stopsBetweenSizes(paused).size).toBe(0);
    expect(stopsBetweenSizes(single).size).toBe(0);
  });

  it('a size spilling under a minute past the stop: still between the sizes', () => {
    // the first: 120 min before the weekend, 0.6 after it; then the second
    const row = {
      ...twoSizes({ start: 2 * DAY + 0.6, end: 2 * DAY + 60.6 }),
      segments: [seg(0, 120), seg(2 * DAY, 2 * DAY + 60.6)],
    } as ScheduledOrder;
    row.sizeDetails![0] = {
      ...row.sizeDetails![0],
      productionMinutes: 120.6,
      remainingMinutes: 120.6,
      end: at(2 * DAY + 0.6),
    };
    expect(sizeParts(row, 0, 'sheets')).toBeNull();
    expect([...stopsBetweenSizes(row)]).toEqual([[0, { start: at(120), end: at(2 * DAY) }]]);
  });
});
