import { describe, expect, it } from 'vitest';
import type { GlobalSettings, Order, ScheduledOrder, ScheduleResult } from '../types';
import { calculateSchedule } from './calculator';
import { chartAxis, chartModel, chartTicks, periodTotals } from './chartModel';

const fri = (h: number, m = 0) => new Date(2026, 11, 11, h, m); // Fri 11.12.2026
const settings = (startAt: Date, extra: Partial<GlobalSettings> = {}) =>
  ({
    startMode: 'manual',
    startAt: startAt.toISOString(),
    gapMode: 'continuous',
    noLimits: false,
    ...extra,
  }) as GlobalSettings;
const plan = (orders: Partial<Order>[], startAt = fri(8), extra = {}) =>
  calculateSchedule(settings(startAt, extra), orders as Order[], { now: startAt });
const reason = { id: 'r', name: 'Cambio stampo', color: 'blue', defaultMin: 60 };

describe('the orders', () => {
  it('one figure each, its sizes sections in it, their groups numbered', () => {
    const r = plan([
      {
        id: 'a',
        orderNumber: '2016',
        productName: 'Onda',
        speedMPerMin: 1,
        sizes: [
          { sheets: 30, length: 1000 },
          { sheets: 15, length: 2000, group: 1 },
        ],
        sizeGroupTitles: { g1: 'Lunghe' },
      },
      { id: 'b', sizes: [{ sheets: 60, length: 1000 }] },
    ]);
    const m = chartModel(r)!;
    expect(m.pieces.map((p) => [p.orderId, p.n, p.formIdx])).toEqual([
      ['a', 1, 0],
      ['b', 2, 1],
    ]);
    const [a, b] = m.pieces;
    expect(a.start).toEqual(fri(8));
    expect(a.end).toEqual(fri(9));
    expect(a.orderNumber).toBe('2016');
    expect(a.sections.map((s) => [s.label, s.group, s.groupTitle])).toEqual([
      ['30 × 1000', 1, undefined],
      ['15 × 2000', 2, 'Lunghe'],
    ]);
    expect(a.sections[1].start).toEqual(fri(8, 30));
    // one size: no sections, its size in the label
    expect(b.sections).toEqual([]);
    expect(b.label).toBe('60 × 1000');
    expect(m.blocks).toEqual([]);
  });

  it('the completed ones first, with the times they ran, not in the form', () => {
    const before = plan([{ id: 'x', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] }], fri(6));
    const done = { ...before.rows[0], completed: true };
    const r = plan([{ id: 'a', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] }]);
    const m = chartModel(r, [done])!;
    expect(m.pieces.map((p) => [p.orderId, p.n, p.formIdx, p.done])).toEqual([
      ['x', 1, null, true],
      ['a', 2, 0, false],
    ]);
    expect(m.start).toEqual(fri(6));
    // the time between the two isn't said to be a stop
    expect(m.stops).toEqual([]);
  });

  it("another order's sizes among its own: one figure a run", () => {
    const row = (id: string, sizes: [number, number][]) =>
      ({
        order: { id, sizes: sizes.map(() => ({ sheets: 10, length: 1000 })) },
        productionMinutes: 60,
        remainingMinutes: 60,
        gapAfterMin: 0,
        start: fri(sizes[0][0]),
        end: fri(sizes[sizes.length - 1][1]),
        sizeDetails: sizes.map(([s, e]) => ({
          sheets: 10,
          length: 1000,
          remainingMinutes: (e - s) * 60,
          start: fri(s),
          end: fri(e),
        })),
      }) as unknown as ScheduledOrder;
    const r = {
      rows: [
        row('a', [
          [8, 9],
          [10, 11],
        ]),
        row('b', [
          [9, 10],
          [11, 12],
        ]),
      ],
      startAt: fri(8),
      endAt: fri(12),
    } as ScheduleResult;
    const m = chartModel(r)!;
    expect(m.pieces.map((p) => [p.orderId, p.part, p.sections.map((s) => s.sizeIdx)])).toEqual([
      ['a', { k: 1, of: 2 }, [0]],
      ['b', { k: 1, of: 2 }, [0]],
      ['a', { k: 2, of: 2 }, [1]],
      ['b', { k: 2, of: 2 }, [1]],
    ]);
  });
});

describe('the order in production', () => {
  it('starts with what is made of it, right after the orders made', () => {
    const done = { order: { id: 'x' }, productionMinutes: 60, remainingMinutes: 0, gapAfterMin: 0, start: fri(6), end: fri(7), completed: true } as unknown as ScheduledOrder;
    const row = { order: { id: 'a' }, productionMinutes: 120, remainingMinutes: 90, gapAfterMin: 0, start: fri(8), end: fri(9, 30) } as unknown as ScheduledOrder;
    const r = { rows: [row], startAt: fri(8), endAt: fri(9, 30) } as ScheduleResult;
    const a = chartModel(r, [done], fri(8))!.pieces[1];
    expect(a.made).toEqual({ start: fri(7, 30), end: fri(8), minutes: 30 });
    expect(a.start).toEqual(fri(7, 30));
    // more made than the time since the last one ended: from its end
    const b = chartModel({ ...r, rows: [{ ...row, remainingMinutes: 0.5 + 9 }] }, [done], fri(8))!.pieces[1];
    expect(b.made?.start).toEqual(fri(7));
    // not brought up to now (a plan with some made): as it is
    expect(chartModel(r, [done], fri(12))!.pieces[1].made).toBeUndefined();
  });

  it('a published plan runs on: what ends by now is made, the one on the line up to now', () => {
    const r = plan([
      { id: 'a', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] },
      { id: 'b', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] },
      { id: 'c', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] },
    ]);
    const m = chartModel(r, [], fri(9, 20), { followPlan: true })!;
    expect(m.pieces.map((p) => p.done)).toEqual([true, false, false]);
    expect(m.pieces[1].made).toEqual({ start: fri(9), end: fri(9, 20), minutes: 20 });
    expect(m.pieces[1].start).toEqual(fri(9));
    expect(m.pieces[2].made).toBeUndefined();
    // (not following it: as it was computed)
    expect(chartModel(r, [], fri(9, 20))!.pieces.map((p) => p.done)).toEqual([false, false, false]);
  });
});

describe('pauses, blocks, stops', () => {
  it('a pause after an order and after a size; the blocks they make', () => {
    const r = plan([
      {
        id: 'a',
        speedMPerMin: 1,
        sizes: [
          { sheets: 30, length: 1000, gapEnabled: true, gapAfterMin: 30, gapReason: reason },
          { sheets: 30, length: 1000 },
        ],
        gapEnabled: true,
        gapAfterMin: 60,
        gapReason: reason,
      },
      { id: 'b', sizes: [{ sheets: 60, length: 1000 }] },
      { id: 'c', sizes: [{ sheets: 60, length: 1000 }] },
    ]);
    const m = chartModel(r)!;
    expect(
      m.pauses.map((p) => [p.key, p.minutes, p.inOrder, p.reason?.name, p.target]),
    ).toEqual([
      ['a:pause:0', 30, true, 'Cambio stampo', { kind: 'pause', orderId: 'a', formIdx: 0, sizeIdx: 0 }],
      ['a:pause', 60, false, 'Cambio stampo', { kind: 'pause', orderId: 'a', formIdx: 0 }],
    ]);
    expect(m.pauses[0].start).toEqual(fri(8, 30));
    expect(m.pauses[1].start).toEqual(fri(9, 30));
    expect(m.blocks.map((b) => [b.n, b.start, b.end])).toEqual([
      [1, fri(8), fri(9, 30)],
      [2, fri(10, 30), fri(12, 30)],
    ]);
  });

  it('the weekend: a stop in the figure, squeezed on the scale', () => {
    const r = plan([{ id: 'a', speedMPerMin: 1, sizes: [{ sheets: 1, length: 3_000_000 }] }], fri(8));
    const m = chartModel(r)!;
    expect(m.pieces).toHaveLength(1);
    expect(m.stops.length).toBeGreaterThan(0);
    const longest = m.stops.reduce((a, s) =>
      s.end.getTime() - s.start.getTime() > a.end.getTime() - a.start.getTime() ? s : a,
    );
    expect(longest.end.getTime() - longest.start.getTime()).toBeGreaterThan(24 * 3_600_000);
    const axis = chartAxis(m.start, m.end, m.busy, [], 60, 64);
    expect(axis.pos(longest.end) - axis.pos(longest.start)).toBe(64);
    const plain = (m.end.getTime() - m.start.getTime()) / 60_000;
    expect(axis.length).toBeLessThan(plain);
  });

  it('«Ferma fino a…»: its own stop, the others cut around it', () => {
    const r = {
      rows: [
        {
          order: { id: 'a' },
          productionMinutes: 120,
          remainingMinutes: 120,
          gapAfterMin: 0,
          start: fri(8),
          end: fri(14),
          segments: [
            { start: fri(8), end: fri(9), minutes: 60, metersM: 60 },
            { start: fri(13), end: fri(14), minutes: 60, metersM: 60 },
          ],
        },
      ],
      startAt: fri(8),
      endAt: fri(14),
      stops: [{ start: fri(9), end: fri(13) }],
      hold: { start: fri(9), end: fri(12), reason },
    } as unknown as ScheduleResult;
    const m = chartModel(r)!;
    expect(m.stops.map((s) => [s.start, s.end, !!s.hold])).toEqual([
      [fri(9), fri(12), true],
      [fri(12), fri(13), false],
    ]);
  });
});

describe('the scale', () => {
  const busy = [
    { start: fri(8), end: fri(10) },
    { start: fri(20), end: fri(21) },
  ];

  it('as many px an hour where something is made; a long idle stretch capped', () => {
    const axis = chartAxis(fri(8), fri(21), busy, [], 60, 64);
    expect(axis.pos(fri(8))).toBe(0);
    expect(axis.pos(fri(9))).toBe(60);
    expect(axis.pos(fri(10))).toBe(120);
    expect(axis.pos(fri(20))).toBe(184);
    expect(axis.pos(fri(15))).toBe(152);
    expect(axis.length).toBe(244);
    expect(axis.time(60)).toBe(fri(9).getTime());
    expect(axis.time(152)).toBe(fri(15).getTime());
    // a short one as it is
    expect(chartAxis(fri(8), fri(21), busy, [], 4, 64).length).toBe(52);
  });

  it('each stop and pause in it squeezed on its own', () => {
    const axis = chartAxis(fri(8), fri(21), busy, [fri(11)], 60, 64);
    expect(axis.pos(fri(11)) - axis.pos(fri(10))).toBe(60);
    expect(axis.pos(fri(20)) - axis.pos(fri(11))).toBe(64);
  });

  it('ticks where nothing is squeezed, the day on the first of each', () => {
    const axis = chartAxis(fri(8), fri(21), busy, [], 60, 64);
    const ticks = chartTicks(axis, 60);
    expect(ticks.map((k) => new Date(k.at).getHours())).toEqual([8, 9, 10, 20, 21]);
    expect(ticks.map((k) => k.day)).toEqual([true, false, false, false, false]);
  });
});

describe('a period', () => {
  const two = () =>
    plan([
      {
        id: 'a',
        speedMPerMin: 1,
        sizes: [
          { sheets: 30, length: 1000 },
          { sheets: 15, length: 2000 },
        ],
      },
      { id: 'b', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] },
    ]);

  it('what is made in it: the parts of the sizes and orders inside', () => {
    const m = chartModel(two())!;
    expect(m.unit).toBe('sheets');
    // a's second size (08:30–09:00) and half of b (09:00–09:30)
    expect(periodTotals(m, fri(8, 30), fri(9, 30))).toEqual({
      orders: 2,
      count: 45,
      meters: 60,
      minutes: 60,
      stopMinutes: 0,
    });
    // all of it
    expect(periodTotals(m, fri(6), fri(12))).toMatchObject({ orders: 2, count: 105, meters: 120, minutes: 120 });
    // nothing then
    expect(periodTotals(m, fri(12), fri(14))).toMatchObject({ orders: 0, count: null, meters: 0, minutes: 0 });
    // (under half a minute of it: not counted)
    expect(periodTotals(m, new Date(fri(10).getTime() - 15_000), fri(12)).orders).toBe(0);
  });

  it('a stop in it: its time; nothing made in it counted', () => {
    const r = plan([{ id: 'a', speedMPerMin: 1, sizes: [{ sheets: 1, length: 3_000_000 }] }], fri(8));
    const m = chartModel(r)!;
    const longest = m.stops.reduce((a, s) =>
      s.end.getTime() - s.start.getTime() > a.end.getTime() - a.start.getTime() ? s : a,
    );
    const len = (longest.end.getTime() - longest.start.getTime()) / 60_000;
    expect(periodTotals(m, longest.start, longest.end)).toMatchObject({ orders: 0, minutes: 0, stopMinutes: len });
    // an hour each side: an hour made each side
    const hour = 3_600_000;
    const around = periodTotals(m, new Date(longest.start.getTime() - hour), new Date(longest.end.getTime() + hour));
    expect(around.orders).toBe(1);
    expect(around.minutes).toBeCloseTo(120, 5);
    expect(around.meters).toBeCloseTo(120, 5);
    expect(around.stopMinutes).toBe(len);
  });

  it('the order on the line: what was made of it before the plan too', () => {
    const r = plan([
      { id: 'a', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] },
      { id: 'b', speedMPerMin: 1, sizes: [{ sheets: 60, length: 1000 }] },
    ]);
    const m = chartModel(r, [], fri(9, 20), { followPlan: true })!;
    expect(periodTotals(m, fri(9), fri(9, 20))).toMatchObject({ orders: 1, count: 20, meters: 20, minutes: 20 });
    expect(periodTotals(m, fri(9), fri(10))).toMatchObject({ orders: 1, count: 60, meters: 60, minutes: 60 });
  });
});
