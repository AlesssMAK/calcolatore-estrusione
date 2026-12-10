import { describe, expect, it } from 'vitest';
import { completeIn, uncompleteIn, unrestoreIn } from './organizeStage';
import type { FormValues } from '../formSchema';

type Orders = FormValues['orders'];
const list = (orders: object[]) => orders as unknown as Orders;

describe('organizeStage', () => {
  const orders = list([
    {
      id: 'a',
      sizes: [
        { sheets: 60, length: 1000 },
        { sheets: 30, length: 2000 },
      ],
      producedSheets: [{ sizeIndex: 0, value: 10 }],
    },
    { id: 'b', useTotalLength: true, totalLengthM: 120.4 },
  ]);

  it('✓ makes every size of an order', () => {
    const out = completeIn(orders, 'a', 'sheets');
    expect(out[0].producedSheets).toEqual([
      { sizeIndex: 0, value: 60 },
      { sizeIndex: 1, value: 30 },
    ]);
    expect(out[1]).toBe(orders[1]);
  });

  it('✓ makes all the meters of a total-length order', () => {
    const out = completeIn(orders, 'b', 'profiles');
    expect(out[1].producedProfiles).toEqual([{ value: 120 }]);
    expect(out[1].producedItemLength).toEqual([{ value: 1000 }]);
  });

  it('taking ✓ back gives the produced as it was', () => {
    const done = completeIn(orders, 'a', 'sheets');
    const back = uncompleteIn(done, 'a', orders, 'sheets');
    expect(back[0].producedSheets).toEqual([{ sizeIndex: 0, value: 10 }]);
    expect(back[0].producedPallets).toBeUndefined();
    expect(back[0].sizes).toEqual(orders[0].sizes);
  });

  it('a brought-back order out again: its block keeps its pause', () => {
    const pause = { gapEnabled: true, gapAfterMin: 30 };
    const rows = list([
      { id: 'x', sizes: [{ sheets: 1, length: 1000 }] },
      { id: 'back', sizes: [{ sheets: 1, length: 1000 }], ...pause },
      { id: 'y', sizes: [{ sheets: 1, length: 1000 }] },
    ]);
    const out = unrestoreIn(rows, 'back', 'continuous');
    expect(out.map((o) => o.id)).toEqual(['x', 'y']);
    expect(out[0]).toMatchObject(pause);
    expect(out[1].gapEnabled).toBeFalsy();
  });

  it('a brought-back block of its own goes with its pause', () => {
    const rows = list([
      { id: 'back', sizes: [{ sheets: 1, length: 1000 }], gapEnabled: true, gapAfterMin: 30 },
      { id: 'y', sizes: [{ sheets: 1, length: 1000 }] },
    ]);
    const out = unrestoreIn(rows, 'back', 'continuous');
    expect(out.map((o) => o.id)).toEqual(['y']);
    expect(out[0].gapEnabled).toBeFalsy();
  });
});
