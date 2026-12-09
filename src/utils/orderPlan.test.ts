import { describe, expect, it } from 'vitest';
import type { GlobalSettings, Order } from '../types';
import { calculateSchedule } from './calculator';
import { orderPlan } from './orderPlan';

const fri = (h: number, m = 0) => new Date(2026, 11, 11, h, m); // Fri 11.12.2026
const plan = (orders: Partial<Order>[], startAt = fri(8)) =>
  calculateSchedule(
    {
      startMode: 'manual',
      startAt: startAt.toISOString(),
      gapMode: 'continuous',
      noLimits: false,
    } as GlobalSettings,
    orders as Order[],
    { now: startAt, mode: 'sheets' },
  );

// a: 30 min of 30 × 1000, then 30 min of 15 × 2000; b: an hour of 60 × 1000.
const r = plan([
  {
    id: 'a',
    orderNumber: '2016',
    speedMPerMin: 1,
    sizes: [
      { sheets: 30, length: 1000 },
      { sheets: 15, length: 2000 },
    ],
  },
  { id: 'b', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] },
]);

describe('orderPlan', () => {
  it('the one on the line: its times, what is made of it by then, each size', () => {
    const a = orderPlan(r, [], 'a', fri(8, 45))!;
    expect(a.state).toBe('running');
    expect(a.start).toEqual(fri(8));
    expect(a.end).toEqual(fri(9));
    expect(a.minutes).toBe(60);
    expect(a.unit).toBe('pieces');
    expect(a.total).toBe(45);
    // the first size made, half the second
    expect(a.produced).toBe(30 + 8);
    expect(a.sizes.map((s) => [s.sheets, s.length, s.state, s.produced, s.minutes])).toEqual([
      [30, 1000, 'done', 30, 30],
      [15, 2000, 'running', 8, 30],
    ]);
    expect(a.sizes[1].start).toEqual(fri(8, 30));
    expect(a.sizes[1].end).toEqual(fri(9));
  });

  it('one still to come: when it starts, nothing made; later, made', () => {
    const b = orderPlan(r, [], 'b', fri(8, 45))!;
    expect([b.state, b.start, b.end, b.minutes, b.produced, b.total]).toEqual([
      'next',
      fri(9),
      fri(10),
      60,
      0,
      60,
    ]);
    expect(b.sizes).toEqual([]);
    expect(orderPlan(r, [], 'b', fri(9, 30))).toMatchObject({ state: 'running', produced: 30 });
    expect(orderPlan(r, [], 'a', fri(9, 30))).toMatchObject({ state: 'done', produced: 45 });
  });

  it('one made before: done, with the times it ran', () => {
    const done = { ...plan([{ id: 'x', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] }], fri(6)).rows[0], completed: true };
    const x = orderPlan(r, [done], 'x', fri(8))!;
    expect([x.state, x.start, x.end, x.minutes, x.produced, x.total]).toEqual([
      'done',
      fri(6),
      fri(7),
      60,
      60,
      60,
    ]);
  });

  it('one begun before the plan was made: no start said; one not in it: null', () => {
    const begun = plan([
      {
        id: 'c',
        speedMPerMin: 1,
        sizes: [{ sheets: 60, length: 1000 }],
        producedSheets: [{ sizeIndex: 0, value: 20 }],
      },
    ]);
    const c = orderPlan(begun, [], 'c', fri(8))!;
    expect(c.start).toBeNull();
    expect(c.produced).toBe(20);
    expect(c.state).toBe('running');
    expect(orderPlan(r, [], 'nope', fri(8))).toBeNull();
  });
});
