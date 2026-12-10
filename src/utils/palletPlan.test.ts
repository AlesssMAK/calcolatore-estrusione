import { describe, expect, it } from 'vitest';
import {
  evenPlan,
  palletPlan,
  palletsReached,
  planLabel,
  rowsTotal,
  sheetsOnPallets,
} from './palletPlan';

describe('palletPlan — by «Lastre per Bancale»', () => {
  it('a whole number of pallets: as they are', () => {
    expect(palletPlan(300, 50)).toEqual([50, 50, 50, 50, 50, 50]);
  });

  it('the rest spread on them, one at a time, the first ones first', () => {
    expect(palletPlan(306, 50)).toEqual([51, 51, 51, 51, 51, 51]);
    expect(palletPlan(304, 50)).toEqual([51, 51, 51, 51, 50, 50]);
  });

  it('two a row: in pairs (one left over: on the first)', () => {
    expect(palletPlan(306, 50, 2)).toEqual([52, 52, 52, 50, 50, 50]);
    expect(palletPlan(305, 50, 2)).toEqual([53, 52, 50, 50, 50, 50]);
  });

  it('a big rest: spread all the same, with no limit', () => {
    expect(palletPlan(340, 50)).toEqual([57, 57, 57, 57, 56, 56]);
    expect(palletPlan(340, 50, 2)).toEqual([58, 58, 56, 56, 56, 56]);
  });

  it('fewer sheets than a pallet: one pallet', () => {
    expect(palletPlan(30, 50)).toEqual([30]);
  });

  it('nothing to plan: no sheets, no rate', () => {
    expect(palletPlan(0, 50)).toBeNull();
    expect(palletPlan(undefined, 50)).toBeNull();
    expect(palletPlan(300, undefined)).toBeNull();
  });
});

describe('palletPlan — the order\'s own composition', () => {
  const rows = [
    { pallets: 3, sheets: 52 },
    { pallets: 3, sheets: 50 },
  ];

  it('as written, over «Lastre per Bancale»', () => {
    expect(palletPlan(306, 40, 1, rows)).toEqual([52, 52, 52, 50, 50, 50]);
    expect(rowsTotal(rows)).toBe(306);
  });

  it('short of the sheets: more pallets of the rate (its last row\'s without)', () => {
    expect(palletPlan(400, 50, 1, rows)).toEqual([52, 52, 52, 50, 50, 50, 50, 44]);
    expect(palletPlan(330, undefined, 1, rows)).toEqual([52, 52, 52, 50, 50, 50, 24]);
  });

  it('over them: it ends sooner', () => {
    expect(palletPlan(200, 50, 1, rows)).toEqual([52, 52, 52, 44]);
  });

  it('a row half filled says nothing', () => {
    expect(palletPlan(300, 50, 1, [{ pallets: 3 }, { sheets: 52 }])).toEqual([
      50, 50, 50, 50, 50, 50,
    ]);
  });
});

describe('a plan read', () => {
  const plan = [52, 52, 52, 50, 50, 50];

  it('in short', () => {
    expect(planLabel(plan)).toBe('3 × 52 + 3 × 50');
    expect(planLabel([51, 51])).toBe('2 × 51');
    expect(evenPlan(plan)).toBe(false);
    expect(evenPlan([51, 51])).toBe(true);
  });

  it('the sheets on its first pallets, the pallets sheets reach', () => {
    expect(sheetsOnPallets(plan, 2)).toBe(104);
    expect(sheetsOnPallets(plan, 9)).toBe(306);
    expect(palletsReached(plan, 0)).toBe(0);
    expect(palletsReached(plan, 52)).toBe(1);
    expect(palletsReached(plan, 53)).toBe(2);
    expect(palletsReached(plan, 999)).toBe(6);
  });
});
