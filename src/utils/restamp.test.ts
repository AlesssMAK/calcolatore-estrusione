import { describe, expect, it } from 'vitest';
import { buildAdvancedCalc, splitCompleted } from './advance';
import { calculateSchedule } from './calculator';
import { restamp, startMovedLater, unstart, type FreshProgress } from './restamp';
import type { FormValues } from '../formSchema';
import type { SavedCalculation } from '../lib/calcHistory';
import type { Order, ScheduleSnapshot } from '../types';

const at = (h: number, m = 0) => new Date(2026, 4, 11, h, m); // Mon
const snapshot: ScheduleSnapshot = { warmupMinutes: 0, shutdownMinutes: 0, schedule: null };

type OrderIn = Partial<Order> & { id: string };

function entryOf(orders: OrderIn[]): SavedCalculation {
  const values = {
    settings: { startMode: 'manual', startAt: at(6).toISOString(), gapMode: 'continuous' },
    orders: structuredClone(orders),
  } as unknown as FormValues;
  const result = calculateSchedule(values.settings, values.orders, { now: at(6) });
  return { id: 'x', ts: at(6).getTime(), label: 't', result, values, snapshot };
}

// "a" 60 × 1000 + 30 × 2000 mm (06–08), "b" 60 × 1000 mm (08–09), 1 m/min.
const plan = () =>
  entryOf([
    {
      id: 'a',
      speedMPerMin: 1,
      sizes: [
        { sheets: 60, length: 1000 },
        { sheets: 30, length: 2000 },
      ],
    },
    { id: 'b', sizes: [{ sheets: 60, length: 1000 }] },
  ] as OrderIn[]);

/** The calc opened at `now`: what the form is given. */
const opened = (entry: SavedCalculation, now: Date) => buildAdvancedCalc(entry, now, snapshot)!;

/** Where it stands at `now` (what a re-open then would give). */
function freshAt(entry: SavedCalculation, now: Date): FreshProgress {
  const adv = opened(entry, now);
  const before = new Set((entry.completedRows ?? []).map((r) => r.order.id));
  return { values: adv.values, done: adv.completedRows.filter((r) => !before.has(r.order.id)) };
}

const counts = (o: Order | undefined) =>
  (o?.producedSheets ?? []).map((e) => [e.sizeIndex, e.value ?? 0]);

/** "Calcola" at `now` on these values, as the form does it. */
function calcola(values: FormValues, now: Date) {
  const scheduleOf = (orders: FormValues['orders']) =>
    calculateSchedule(values.settings, orders, { now });
  return splitCompleted(values.orders, scheduleOf(values.orders), values.settings.gapMode, scheduleOf);
}

describe('restamp (a tracked calc open for long, then "Calcola")', () => {
  it('nothing touched: the progress of now, the same end as opening it now', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values; // a: 30 of size 1
    const out = restamp(structuredClone(got), got, freshAt(entry, at(8, 30)), 'sheets')!;
    expect(out).not.toBeNull();
    // "a" is made by now (all of it); "b" has 30 made.
    expect(counts(out.values.orders[0])).toEqual([
      [0, 60],
      [1, 30],
    ]);
    expect(counts(out.values.orders[1])).toEqual([[0, 30]]);
    const split = calcola(out.values, at(8, 30));
    expect(split.completed.map((r) => r.order.id)).toEqual(['a']);
    expect(split.result.endAt.getTime()).toBe(opened(entry, at(8, 30)).result.endAt.getTime());
    // …and "a" goes to the completed list with the times it ran.
    const row = out.done.get('a')!;
    expect(row.end.getTime()).toBe(at(8).getTime());
  });

  it('without it the old progress would start again from now', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values;
    const stale = calcola(got, at(8, 30));
    expect(stale.result.endAt.getTime()).toBeGreaterThan(at(10).getTime());
  });

  it('a size changed by hand keeps it; the other sizes take now', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values;
    const values = structuredClone(got);
    // ✓ on the second size of "a" (all 30), the first one left alone.
    values.orders[0]!.producedSheets = [
      { sizeIndex: 0, value: 30 },
      { sizeIndex: 1, value: 30 },
    ];
    const out = restamp(values, got, freshAt(entry, at(7, 30)), 'sheets')!;
    expect(counts(out.values.orders[0])).toEqual([
      [0, 60],
      [1, 30],
    ]);
  });

  it('a count entered by hand stays, even if the plan says otherwise', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values;
    const values = structuredClone(got);
    values.orders[0]!.producedSheets = [
      { sizeIndex: 0, value: 20 },
      { sizeIndex: 1, value: 0 },
    ];
    const out = restamp(values, got, freshAt(entry, at(7, 30)), 'sheets')!;
    // Size 1 untouched → where the plan has it by 07:30 (15 of 2 m at 1 m/min).
    expect(counts(out.values.orders[0])).toEqual([
      [0, 20],
      [1, 15],
    ]);
    expect(out.done.size).toBe(0);
  });

  it('the rows a size block seeds, a 0 or a hole are no change', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values;
    const values = structuredClone(got);
    values.orders[0]!.producedSheets = [
      { sizeIndex: 0, value: 30 },
      { sizeIndex: 1 },
      { sizeIndex: 1, value: undefined },
    ];
    values.orders[0]!.sheetsPerPallet = [{ sizeIndex: 0 }, { sizeIndex: 1 }];
    values.orders[0]!.producedPallets = [{ sizeIndex: 0 }, { sizeIndex: 1 }];
    const out = restamp(values, got, freshAt(entry, at(7, 30)), 'sheets')!;
    expect(counts(out.values.orders[0]).filter(([, v]) => v)).toEqual([
      [0, 60],
      [1, 15],
    ]);
    // The arrays stay parallel: a size's rows at the same places in each.
    const o = out.values.orders[0]!;
    const tags = (a?: { sizeIndex?: number }[]) => (a ?? []).map((e) => e.sizeIndex);
    expect(tags(o.sheetsPerPallet)).toEqual(tags(o.producedSheets));
    expect(tags(o.producedPallets)).toEqual(tags(o.producedSheets));
  });

  it('an order with sizes added or removed, or a new one, stays as it is', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values;
    const values = structuredClone(got);
    values.orders[0]!.sizes = [...values.orders[0]!.sizes!, { sheets: 5, length: 1000 }];
    values.orders.push({ id: 'c', sizes: [{ sheets: 10, length: 1000 }] } as Order);
    const out = restamp(values, got, freshAt(entry, at(7, 30)), 'sheets');
    expect(out).toBeNull();
  });

  it('nothing moved since: nothing to take', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values;
    expect(restamp(structuredClone(got), got, freshAt(entry, at(6, 30)), 'sheets')).toBeNull();
  });

  it('a total-meters order takes the meters made by now', () => {
    const entry = entryOf([{ id: 'm', useTotalLength: true, totalLengthM: 600, speedMPerMin: 1 }]);
    const got = opened(entry, at(7)).values; // 60 m
    const out = restamp(structuredClone(got), got, freshAt(entry, at(11)), 'sheets')!;
    expect(out.values.orders[0]!.producedSheets).toEqual([{ value: 300 }]);
    expect(out.values.orders[0]!.producedItemLength).toEqual([{ value: 1000 }]);
  });

  it('a pause between blocks running now: the next block still waits for its end', () => {
    // A 120 m (06–08) ⏸ 2 h (08–10) | B 60 m (10–11).
    const entry = entryOf([
      {
        id: 'a',
        useTotalLength: true,
        totalLengthM: 120,
        speedMPerMin: 1,
        gapEnabled: true,
        gapAfterMin: 120,
        gapReason: { id: 'r', name: 'Cambio stampo', color: 'blue', defaultMin: 120 },
      },
      { id: 'b', useTotalLength: true, totalLengthM: 60 },
    ] as OrderIn[]);
    const got = opened(entry, at(7)).values;
    const out = restamp(structuredClone(got), got, freshAt(entry, at(9)), 'sheets')!;
    expect(out.values.settings.resumeAt).toBe(at(10).toISOString());
    const split = calcola(out.values, at(9));
    expect(split.completed.map((r) => r.order.id)).toEqual(['a']);
    expect(split.result.endAt.getTime()).toBe(at(11).getTime());
  });

  it('a start changed by hand stays', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values;
    const values = structuredClone(got);
    values.settings = { ...values.settings, startMode: 'manual', startAt: at(12).toISOString() };
    const out = restamp(values, got, freshAt(entry, at(7, 30)), 'sheets')!;
    expect(out.values.settings.startMode).toBe('manual');
    expect(out.values.settings.startAt).toBe(at(12).toISOString());
  });
});

describe('unstart (the start of a tracked calc moved to later by hand)', () => {
  const later = (v: FormValues, when: Date): FormValues => ({
    ...v,
    settings: { ...v.settings, startMode: 'manual', startAt: when.toISOString() },
  });

  it('only a start moved by hand to after now', () => {
    const got = opened(plan(), at(6, 30)).values;
    const now = at(7).getTime();
    expect(startMovedLater(later(got, at(9)).settings, got.settings, now)).toBe(true);
    // not moved / moved to before now
    expect(startMovedLater(got.settings, got.settings, now)).toBe(false);
    expect(startMovedLater(later(got, at(6, 45)).settings, got.settings, now)).toBe(false);
  });

  it('what the time made is undone: nothing made, the plan from the new start', () => {
    const entry = plan();
    // Opened at 08:30: "a" made by then (completed), "b" 30 made.
    const adv = opened(entry, at(8, 30));
    expect(adv.completedRows.map((r) => r.order.id)).toEqual(['a']);
    const got = adv.values;
    const out = unstart(later(structuredClone(got), at(10)), got, entry.values!, 'sheets')!;
    expect(out.undone).toEqual(new Set(['a']));
    expect(out.values.orders.map((o) => o.id)).toEqual(['a', 'b']);
    expect(out.values.orders.map(counts)).toEqual([[], []]);
    expect(out.values.settings.startAt).toBe(at(10).toISOString());
    const split = calcola(out.values, at(8, 30));
    expect(split.completed).toEqual([]);
    expect(split.result.startAt).toEqual(at(10));
    expect(split.result.endAt).toEqual(at(13));
  });

  it('a count entered by hand stays', () => {
    const entry = plan();
    const got = opened(entry, at(6, 30)).values; // a: 30 of size 1 (the time's)
    const mine = later(structuredClone(got), at(10));
    mine.orders[0].producedSheets = [{ sizeIndex: 0, value: 10 }];
    const out = unstart(mine, got, entry.values!, 'sheets');
    // (nothing of the time's left to undo: the size was changed by hand)
    expect(out).toBeNull();
  });

  it('the time made nothing: nothing to undo', () => {
    const entry = plan();
    const got = structuredClone(entry.values!);
    expect(unstart(later(structuredClone(got), at(10)), got, entry.values!, 'sheets')).toBeNull();
  });
});
