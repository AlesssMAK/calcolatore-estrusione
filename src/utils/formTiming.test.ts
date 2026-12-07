import { describe, expect, it } from 'vitest';
import { calculateSchedule } from './calculator';
import {
  activeStep,
  orderBegun,
  orderStart,
  resultNow,
  rowForOrder,
  sizeSplitFor,
  sizeTiming,
  totalSplitFor,
} from './formTiming';
import type { GlobalSettings, Order, ScheduledOrder } from '../types';

const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m); // Oct 2026
// 24/7 from Tuesday 10:00 at 1 m/min: 60 × 1000 mm (60 min), 30 × 2000 mm (60 min).
const settings = {
  startMode: 'manual',
  startAt: at(13, 10).toISOString(),
  gapMode: 'continuous',
  noLimits: true,
} as GlobalSettings;
const order = {
  id: 'o1',
  speedMPerMin: 1,
  sizes: [
    { sheets: 60, length: 1000, uid: 'a' },
    { sheets: 30, length: 2000, uid: 'b' },
  ],
} as Order;
const result = calculateSchedule(settings, [order], { mode: 'sheets', now: at(13, 10) });
const row = rowForOrder(result, 'o1');

describe('when a form size ends', () => {
  it('finds the order by id and the size by uid, with the time per sheet', () => {
    expect(rowForOrder(result, 'missing')).toBeUndefined();
    const t = sizeTiming(row, { uid: 'b', length: 2000 }, 1);
    expect(t?.end).toEqual(at(13, 12));
    expect(t?.perItemMin).toBe(2); // 2 m at 1 m/min
  });

  it('follows the size when it moved in the form', () => {
    expect(sizeTiming(row, { uid: 'b', length: 2000 }, 0)?.end).toEqual(at(13, 12));
  });

  it('has nothing for a size changed since the last Calcola', () => {
    expect(sizeTiming(row, { uid: 'b', length: 2500 }, 1)).toBeUndefined();
    expect(sizeTiming(row, { length: 1500 }, 0)).toBeUndefined();
  });
});

describe('when a form size / order starts', () => {
  it('a size: its own start, and whether some of it is made', () => {
    const t = sizeTiming(row, { uid: 'b', length: 2000 }, 1);
    expect(t?.start).toEqual(at(13, 11));
    expect(t?.begun).toBe(false);
  });

  it('an order: from its first size still to make', () => {
    expect(orderStart(row!)).toEqual(at(13, 10));
    const half = { ...order, producedSheets: [{ sizeIndex: 0, value: 60 }] } as Order;
    const later = calculateSchedule(settings, [half], { mode: 'sheets', now: at(13, 10) });
    const r = rowForOrder(later, 'o1')!;
    expect(orderStart(r)).toEqual(r.sizeDetails![1]!.start);
    expect(orderBegun(r)).toBe(true);
  });

  it('a result keeps the moment it was first shown', () => {
    const first = resultNow(result);
    expect(resultNow(result)).toBe(first);
    expect(resultNow({ ...result })).toBeGreaterThanOrEqual(first);
  });
});

describe('the step in production', () => {
  it('the first size not done, in time', () => {
    expect(activeStep(result)).toEqual({ row: 0, size: 0 });
    const half = { ...order, producedSheets: [{ sizeIndex: 0, value: 60 }] } as Order;
    const later = calculateSchedule(settings, [half], { mode: 'sheets', now: at(13, 10) });
    expect(activeStep(later)).toEqual({ row: 0, size: 1 });
  });

  it('the same while the line still stands (it starts later)', () => {
    const later = { ...settings, noLimits: false, startAt: at(13, 12).toISOString() };
    const waiting = calculateSchedule(later, [order], { mode: 'sheets', now: at(13, 10) });
    expect(waiting.rows[0]!.start.getTime()).toBeGreaterThan(at(13, 10).getTime());
    expect(activeStep(waiting)).toEqual({ row: 0, size: 0 });
  });

  it('none once all is made', () => {
    const done = {
      ...order,
      producedSheets: [
        { sizeIndex: 0, value: 60 },
        { sizeIndex: 1, value: 30 },
      ],
    } as Order;
    const made = calculateSchedule(settings, [done], { mode: 'sheets', now: at(13, 10) });
    expect(activeStep(made)).toBeNull();
  });
});

describe('a form size the schedule splits', () => {
  const t0 = new Date(2026, 11, 12, 1, 0);
  const tm = (min: number) => new Date(t0.getTime() + min * 60_000);
  const seg = (from: number, to: number) => ({
    start: tm(from),
    end: tm(to),
    minutes: to - from,
    metersM: to - from,
  });
  // 100 × 2 m: 120 min before the weekend, 80 after.
  const split = {
    order: { id: 's', sizes: [{ sheets: 100, length: 2000, uid: 'u' }] },
    productionMinutes: 200,
    remainingMinutes: 200,
    start: tm(0),
    end: tm(2960),
    segments: [seg(0, 120), seg(2880, 2960)],
  } as unknown as ScheduledOrder;

  it('its parts, while count and length are the ones calculated', () => {
    expect(
      sizeSplitFor(split, { uid: 'u', sheets: 100, length: 2000 }, 0, 'sheets')?.map(p => p.pieces)
    ).toEqual([60, 40]);
    expect(sizeSplitFor(split, { uid: 'u', sheets: 120, length: 2000 }, 0, 'sheets')).toBeNull();
    expect(sizeSplitFor(split, { uid: 'u', sheets: 100, length: 2500 }, 0, 'sheets')).toBeNull();
  });

  it('none for a size made in one go', () => {
    expect(sizeSplitFor(row, { uid: 'b', sheets: 30, length: 2000 }, 1, 'sheets')).toBeNull();
  });

  it('an order by total meters, while its meters are the same', () => {
    const byMeters = {
      ...split,
      order: { id: 's', useTotalLength: true, totalLengthM: 200 },
    } as unknown as ScheduledOrder;
    expect(totalSplitFor(byMeters, 200, 'sheets')?.map(p => p.metersM)).toEqual([120, 80]);
    expect(totalSplitFor(byMeters, 250, 'sheets')).toBeNull();
    expect(sizeSplitFor(byMeters, { sheets: 1, length: 1 }, 0, 'sheets')).toBeNull();
  });
});
