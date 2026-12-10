import { describe, it, expect } from 'vitest';
import {
  calculateOrderLengthM,
  calculatePackages,
  calculateProductionMinutes,
  calculateSchedule,
  calculateTotalProfiles,
  orderSizeList,
  productionMinutesBetween,
  progressAsOf,
  splitDuration,
  advanceAlongWindows,
} from './calculator';
import type {
  GlobalSettings,
  Order,
  ScheduleSnapshot,
  WeekendDay,
  WeekendWork,
  WeekSchedule,
} from '../types';

describe('calculateOrderLengthM', () => {
  it('converts sheets × mm to meters', () => {
    expect(
      calculateOrderLengthM({ id: '1', sheets: 100, sheetLengthMm: 6000 }),
    ).toBe(600);
    expect(
      calculateOrderLengthM({ id: '1', sheets: 50, sheetLengthMm: 3000 }),
    ).toBe(150);
  });

  it('sums sizes[] when present', () => {
    expect(
      calculateOrderLengthM({
        id: '1',
        sizes: [
          { sheets: 100, length: 6000 },
          { sheets: 50, length: 3000 },
        ],
      }),
    ).toBe(750);
  });

  it('prefers sizes[] over sheets/sheetLengthMm if both present', () => {
    expect(
      calculateOrderLengthM({
        id: '1',
        sheets: 999,
        sheetLengthMm: 9999,
        sizes: [{ sheets: 10, length: 1000 }],
      }),
    ).toBe(10);
  });

  it('uses totalLengthM directly when useTotalLength is true', () => {
    expect(
      calculateOrderLengthM({
        id: '1',
        useTotalLength: true,
        totalLengthM: 425.5,
        sizes: [{ sheets: 999, length: 9999 }],
      }),
    ).toBe(425.5);
  });
});

describe('orderSizeList (sizes of a completed order)', () => {
  it('lists each size as count × length with its meters', () => {
    expect(
      orderSizeList({
        id: '1',
        sizes: [
          { sheets: 200, length: 6000 },
          { sheets: 150, length: 4000 },
          { sheets: 10 }, // incomplete → left out
        ],
      }),
    ).toEqual([
      { sheets: 200, length: 6000, metersM: 1200 },
      { sheets: 150, length: 4000, metersM: 600 },
    ]);
  });

  it('has none for a total-meters order', () => {
    expect(
      orderSizeList({
        id: '1',
        useTotalLength: true,
        totalLengthM: 500,
        sizes: [{ sheets: 10, length: 1000 }],
      }),
    ).toEqual([]);
  });
});

describe('calculateTotalProfiles', () => {
  it('returns sum of sizes[].sheets when present', () => {
    expect(
      calculateTotalProfiles({
        id: '1',
        sizes: [
          { sheets: 100, length: 6000 },
          { sheets: 50, length: 3000 },
        ],
      }),
    ).toBe(150);
  });

  it('returns undefined when useTotalLength is true', () => {
    expect(
      calculateTotalProfiles({
        id: '1',
        useTotalLength: true,
        totalLengthM: 100,
      }),
    ).toBeUndefined();
  });

  it('falls back to legacy sheets field', () => {
    expect(
      calculateTotalProfiles({ id: '1', sheets: 42, sheetLengthMm: 1000 }),
    ).toBe(42);
  });
});

describe('calculateSchedule — produced (profiles)', () => {
  it('producedProfiles shortens remaining time proportionally', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [{ sheets: 100, length: 6000, profilesPerPackage: 20 }],
          producedProfiles: [{ value: 50 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'profiles' },
    );

    const row = result.rows[0]!;
    expect(row.totalProfiles).toBe(100);
    expect(row.producedProfiles).toBe(50);
    expect(row.remainingProfiles).toBe(50);
    expect(row.producedPackages).toBe(3);
    expect(row.productionMinutes).toBe(120);
    expect(row.remainingMinutes).toBe(60);
  });

  it('producedPackages cross-converts to producedProfiles via perPackage', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [{ sheets: 100, length: 6000, profilesPerPackage: 20 }],
          producedPackages: [{ value: 2 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'profiles' },
    );

    const row = result.rows[0]!;
    expect(row.producedProfiles).toBe(40);
    expect(row.producedPackages).toBe(2);
    expect(row.remainingProfiles).toBe(60);
  });
});

describe('calculateSchedule — produced under useTotalLength', () => {
  it('sheets: producedSheets × itemLength shortens time pro-rata', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 1200,
          producedSheets: [{ value: 100 }],
          producedItemLength: [{ value: 6000 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'sheets' },
    );

    const row = result.rows[0]!;
    // totalSheets is unknown under useTotalLength (batches may have different lengths)
    expect(row.totalSheets).toBeUndefined();
    expect(row.producedSheets).toBe(100);
    expect(row.productionMinutes).toBe(240);
    expect(row.remainingMinutes).toBe(120);
  });

  it('profiles: producedProfiles × itemLength shortens time pro-rata', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 600,
          producedProfiles: [{ value: 50 }],
          producedItemLength: [{ value: 6000 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'profiles' },
    );

    const row = result.rows[0]!;
    // totalProfiles is unknown under useTotalLength
    expect(row.totalProfiles).toBeUndefined();
    expect(row.producedProfiles).toBe(50);
    expect(row.productionMinutes).toBe(120);
    expect(row.remainingMinutes).toBe(60);
  });

  it('sheets: per-batch sheetsPerPallet inherits within order, blank batches use previous', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    // 2 batches: [pallets=4, perPallet=10, length=6000mm]; [pallets=2, perPallet=blank=>10, length=3000mm]
    // produced sheets = 4*10 + 2*10 = 60 sheets total
    // producedLengthM = (40 * 6000 + 20 * 3000) / 1000 = 240 + 60 = 300m
    // total = 600m → fraction = 0.5; productionMinutes 600/5 = 120; remaining 60.
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 600,
          producedPallets: [{ value: 4 }, { value: 2 }],
          sheetsPerPallet: [{ value: 10 }, { value: undefined }],
          producedItemLength: [{ value: 6000 }, { value: 3000 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'sheets' },
    );
    const row = result.rows[0]!;
    expect(row.producedSheets).toBe(60);
    expect(row.producedPallets).toBe(6);
    expect(row.sheetsPerPallet).toBeUndefined(); // mixed/per-batch
    expect(row.productionMinutes).toBe(120);
    expect(row.remainingMinutes).toBe(60);
  });

  it('profiles: per-batch profilesPerPackage inherits within order; packages-only path uses rate', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    // 2 batches: packages=10, perPackage=20 → 200 profiles × 6000mm = 1200m
    //            packages=5,  perPackage=blank=>20 → 100 × 3000mm = 300m
    // producedLengthM = 1500m; totalLengthM = 3000m → fraction 0.5
    // productionMinutes 3000/5 = 600; remaining 300.
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 3000,
          producedPackages: [{ value: 10 }, { value: 5 }],
          profilesPerPackage: [{ value: 20 }, { value: undefined }],
          producedItemLength: [{ value: 6000 }, { value: 3000 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'profiles' },
    );
    const row = result.rows[0]!;
    expect(row.producedProfiles).toBe(300);
    expect(row.producedPackages).toBe(15);
    expect(row.productionMinutes).toBe(600);
    expect(row.remainingMinutes).toBe(300);
  });

  it('exposes producedLengthM / remainingLengthM for useTotalLength', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 300,
          producedProfiles: [{ value: 10 }],
          producedItemLength: [{ value: 6000 }],
          // 10 × 6000mm = 60m of 300m → fraction 0.2
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'profiles' },
    );
    const row = result.rows[0]!;
    expect(row.producedLengthM).toBeCloseTo(60, 5);
    expect(row.remainingLengthM).toBeCloseTo(240, 5);
    // Total counts unknown in useTotalLength → remaining counts must be undefined
    expect(row.remainingProfiles).toBeUndefined();
    expect(row.remainingPackages).toBeUndefined();
  });

  it('mutex: stale producedPackages is ignored when direct producedProfiles entered', () => {
    // Direct path: 10 profili produced. A stale producedPackages=99 (left over
    // after switching paths in the UI; the field is now disabled but the form
    // value remains) must NOT be summed into producedPackages output.
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 300,
          producedProfiles: [{ value: 10 }],
          producedPackages: [{ value: 99 }], // stale, must be ignored
          profilesPerPackage: [{ value: 5 }],
          producedItemLength: [{ value: 6000 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'profiles' },
    );
    const row = result.rows[0]!;
    // Derived from effective profiles / perPackage = ceil(10/5) = 2; NOT 99.
    expect(row.producedPackages).toBe(2);
  });

  it('mutex: stale producedPallets is ignored when direct producedSheets entered (sheets mode)', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 300,
          producedSheets: [{ value: 10 }],
          producedPallets: [{ value: 99 }], // stale, must be ignored
          sheetsPerPallet: [{ value: 5 }],
          producedItemLength: [{ value: 6000 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'sheets' },
    );
    const row = result.rows[0]!;
    expect(row.producedSheets).toBe(10);
    // Derived from effective sheets / perPallet = ceil(10/5) = 2; NOT 99.
    expect(row.producedPallets).toBe(2);
  });

  it('sizes-mode: multiple producedSheets entries with sizeIndex aggregate per size', () => {
    // One size of 1000 sheets × 6000mm = 6000m. Two partial-production entries
    // tagged to size 0 (200 + 150 sheets) sum into 350 sheets × 6000mm = 2100m
    // produced → fraction 0.35 → remaining 13h (production 20h).
    const start = new Date('2026-05-15T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          speedMPerMin: 5,
          sizes: [{ sheets: 1000, length: 6000 }],
          producedSheets: [
            { value: 200 }, // legacy (no sizeIndex) — falls back to position 0
            { value: 150, sizeIndex: 0 }, // explicit tag
          ],
        },
      ],
      { now: start, mode: 'sheets' },
    );
    const row = result.rows[0]!;
    expect(row.producedSheets).toBe(350);
    expect(row.totalSheets).toBe(1000);
    expect(row.remainingSheets).toBe(650);
    expect(row.productionMinutes).toBe(1200); // 20h
    expect(row.remainingMinutes).toBe(780); // 13h
  });

  it('sizes-mode: entries tagged to different sizes do not bleed between sizes', () => {
    // Two sizes; entries with sizeIndex pin produced counts to a single size.
    // size 0: 100 sheets × 6000mm = 600m total, produced 60 (sizeIndex 0) → 360m
    // size 1: 50  sheets × 3000mm = 150m total, produced 20 (sizeIndex 1) → 60m
    // total length = 750m; produced length = 420m; fraction = 0.56
    const start = new Date('2026-05-15T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          speedMPerMin: 5,
          sizes: [
            { sheets: 100, length: 6000 },
            { sheets: 50, length: 3000 },
          ],
          producedSheets: [
            { value: 30, sizeIndex: 0 },
            { value: 30, sizeIndex: 0 }, // same size — should sum to 60
            { value: 20, sizeIndex: 1 }, // different size
          ],
        },
      ],
      { now: start, mode: 'sheets' },
    );
    const row = result.rows[0]!;
    expect(row.producedSheets).toBe(80);
    expect(row.sizeDetails?.[0]?.producedSheetsAtSize).toBe(60);
    expect(row.sizeDetails?.[1]?.producedSheetsAtSize).toBe(20);
  });

  it('profiles: per-batch perPackage does NOT inherit across orders', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    // Order 1 sets perPackage=20 in batch[0].
    // Order 2 leaves profilesPerPackage blank — it must NOT pick up 20 from
    // order 1, so its "5 packages" can't be converted to profiles: nothing
    // counts as produced and the full 240 min (1200 m / 5) remain.
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 6000,
          producedProfiles: [{ value: 100 }],
          profilesPerPackage: [{ value: 20 }],
          producedItemLength: [{ value: 6000 }],
          speedMPerMin: 5,
        },
        {
          id: 'b',
          useTotalLength: true,
          totalLengthM: 1200,
          producedPackages: [{ value: 5 }],
          // profilesPerPackage omitted — no rate of its own, none inherited
          producedItemLength: [{ value: 6000 }],
        },
      ],
      { now: start, mode: 'profiles' },
    );
    const row2 = result.rows[1]!;
    expect(row2.producedProfiles ?? 0).toBe(0);
    expect(row2.productionMinutes).toBe(240);
    expect(row2.remainingMinutes).toBe(240);
  });
});

describe('calculateSchedule — produced (sheets)', () => {
  it('producedSheets shortens time and computes producedPallets when perPallet given', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [{ sheets: 200, length: 6000 }],
          producedSheets: [{ value: 50 }],
          sheetsPerPallet: [{ value: 25 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'sheets' },
    );

    const row = result.rows[0]!;
    expect(row.totalSheets).toBe(200);
    expect(row.producedSheets).toBe(50);
    expect(row.producedPallets).toBe(2);
    expect(row.remainingSheets).toBe(150);
    expect(row.productionMinutes).toBe(240);
    expect(row.remainingMinutes).toBe(180);
  });

  it('producedPallets + perPallet cross-converts to producedSheets', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [{ sheets: 200, length: 6000 }],
          sheetsPerPallet: [{ value: 25 }],
          producedPallets: [{ value: 2 }],
          speedMPerMin: 5,
        },
      ],
      { now: start, mode: 'sheets' },
    );

    const row = result.rows[0]!;
    expect(row.producedSheets).toBe(50);
    expect(row.producedPallets).toBe(2);
    expect(row.remainingSheets).toBe(150);
  });
});

describe('calculateSchedule — profiles mode', () => {
  it('packages from sizes[] sum / profilesPerPackage', () => {
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: '2026-04-23T10:00:00Z',
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [
            { sheets: 100, length: 6000, profilesPerPackage: 20 },
            { sheets: 50, length: 3000, profilesPerPackage: 20 },
          ],
          speedMPerMin: 5,
        },
      ],
      { now: new Date('2026-04-23T10:00:00Z'), mode: 'profiles' },
    );

    // ceil(100/20) + ceil(50/20) = 5 + 3 = 8
    expect(result.rows[0]!.packages).toBe(8);
    expect(result.totalPackages).toBeUndefined();
  });

  it('profilesPerPackage never inherits from a previous order', () => {
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: '2026-04-23T10:00:00Z',
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [{ sheets: 100, length: 6000, profilesPerPackage: 25 }],
          speedMPerMin: 5,
        },
        { id: 'b', sizes: [{ sheets: 60, length: 6000 }] },
        {
          id: 'c',
          sizes: [{ sheets: 40, length: 6000, profilesPerPackage: 10 }],
        },
        { id: 'd', sizes: [{ sheets: 30, length: 6000 }] },
      ],
      { now: new Date('2026-04-23T10:00:00Z'), mode: 'profiles' },
    );

    // Orders without their own per-pacco get no package count — a value
    // entered on one order must not spread to the following ones.
    expect(result.rows[0]!.packages).toBe(4);
    expect(result.rows[1]!.packages).toBeUndefined();
    expect(result.rows[2]!.packages).toBe(4);
    expect(result.rows[3]!.packages).toBeUndefined();
  });

  it('profilesPerPackage inherits from the previous size of the same order', () => {
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: '2026-04-23T10:00:00Z',
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          speedMPerMin: 5,
          sizes: [
            { sheets: 100, length: 6000, profilesPerPackage: 25 },
            { sheets: 60, length: 6000 }, // inherits 25 → 3 packages
            { sheets: 40, length: 6000, profilesPerPackage: 10 }, // own → 4
          ],
        },
      ],
      { now: new Date('2026-04-23T10:00:00Z'), mode: 'profiles' },
    );
    expect(result.rows[0]!.packages).toBe(4 + 3 + 4);
    expect(result.rows[0]!.sizeDetails!.map((s) => s.perPackage)).toEqual([25, 25, 10]);
  });

  it('packages undefined when useTotalLength is on (count unknown)', () => {
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: '2026-04-23T10:00:00Z',
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          useTotalLength: true,
          totalLengthM: 600,
          speedMPerMin: 5,
        },
      ],
      { now: new Date('2026-04-23T10:00:00Z'), mode: 'profiles' },
    );

    expect(result.rows[0]!.packages).toBeUndefined();
    expect(result.totalPackages).toBeUndefined();
  });
});

describe('calculateProductionMinutes', () => {
  it('divides length by speed', () => {
    expect(
      calculateProductionMinutes(
        { id: '1', sheets: 100, sheetLengthMm: 6000 },
        5,
      ),
    ).toBe(120);
  });

  it('throws on zero or negative speed', () => {
    expect(() =>
      calculateProductionMinutes(
        { id: '1', sheets: 1, sheetLengthMm: 1000 },
        0,
      ),
    ).toThrow();
  });

  it('cavity multiplies effective speed (length / (speed × cavity))', () => {
    // 100 sheets × 6000 mm = 600 m, speed 5 m/min, cavity 4 → 600 / (5×4) = 30
    expect(
      calculateProductionMinutes(
        { id: '1', sheets: 100, sheetLengthMm: 6000, cavity: 4 },
        5,
      ),
    ).toBe(30);
  });

  it('cavity undefined or 0 is treated as 1 (no multiplier)', () => {
    expect(
      calculateProductionMinutes(
        { id: '1', sheets: 100, sheetLengthMm: 6000 },
        5,
      ),
    ).toBe(120);
    expect(
      calculateProductionMinutes(
        { id: '1', sheets: 100, sheetLengthMm: 6000, cavity: 0 },
        5,
      ),
    ).toBe(120);
  });
});

describe('calculateSchedule — cavity', () => {
  it('cavity reduces remainingMinutes proportionally for the order', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [{ sheets: 100, length: 6000 }],
          speedMPerMin: 5,
          cavity: 4,
        },
      ],
      { now: start, mode: 'profiles' },
    );
    // length 600 m / (5 × 4) = 30 min
    expect(result.rows[0]!.productionMinutes).toBe(30);
    expect(result.rows[0]!.remainingMinutes).toBe(30);
  });

  it('cavity inherits across orders (lastCavity carry-over)', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [{ sheets: 100, length: 6000 }],
          speedMPerMin: 5,
          cavity: 4,
        },
        {
          id: 'b',
          // no own cavity → should inherit 4 from order 'a'
          sizes: [{ sheets: 100, length: 6000 }],
        },
      ],
      { now: start, mode: 'profiles' },
    );
    expect(result.rows[1]!.productionMinutes).toBe(30);
  });
});

describe('calculatePackages', () => {
  it('returns ceil(count / perPackage)', () => {
    expect(calculatePackages(100, 50)).toBe(2);
    expect(calculatePackages(101, 50)).toBe(3);
    expect(calculatePackages(50, 50)).toBe(1);
  });

  it('returns undefined when perPackage missing or invalid', () => {
    expect(calculatePackages(100, undefined)).toBeUndefined();
    expect(calculatePackages(100, 0)).toBeUndefined();
  });
});

describe('calculateSchedule — spec example', () => {
  const start = new Date('2026-04-23T14:00:00Z');
  const settings: GlobalSettings = {
    startMode: 'manual',
    startAt: start.toISOString(),
    gapMode: 'continuous',
  };
  const orders: Order[] = [
    { id: 'a', sheets: 100, sheetLengthMm: 6000, speedMPerMin: 5 },
    { id: 'b', sheets: 50, sheetLengthMm: 3000 },
  ];

  const result = calculateSchedule(settings, orders, { now: start });

  it('order #1 takes 120 min', () => {
    expect(result.rows[0]!.productionMinutes).toBe(120);
  });

  it('order #2 takes 30 min', () => {
    expect(result.rows[1]!.productionMinutes).toBe(30);
  });

  it('total production is 150 min', () => {
    expect(result.totalProductionMinutes).toBe(150);
  });

  it('end time is 16:30', () => {
    expect(result.endAt.toISOString()).toBe('2026-04-23T16:30:00.000Z');
  });

  it('no gaps in continuous mode', () => {
    expect(result.totalGapMinutes).toBe(0);
  });

  it('mode defaults to "sheets" with no totalPackages', () => {
    expect(result.mode).toBe('sheets');
    expect(result.totalPackages).toBeUndefined();
  });
});

describe('calculateSchedule — per-order speed', () => {
  it('uses individual speeds', () => {
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: '2026-04-23T10:00:00Z',
        gapMode: 'continuous',
      },
      [
        { id: 'a', sheets: 100, sheetLengthMm: 6000, speedMPerMin: 5 },
        { id: 'b', sheets: 100, sheetLengthMm: 6000, speedMPerMin: 10 },
      ],
      { now: new Date('2026-04-23T10:00:00Z') },
    );

    expect(result.rows[0]!.productionMinutes).toBe(120);
    expect(result.rows[1]!.productionMinutes).toBe(60);
    expect(result.totalProductionMinutes).toBe(180);
  });

  it('falls back to last filled speed when later order omits it', () => {
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: '2026-04-23T10:00:00Z',
        gapMode: 'continuous',
      },
      [
        { id: 'a', sheets: 100, sheetLengthMm: 6000, speedMPerMin: 5 },
        { id: 'b', sheets: 100, sheetLengthMm: 6000 },
        { id: 'c', sheets: 100, sheetLengthMm: 6000, speedMPerMin: 10 },
        { id: 'd', sheets: 100, sheetLengthMm: 6000 },
      ],
      { now: new Date('2026-04-23T10:00:00Z') },
    );

    expect(result.rows[0]!.speedMPerMin).toBe(5);
    expect(result.rows[1]!.speedMPerMin).toBe(5);
    expect(result.rows[2]!.speedMPerMin).toBe(10);
    expect(result.rows[3]!.speedMPerMin).toBe(10);
  });
});

describe('calculateSchedule — with gaps', () => {
  it('adds gaps between orders but not after the last', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'withGaps',
      },
      [
        { id: 'a', sheets: 100, sheetLengthMm: 6000, gapAfterMin: 30, speedMPerMin: 5 },
        { id: 'b', sheets: 50, sheetLengthMm: 3000, gapAfterMin: 99 },
      ],
      { now: start },
    );

    expect(result.totalGapMinutes).toBe(30);
    expect(result.totalProductionMinutes).toBe(150);
    expect(result.totalDurationMinutes).toBe(180);
    expect(result.endAt.toISOString()).toBe('2026-04-23T13:00:00.000Z');
  });

  it('per-order toggle: pauses only after the orders that enable it', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      { startMode: 'manual', startAt: start.toISOString(), gapMode: 'continuous' },
      [
        { id: 'a', sheets: 10, sheetLengthMm: 3000, speedMPerMin: 5, gapEnabled: true, gapAfterMin: 20 },
        { id: 'b', sheets: 10, sheetLengthMm: 3000, gapEnabled: false, gapAfterMin: 40 },
        { id: 'c', sheets: 10, sheetLengthMm: 3000 },
      ],
      { now: start },
    );
    expect(result.rows.map((r) => r.gapAfterMin)).toEqual([20, 0, 0]);
    expect(result.totalGapMinutes).toBe(20);
  });

  it('per-order toggle overrides the legacy global "with gaps" mode', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      { startMode: 'manual', startAt: start.toISOString(), gapMode: 'withGaps' },
      [
        { id: 'a', sheets: 10, sheetLengthMm: 3000, speedMPerMin: 5, gapEnabled: false, gapAfterMin: 20 },
        { id: 'b', sheets: 10, sheetLengthMm: 3000, gapAfterMin: 40 }, // legacy → on
        { id: 'c', sheets: 10, sheetLengthMm: 3000 },
      ],
      { now: start },
    );
    expect(result.rows.map((r) => r.gapAfterMin)).toEqual([0, 40, 0]);
  });
});

describe('calculateSchedule — 24/7 rollover', () => {
  it('continues across midnight', () => {
    const start = new Date('2026-04-23T23:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [{ id: 'a', sheets: 10, sheetLengthMm: 6000, speedMPerMin: 1 }],
      { now: start },
    );
    expect(result.rows[0]!.productionMinutes).toBe(60);
    expect(result.endAt.toISOString()).toBe('2026-04-24T00:00:00.000Z');
  });
});

describe('calculateSchedule — work-week (Mon 06:00 → Sat 06:00 local)', () => {
  // Helpers build local-time dates so the test is timezone-stable.
  const localDate = (
    y: number,
    m: number, // 0-based
    d: number,
    h = 0,
    min = 0,
  ) => new Date(y, m, d, h, min, 0, 0);

  it('start on Saturday afternoon shifts to Monday 06:00', () => {
    // 2026-05-09 is a Saturday
    const start = localDate(2026, 4, 9, 14); // Sat 14:00 local
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        { id: 'a', sheets: 60, sheetLengthMm: 1000, speedMPerMin: 1 }, // 60 min
      ],
      { now: start },
    );
    const expectedStart = localDate(2026, 4, 11, 6); // Mon 06:00 local
    const expectedEnd = localDate(2026, 4, 11, 7); // Mon 07:00 local
    expect(result.startAt.getTime()).toBe(expectedStart.getTime());
    expect(result.rows[0]!.start.getTime()).toBe(expectedStart.getTime());
    expect(result.rows[0]!.end.getTime()).toBe(expectedEnd.getTime());
  });

  it('production crossing Sat 06:00 jumps to Mon 06:00', () => {
    // 2026-05-08 is a Friday — start at 22:00, run 600 min (10 h)
    const start = localDate(2026, 4, 8, 22); // Fri 22:00
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        { id: 'a', sheets: 600, sheetLengthMm: 1000, speedMPerMin: 1 }, // 600 min
      ],
      { now: start },
    );
    // Available before Sat 06:00 = 8 hours = 480 min
    // Remaining 120 min start at Mon 06:00 → end at Mon 08:00
    const expectedEnd = localDate(2026, 4, 11, 8);
    expect(result.rows[0]!.end.getTime()).toBe(expectedEnd.getTime());
  });

  it('gap-after spans the weekend', () => {
    // Fri 04:00, 60 min order, 60 min gap, 60 min order
    const start = localDate(2026, 5, 5, 4); // 2026-06-05 Fri 04:00
    // Gap of 180 min is bigger than remaining work-time before Sat 06:00
    // Order #1: Fri 04:00 → Fri 05:00
    // Gap: Fri 05:00 → Fri 05:00 + 180 min would be Fri 08:00 (still weekday)
    // Order #2: Fri 08:00 → Fri 09:00
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'withGaps',
      },
      [
        {
          id: 'a',
          sheets: 60,
          sheetLengthMm: 1000,
          speedMPerMin: 1,
          gapAfterMin: 180,
        },
        { id: 'b', sheets: 60, sheetLengthMm: 1000 },
      ],
      { now: start },
    );
    expect(result.rows[1]!.start.getTime()).toBe(
      localDate(2026, 5, 5, 8).getTime(),
    );
  });
});

describe('calculateSchedule — weekend shift (per-day opt-in hours)', () => {
  const localDate = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(y, m, d, h, min, 0, 0);
  // 2026-05-09 Sat, 05-10 Sun, 05-11 Mon.
  const day = (o: Partial<WeekendDay> = {}): WeekendDay => ({
    enabled: true,
    full24: false,
    start: 6,
    end: 14,
    ...o,
  });
  const wk = (weekend: WeekendWork, startAt: Date): GlobalSettings => ({
    startMode: 'manual',
    startAt: startAt.toISOString(),
    gapMode: 'continuous',
    weekend,
  });
  const satOnly = (sat: Partial<WeekendDay> = {}): WeekendWork => ({
    enabled: true,
    sat: day(sat),
    sun: day({ enabled: false }),
  });
  const order: Order = { id: 'a', sheets: 60, sheetLengthMm: 1000, speedMPerMin: 1 }; // 60 min

  it('works inside the Saturday window instead of shifting to Monday', () => {
    const start = localDate(2026, 4, 9, 8); // Sat 08:00
    const r = calculateSchedule(wk(satOnly(), start), [order], { now: start });
    expect(r.rows[0]!.start.getTime()).toBe(localDate(2026, 4, 9, 8).getTime());
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 9, 9).getTime());
  });

  it('jumps past the Saturday window end to Monday (Sunday off)', () => {
    const start = localDate(2026, 4, 9, 13); // Sat 13:00, window ends 14:00
    const r = calculateSchedule(wk(satOnly(), start), [{ ...order, sheets: 120 }], {
      now: start,
    });
    // 60 min fills Sat 13→14, remaining 60 → Mon 06→07 (Sunday off).
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 11, 7).getTime());
  });

  it('still skips Sunday when only Saturday is enabled', () => {
    const start = localDate(2026, 4, 10, 10); // Sun 10:00
    const r = calculateSchedule(wk(satOnly(), start), [order], { now: start });
    expect(r.rows[0]!.start.getTime()).toBe(localDate(2026, 4, 11, 6).getTime());
  });

  it('times a finished order at the last working moment, not the next window', () => {
    const start = localDate(2026, 4, 10, 10); // Sun 10:00 (line closed)
    const doneOrder: Order = {
      id: 'done',
      sheets: 10,
      sheetLengthMm: 1000,
      speedMPerMin: 1,
      producedSheets: [{ value: 10 }], // fully produced
    };
    const activeOrder: Order = {
      id: 'active',
      sheets: 120,
      sheetLengthMm: 1000,
      speedMPerMin: 1,
    };
    const r = calculateSchedule(wk(satOnly(), start), [doneOrder, activeOrder], {
      now: start,
    });
    const done = r.rows.find((x) => x.order.id === 'done')!;
    const active = r.rows.find((x) => x.order.id === 'active')!;
    // Finished order is timed at Saturday's close (14:00), not the coming Monday.
    expect(done.remainingMinutes).toBe(0);
    expect(done.start.getTime()).toBe(localDate(2026, 4, 9, 14).getTime());
    expect(done.end.getTime()).toBe(localDate(2026, 4, 9, 14).getTime());
    // Remaining work still starts Monday 06:00.
    expect(active.start.getTime()).toBe(localDate(2026, 4, 11, 6).getTime());
  });

  it('honours a Sunday-only window with its own hours', () => {
    const start = localDate(2026, 4, 10, 8); // Sun 08:00
    const weekend: WeekendWork = {
      enabled: true,
      sat: day({ enabled: false }),
      sun: day({ start: 8, end: 12 }),
    };
    const r = calculateSchedule(wk(weekend, start), [order], { now: start });
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 10, 9).getTime());
  });

  it('uses different windows for Saturday and Sunday', () => {
    const start = localDate(2026, 4, 9, 13); // Sat 13:00
    const weekend: WeekendWork = {
      enabled: true,
      sat: day({ start: 6, end: 14 }),
      sun: day({ start: 8, end: 12 }),
    };
    const r = calculateSchedule(wk(weekend, start), [{ ...order, sheets: 180 }], {
      now: start,
    });
    // Sat 13→14 = 60 min, remaining 120 → Sun window 08→10.
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 10, 10).getTime());
  });

  it('supports a half-hour slot and 24h continuity across midnight', () => {
    const start = localDate(2026, 4, 9, 23, 30); // Sat 23:30
    const weekend: WeekendWork = {
      enabled: true,
      sat: day({ full24: true }),
      sun: day({ full24: true }),
    };
    const r = calculateSchedule(wk(weekend, start), [order], { now: start });
    // full-day Sat + Sun run continuously → 23:30 + 60 min = Sun 00:30.
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 10, 0, 30).getTime());
  });

  it('disabled weekend behaves exactly like before (shift to Monday)', () => {
    const start = localDate(2026, 4, 9, 8); // Sat 08:00
    const weekend: WeekendWork = {
      enabled: false,
      sat: day(),
      sun: day(),
    };
    const r = calculateSchedule(wk(weekend, start), [order], { now: start });
    expect(r.rows[0]!.start.getTime()).toBe(localDate(2026, 4, 11, 6).getTime());
  });
});

describe('calculateSchedule — company 7-day schedule', () => {
  const localDate = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(y, m, d, h, min, 0, 0);
  const day = (o: Partial<WeekendDay> = {}): WeekendDay => ({
    enabled: true,
    full24: false,
    start: 6,
    end: 14,
    ...o,
  });
  const off = day({ enabled: false });
  const order: Order = { id: 'a', sheets: 60, sheetLengthMm: 1000, speedMPerMin: 1 }; // 60 min
  const settings = (start: Date): GlobalSettings => ({
    startMode: 'manual',
    startAt: start.toISOString(),
    gapMode: 'continuous',
  });
  // Only Monday worked, 08:00–12:00; every other day off. 2026-05-11 is a Monday.
  const monOnly: WeekSchedule = {
    mon: day({ start: 8, end: 12 }),
    tue: off,
    wed: off,
    thu: off,
    fri: off,
    sat: off,
    sun: off,
  };

  it('overrides the Mon–Fri default and honours the day window', () => {
    const start = localDate(2026, 4, 11, 10); // Mon 10:00
    const r = calculateSchedule(settings(start), [order], {
      now: start,
      schedule: monOnly,
    });
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 11, 11).getTime());
  });

  it('jumps to the next working day when the window is exhausted', () => {
    const start = localDate(2026, 4, 11, 11, 30); // Mon 11:30, window ends 12:00
    const r = calculateSchedule(settings(start), [order], {
      now: start,
      schedule: monOnly,
    });
    // 30 min Mon 11:30→12:00, remaining 30 → next Monday 08:00 → 08:30.
    expect(r.rows[0]!.end.getTime()).toBe(
      localDate(2026, 4, 18, 8, 30).getTime(),
    );
  });

  it('an enabled local weekend shift overrides the company schedule Sat/Sun', () => {
    const start = localDate(2026, 4, 10, 10); // Sun 10:00 (2026-05-10)
    const weekend: WeekendWork = {
      enabled: true,
      sat: day({ enabled: false }),
      sun: { enabled: true, full24: true, start: 0, end: 24 },
    };
    const r = calculateSchedule({ ...settings(start), weekend }, [order], {
      now: start,
      schedule: monOnly, // Sunday off in the company schedule
    });
    // The local Sunday override wins → the 60-min order runs Sun 10:00→11:00,
    // instead of being pushed to the next working Monday.
    expect(r.rows[0]!.start.getTime()).toBe(localDate(2026, 4, 10, 10).getTime());
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 10, 11).getTime());
  });

  it('a weekend shift does not change the company weekday windows', () => {
    const start = localDate(2026, 4, 11, 10); // Mon 10:00
    const weekend: WeekendWork = {
      enabled: true,
      sat: day({ enabled: false }),
      sun: { enabled: true, full24: true, start: 0, end: 24 },
    };
    const r = calculateSchedule({ ...settings(start), weekend }, [order], {
      now: start,
      schedule: monOnly, // Monday 08:00–12:00
    });
    // The Monday window stays the company's (08:00–12:00); the 60-min order runs
    // 10:00→11:00, unaffected by the enabled weekend shift.
    expect(r.rows[0]!.start.getTime()).toBe(localDate(2026, 4, 11, 10).getTime());
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 11, 11).getTime());
  });
});

describe('calculateSchedule — warm-up / shutdown buffers & splitting', () => {
  const localDate = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(y, m, d, h, min, 0, 0);
  const order = (min: number): Order => ({
    id: 'a',
    sheets: min,
    sheetLengthMm: 1000,
    speedMPerMin: 1,
  }); // `min` sheets × 1000mm ÷ 1 m/min = `min` minutes
  const settings = (start: Date, extra?: Partial<GlobalSettings>): GlobalSettings => ({
    startMode: 'manual',
    startAt: start.toISOString(),
    gapMode: 'continuous',
    ...extra,
  });

  it('warm-up delays production to N minutes after the block start', () => {
    const start = localDate(2026, 4, 11, 6); // Mon 06:00
    const r = calculateSchedule(settings(start, { warmupMinutes: 240 }), [order(60)], {
      now: start,
    });
    expect(r.rows[0]!.start.getTime()).toBe(localDate(2026, 4, 11, 10).getTime());
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 11, 11).getTime());
  });

  it('shutdown reserves the block end and splits across the weekend', () => {
    const start = localDate(2026, 4, 8, 22); // Fri 22:00 (2026-05-08)
    const r = calculateSchedule(settings(start, { shutdownMinutes: 60 }), [order(480)], {
      now: start,
    });
    // Fri 22:00 → Sat 05:00 (last hour reserved) = 420 min; remaining 60 →
    // next block Mon 06:00 → Mon 07:00.
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 11, 7).getTime());
    expect(r.rows[0]!.segments).toHaveLength(2);
    expect(r.rows[0]!.segments![0]!.end.getTime()).toBe(localDate(2026, 4, 9, 5).getTime());
    expect(r.rows[0]!.segments![1]!.start.getTime()).toBe(localDate(2026, 4, 11, 6).getTime());
  });

  it('tells when the line stops and starts again (not the pauses)', () => {
    const start = localDate(2026, 4, 8, 22); // Fri 22:00
    const r = calculateSchedule(
      settings(start, { shutdownMinutes: 60 }),
      [{ ...order(400), gapEnabled: true, gapAfterMin: 15 }, { ...order(80), id: 'b' }],
      { now: start },
    );
    // 400 min to Sat 04:40, the pause to 04:55, then 5 min to the shutdown at
    // 05:00 — the weekend — and the rest from Mon 06:00.
    expect(r.stops).toEqual([
      { start: localDate(2026, 4, 9, 5), end: localDate(2026, 4, 11, 6) },
    ]);
    const once = calculateSchedule(
      settings(localDate(2026, 4, 11, 6)),
      [{ ...order(60), gapEnabled: true, gapAfterMin: 30 }, { ...order(60), id: 'b' }],
      { now: localDate(2026, 4, 11, 6) },
    );
    expect(once.stops).toEqual([]);
  });

  it('splits a weekend-crossing order into segments even with no buffers', () => {
    const start = localDate(2026, 4, 8, 22); // Fri 22:00
    const r = calculateSchedule(settings(start), [order(600)], { now: start });
    expect(r.rows[0]!.segments).toHaveLength(2);
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 11, 8).getTime());
  });

  it('re-applies warm-up after each weekly restart', () => {
    const start = localDate(2026, 4, 11, 6); // Mon 06:00
    // Week-1 productive = (Mon 06:00→Sat 06:00 = 7200) − 240 warm-up = 6960 min.
    const r = calculateSchedule(settings(start, { warmupMinutes: 240 }), [order(7000)], {
      now: start,
    });
    expect(r.rows[0]!.segments).toHaveLength(2);
    // Part 2 starts after the next Monday's warm-up (2026-05-18 10:00).
    expect(r.rows[0]!.segments![1]!.start.getTime()).toBe(
      localDate(2026, 4, 18, 10).getTime(),
    );
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 18, 10, 40).getTime());
  });

  it('a fully continuous schedule ignores buffers and never splits', () => {
    const full: WeekendDay = { enabled: true, full24: true, start: 0, end: 24 };
    const schedule: WeekSchedule = {
      mon: full,
      tue: full,
      wed: full,
      thu: full,
      fri: full,
      sat: full,
      sun: full,
    };
    const start = localDate(2026, 4, 11, 6);
    const r = calculateSchedule(
      settings(start, { warmupMinutes: 240, shutdownMinutes: 60 }),
      [order(120)],
      { now: start, schedule },
    );
    expect(r.rows[0]!.start.getTime()).toBe(localDate(2026, 4, 11, 6).getTime());
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 11, 8).getTime());
    expect(r.rows[0]!.segments).toBeUndefined();
  });

  it('a bridged weekend (Sat+Sun 24h) is continuous → Monday opens at 00:00, no buffers/split', () => {
    const full: WeekendDay = { enabled: true, full24: true, start: 0, end: 24 };
    const weekend: WeekendWork = { enabled: true, sat: full, sun: full };
    const start = localDate(2026, 4, 10, 22); // Sun 22:00
    const r = calculateSchedule(
      settings(start, { warmupMinutes: 240, shutdownMinutes: 60, weekend }),
      [order(300)],
      { now: start },
    );
    // Continuous: no warm-up delay, runs straight through Sun 24:00 into Monday
    // (which now opens at 00:00), so 300 min → Mon 03:00 with no split.
    expect(r.rows[0]!.start.getTime()).toBe(localDate(2026, 4, 10, 22).getTime());
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 11, 3).getTime());
    expect(r.rows[0]!.segments).toBeUndefined();
  });
});

describe('calculateSchedule — "now" mode', () => {
  it('uses the provided "now" when startMode is "now"', () => {
    const now = new Date('2026-04-23T08:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'now',
        gapMode: 'continuous',
      },
      [{ id: 'a', sheets: 100, sheetLengthMm: 6000, speedMPerMin: 5 }],
      { now },
    );
    expect(result.startAt.toISOString()).toBe(now.toISOString());
  });
});

describe('calculateSchedule — profiles mode', () => {
  it('returns packages per row and total packages', () => {
    const start = new Date('2026-04-23T08:00:00Z');
    const result = calculateSchedule(
      {
        startMode: 'manual',
        startAt: start.toISOString(),
        gapMode: 'continuous',
      },
      [
        {
          id: 'a',
          sizes: [{ sheets: 100, length: 6000, profilesPerPackage: 25 }],
          speedMPerMin: 5,
        },
        {
          id: 'b',
          sizes: [{ sheets: 51, length: 3000, profilesPerPackage: 10 }],
        },
      ],
      { now: start, mode: 'profiles' },
    );

    expect(result.mode).toBe('profiles');
    expect(result.rows[0]!.packages).toBe(4);
    expect(result.rows[1]!.packages).toBe(6);
    expect(result.totalPackages).toBeUndefined();
  });

  it('packages undefined when profilesPerPackage missing (now optional)', () => {
    const result = calculateSchedule(
      {
        startMode: 'now',
        gapMode: 'continuous',
      },
      [{ id: 'a', sheets: 10, sheetLengthMm: 1000, speedMPerMin: 5 }],
      { mode: 'profiles' },
    );
    expect(result.rows[0]!.packages).toBeUndefined();
  });
});

describe('calculateSchedule — error cases', () => {
  it('throws when no orders', () => {
    expect(() =>
      calculateSchedule(
        {
          startMode: 'now',
          gapMode: 'continuous',
        },
        [],
      ),
    ).toThrow();
  });

  it('throws when first order has no speed', () => {
    expect(() =>
      calculateSchedule(
        {
          startMode: 'now',
          gapMode: 'continuous',
        },
        [{ id: 'a', sheets: 10, sheetLengthMm: 1000 }],
      ),
    ).toThrow();
  });
});

describe('splitDuration', () => {
  it('splits minutes into d/h/m', () => {
    expect(splitDuration(150)).toEqual({ days: 0, hours: 2, minutes: 30 });
    expect(splitDuration(60 * 24 * 2 + 60 * 14 + 30)).toEqual({
      days: 2,
      hours: 14,
      minutes: 30,
    });
    expect(splitDuration(0)).toEqual({ days: 0, hours: 0, minutes: 0 });
  });
});

describe('productionMinutesBetween & progressAsOf (advance to now)', () => {
  const localDate = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(y, m, d, h, min, 0, 0);
  // `min` sheets × 1000mm ÷ 1 m/min = `min` minutes of production.
  const order = (min: number, id = 'a'): Order => ({
    id,
    sheets: min,
    sheetLengthMm: 1000,
    speedMPerMin: 1,
  });
  const settings = (start: Date): GlobalSettings => ({
    startMode: 'manual',
    startAt: start.toISOString(),
    gapMode: 'continuous',
  });
  const snap = (extra: Partial<ScheduleSnapshot> = {}): ScheduleSnapshot => ({
    warmupMinutes: 0,
    shutdownMinutes: 0,
    schedule: null,
    ...extra,
  });
  const noBuf = { warmup: 0, shutdown: 0 };

  it('productionMinutesBetween: mid-block equals wall clock', () => {
    expect(
      productionMinutesBetween(
        localDate(2026, 4, 11, 10),
        localDate(2026, 4, 11, 14),
        undefined,
        noBuf,
      ),
    ).toBe(240);
  });

  it('productionMinutesBetween: skips the weekend gap', () => {
    // Fri 22:00 → Mon 08:00: Fri22–Sat06 (480) + Mon06–Mon08 (120) = 600.
    expect(
      productionMinutesBetween(
        localDate(2026, 4, 8, 22),
        localDate(2026, 4, 11, 8),
        undefined,
        noBuf,
      ),
    ).toBe(600);
  });

  it('progressAsOf: half-done single order', () => {
    const start = localDate(2026, 4, 11, 6); // Mon 06:00
    const result = calculateSchedule(settings(start), [order(600)], {
      now: start,
    });
    const prog = progressAsOf(result, localDate(2026, 4, 11, 11), snap()); // +300
    expect(prog.orders[0]!.producedCountPerSize).toEqual([300]);
    expect(prog.orders[0]!.done).toBe(false);
  });

  it('progressAsOf: order finished before now is fully produced', () => {
    const start = localDate(2026, 4, 11, 6);
    const result = calculateSchedule(settings(start), [order(120)], {
      now: start,
    }); // ends 08:00
    const prog = progressAsOf(result, localDate(2026, 4, 11, 10), snap());
    expect(prog.orders[0]!.done).toBe(true);
    expect(prog.orders[0]!.producedCountPerSize).toEqual([120]);
  });

  it('progressAsOf: order not started yet keeps entered produced (0)', () => {
    const start = localDate(2026, 4, 11, 6);
    const result = calculateSchedule(
      settings(start),
      [order(120, 'a'), order(120, 'b')],
      { now: start },
    );
    // now = 07:00 → order #2 starts at 08:00, not started.
    const prog = progressAsOf(result, localDate(2026, 4, 11, 7), snap());
    expect(prog.orders[1]!.producedCountPerSize).toEqual([0]);
    expect(prog.orders[1]!.done).toBe(false);
  });

  it('progressAsOf: elapsed production skips the weekend', () => {
    const start = localDate(2026, 4, 8, 22); // Fri 22:00
    const result = calculateSchedule(settings(start), [order(600)], {
      now: start,
    });
    // now = Mon 07:00 → Fri22–Sat06 (480) + Mon06–07 (60) = 540 produced.
    const prog = progressAsOf(result, localDate(2026, 4, 11, 7), snap());
    expect(prog.orders[0]!.producedCountPerSize).toEqual([540]);
  });

  it('progressAsOf: total-meters order tracks produced meters', () => {
    const start = localDate(2026, 4, 11, 6); // Mon 06:00
    const totalOrder: Order = {
      id: 'a',
      useTotalLength: true,
      totalLengthM: 600,
      speedMPerMin: 1,
    }; // 600 m ÷ 1 = 600 min
    const result = calculateSchedule(settings(start), [totalOrder], {
      now: start,
    });
    const prog = progressAsOf(result, localDate(2026, 4, 11, 11), snap()); // +300
    expect(prog.orders[0]!.producedLengthM).toBeCloseTo(300, 5);
    expect(prog.orders[0]!.done).toBe(false);
  });
});

describe('calculateSchedule — "Senza limiti orari" (noLimits)', () => {
  const localDate = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(y, m, d, h, min, 0, 0);
  const friEvening = localDate(2026, 4, 15, 20); // Fri 20:00 (2026-05-11 = Mon)
  const order: Order = { id: 'a', sheets: 1440, sheetLengthMm: 1000, speedMPerMin: 1 }; // 24 h
  const off: WeekendDay = { enabled: false, full24: false, start: 6, end: 14 };
  const monOnly: WeekSchedule = {
    mon: { enabled: true, full24: false, start: 8, end: 12 },
    tue: off,
    wed: off,
    thu: off,
    fri: off,
    sat: off,
    sun: off,
  };

  it('runs 24/7 from now: no weekend stop, buffers, splits or company hours', () => {
    const settings: GlobalSettings = {
      startMode: 'now',
      gapMode: 'continuous',
      noLimits: true,
      warmupMinutes: 240,
      shutdownMinutes: 60,
    };
    const r = calculateSchedule(settings, [order], {
      now: friEvening,
      schedule: monOnly,
      warmupMinutes: 240,
      shutdownMinutes: 60,
    });
    expect(r.startAt.getTime()).toBe(friEvening.getTime());
    // Straight through the weekend: Fri 20:00 + 24 h = Sat 20:00, in one piece.
    expect(r.rows[0]!.end.getTime()).toBe(localDate(2026, 4, 16, 20).getTime());
    expect(r.rows[0]!.segments?.length ?? 1).toBe(1);
  });

  it('ignores a manual start and counts from now', () => {
    const settings: GlobalSettings = {
      startMode: 'manual',
      startAt: localDate(2026, 4, 20, 9).toISOString(),
      gapMode: 'continuous',
      noLimits: true,
    };
    const r = calculateSchedule(settings, [order], { now: friEvening });
    expect(r.startAt.getTime()).toBe(friEvening.getTime());
  });

  it('progressAsOf advances wall-clock time when the snapshot is noLimits', () => {
    const total: Order = { id: 't', useTotalLength: true, totalLengthM: 4000, speedMPerMin: 1 };
    const settings: GlobalSettings = { startMode: 'now', gapMode: 'continuous', noLimits: true };
    const result = calculateSchedule(settings, [total], { now: friEvening });
    const sunEvening = localDate(2026, 4, 17, 20); // +48 h
    const base: ScheduleSnapshot = { warmupMinutes: 0, shutdownMinutes: 0, schedule: null };
    // 24/7: all 48 h count.
    expect(
      progressAsOf(result, sunEvening, { ...base, noLimits: true }).orders[0]!
        .producedLengthM,
    ).toBeCloseTo(2880, 5);
    // Default line (Mon 06:00 → Sat 06:00): only Fri 20:00 → Sat 06:00 counts.
    expect(
      progressAsOf(result, sunEvening, base).orders[0]!.producedLengthM,
    ).toBeCloseTo(600, 5);
  });
});

describe('advanceAlongWindows — unit ready-times on the real windows', () => {
  const localDate = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(y, m, d, h, min, 0, 0);
  const friEvening = localDate(2026, 4, 15, 20); // Fri 20:00 (2026-05-11 = Mon)
  const order: Order = { id: 'a', sheets: 1440, sheetLengthMm: 1000, speedMPerMin: 1 }; // 24 h

  it('no windows → plain wall-clock (one uninterrupted run)', () => {
    expect(advanceAlongWindows(friEvening, 90).getTime()).toBe(
      localDate(2026, 4, 15, 21, 30).getTime(),
    );
  });

  it('skips the weekend stop exactly like the schedule did', () => {
    // Default line (Mon 06:00 → Sat 06:00), no buffers: Fri 20:00 → Sat 06:00
    // (600 min), then Mon 06:00 → Mon 20:00 (840 min) → 2 windows.
    const settings: GlobalSettings = {
      startMode: 'manual',
      startAt: friEvening.toISOString(),
      gapMode: 'continuous',
      warmupMinutes: 0,
      shutdownMinutes: 0,
    };
    const row = calculateSchedule(settings, [order], { now: friEvening }).rows[0]!;
    expect(row.segments?.length).toBe(2);
    // 700 production minutes = 600 before the stop + 100 after Mon 06:00.
    expect(advanceAlongWindows(row.start, 700, row.segments).getTime()).toBe(
      localDate(2026, 4, 18, 7, 40).getTime(),
    );
    // Overshoot clamps to the end of the last window (= the order's Fine).
    expect(advanceAlongWindows(row.start, 99_999, row.segments).getTime()).toBe(
      row.end.getTime(),
    );
  });

  it('runs straight through the weekend with "Senza limiti orari"', () => {
    const settings: GlobalSettings = { startMode: 'now', gapMode: 'continuous', noLimits: true };
    const row = calculateSchedule(settings, [order], { now: friEvening }).rows[0]!;
    expect(row.segments).toBeUndefined(); // one window
    expect(advanceAlongWindows(row.start, 700, row.segments).getTime()).toBe(
      localDate(2026, 4, 16, 7, 40).getTime(),
    );
  });
});

describe('calculateSchedule — lastre per bancale is per order', () => {
  it('a new order never picks up the previous order\'s sheetsPerPallet', () => {
    const start = new Date('2026-04-23T10:00:00Z');
    const result = calculateSchedule(
      { startMode: 'manual', startAt: start.toISOString(), gapMode: 'continuous' },
      [
        {
          id: 'a',
          speedMPerMin: 1,
          sizes: [{ sheets: 100, length: 1000 }],
          sheetsPerPallet: [{ value: 50 }],
        },
        { id: 'b', sizes: [{ sheets: 100, length: 1000 }] },
      ],
      { now: start, mode: 'sheets' },
    );
    expect(result.rows[0]!.totalUnits).toBe(2); // 100 / 50
    expect(result.rows[1]!.totalUnits).toBeUndefined(); // no own rate → none
  });
});

describe('calculateSchedule — a pause "until" a moment', () => {
  const at = (d: number, h: number, min = 0) => new Date(2026, 5, d, h, min, 0, 0); // June 2026
  // Wed 10:00, 60 min each
  const start = at(3, 10);
  const settings = {
    startMode: 'manual' as const,
    startAt: start.toISOString(),
    gapMode: 'continuous' as const,
  };
  const order = (id: string, extra: Partial<Order> = {}): Order => ({
    id,
    sheets: 60,
    sheetLengthMm: 1000,
    speedMPerMin: 1,
    ...extra,
  });

  it('holds the next order until that moment, whatever its length', () => {
    const until = at(5, 14); // Fri 14:00 — two days later
    const r = calculateSchedule(
      settings,
      [order('a', { gapEnabled: true, gapUntil: until.toISOString() }), order('b')],
      { now: start },
    );
    expect(r.rows[0]!.gapStart!.getTime()).toBe(at(3, 11).getTime());
    expect(r.rows[0]!.gapEnd!.getTime()).toBe(until.getTime());
    expect(r.rows[0]!.gapAfterMin).toBe((until.getTime() - at(3, 11).getTime()) / 60_000);
    expect(r.rows[0]!.gapPassed).toBeUndefined();
    expect(r.rows[1]!.start.getTime()).toBe(until.getTime());
    expect(r.totalGapMinutes).toBe(r.rows[0]!.gapAfterMin);
  });

  it('a moment off work (Saturday) → the next order starts when work does', () => {
    const r = calculateSchedule(
      settings,
      [order('a', { gapEnabled: true, gapUntil: at(6, 14).toISOString() }), order('b')],
      { now: start },
    );
    expect(r.rows[0]!.gapEnd!.getTime()).toBe(at(6, 14).getTime());
    expect(r.rows[1]!.start.getTime()).toBe(at(8, 6).getTime()); // Mon 06:00
  });

  it('a moment the queue reaches only later → no pause, marked passed', () => {
    const r = calculateSchedule(
      settings,
      [order('a', { gapEnabled: true, gapUntil: at(3, 10, 30).toISOString() }), order('b')],
      { now: start },
    );
    expect(r.rows[0]!.gapAfterMin).toBe(0);
    expect(r.rows[0]!.gapPassed).toBe(true);
    expect(r.rows[0]!.gapStart).toBeUndefined();
    expect(r.rows[1]!.start.getTime()).toBe(at(3, 11).getTime());
    expect(r.totalGapMinutes).toBe(0);
  });

  it('none picked yet, a pause off, or the last order → no pause', () => {
    const r = calculateSchedule(
      settings,
      [
        order('a', { gapEnabled: true, gapUntil: '' }),
        order('b', { gapEnabled: false, gapUntil: at(5, 14).toISOString() }),
        order('c', { gapEnabled: true, gapUntil: at(5, 14).toISOString() }),
      ],
      { now: start },
    );
    expect(r.rows.map((x) => x.gapAfterMin)).toEqual([0, 0, 0]);
    expect(r.rows.map((x) => !!x.gapPassed)).toEqual([false, false, false]);
    expect(r.rows[1]!.start.getTime()).toBe(at(3, 11).getTime());
    expect(r.rows[2]!.start.getTime()).toBe(at(3, 12).getTime());
  });

  it('with a custom queue: after the block\'s last step', () => {
    const until = at(4, 9);
    const r = calculateSchedule(
      {
        ...settings,
        queue: [
          { orderId: 'b', sizeUid: 'b2' },
          { orderId: 'a' },
          { orderId: 'b', sizeUid: 'b1' },
          { orderId: 'c' },
        ],
      },
      [
        order('a'),
        {
          id: 'b',
          speedMPerMin: 1,
          sizes: [
            { uid: 'b1', sheets: 60, length: 1000 },
            { uid: 'b2', sheets: 60, length: 1000 },
          ],
          gapEnabled: true,
          gapUntil: until.toISOString(),
        },
        order('c'),
      ],
      { now: start },
    );
    // a, b's two sizes: 10:00 → 13:00; then the pause until Thu 09:00
    expect(r.rows[1]!.gapStart!.getTime()).toBe(at(3, 13).getTime());
    expect(r.rows[1]!.gapEnd!.getTime()).toBe(until.getTime());
    expect(r.rows[2]!.start.getTime()).toBe(until.getTime());
  });
});

describe('calculateSchedule — a stop between an order\'s sizes', () => {
  const at = (d: number, h: number, min = 0) => new Date(2026, 5, d, h, min, 0, 0); // June 2026
  const start = at(3, 10); // Wed 10:00
  const settings = {
    startMode: 'manual' as const,
    startAt: start.toISOString(),
    gapMode: 'continuous' as const,
  };
  // 60 min each size
  const sized = (id: string, sizes: Order['sizes']): Order => ({ id, speedMPerMin: 1, sizes });
  const s = (uid: string, extra: Partial<NonNullable<Order['sizes']>[number]> = {}) => ({
    uid,
    sheets: 60,
    length: 1000,
    ...extra,
  });

  it('minutes: the next size starts after the stop; the order spans both', () => {
    const r = calculateSchedule(
      settings,
      [sized('a', [s('a1', { gapEnabled: true, gapAfterMin: 30 }), s('a2')]), sized('b', [s('b1')])],
      { now: start },
    );
    const [a1, a2] = r.rows[0]!.sizeDetails!;
    expect(a1!.end.getTime()).toBe(at(3, 11).getTime());
    expect(a1!.gapAfterMin).toBe(30);
    expect(a1!.gapEnd!.getTime()).toBe(at(3, 11, 30).getTime());
    expect(a2!.start.getTime()).toBe(at(3, 11, 30).getTime());
    expect(r.rows[0]!.end.getTime()).toBe(at(3, 12, 30).getTime());
    expect(r.rows[0]!.gapAfterMin).toBe(0); // the order's own pause: none
    expect(r.rows[1]!.start.getTime()).toBe(at(3, 12, 30).getTime());
    expect(r.totalGapMinutes).toBe(30);
    // two windows: before and after the stop
    expect(r.rows[0]!.segments?.length).toBe(2);
  });

  it('until a moment (days later); none on the last size', () => {
    const until = at(5, 14);
    const r = calculateSchedule(
      settings,
      [
        sized('a', [
          s('a1', { gapEnabled: true, gapUntil: until.toISOString() }),
          s('a2', { gapEnabled: true, gapAfterMin: 999 }),
        ]),
        sized('b', [s('b1')]),
      ],
      { now: start },
    );
    const [a1, a2] = r.rows[0]!.sizeDetails!;
    expect(a1!.gapEnd!.getTime()).toBe(until.getTime());
    expect(a2!.start.getTime()).toBe(until.getTime());
    expect(a2!.gapAfterMin).toBeUndefined();
    expect(r.rows[1]!.start.getTime()).toBe(at(5, 15).getTime());
  });

  it('a moment already passed → no stop, marked', () => {
    const r = calculateSchedule(
      settings,
      [sized('a', [s('a1', { gapEnabled: true, gapUntil: at(3, 10, 30).toISOString() }), s('a2')])],
      { now: start },
    );
    const [a1, a2] = r.rows[0]!.sizeDetails!;
    expect(a1!.gapPassed).toBe(true);
    expect(a1!.gapAfterMin).toBe(0);
    expect(a2!.start.getTime()).toBe(at(3, 11).getTime());
  });

  it('no stop after a size already made, nor when nothing of the order follows', () => {
    const r = calculateSchedule(
      settings,
      [
        {
          ...sized('a', [
            s('a1', { gapEnabled: true, gapAfterMin: 30 }),
            s('a2', { gapEnabled: true, gapAfterMin: 30 }),
            s('a3'),
          ]),
          producedSheets: [{ value: 60, sizeIndex: 0 }, { value: 0, sizeIndex: 1 }, { value: 60, sizeIndex: 2 }],
        },
      ],
      { now: start },
    );
    const [a1, a2] = r.rows[0]!.sizeDetails!;
    expect(a1!.gapAfterMin).toBeUndefined();
    expect(a2!.gapAfterMin).toBeUndefined();
    expect(r.totalGapMinutes).toBe(0);
    expect(r.rows[0]!.end.getTime()).toBe(at(3, 11).getTime());
  });

  it('with a custom queue: after the size\'s step, wherever it is', () => {
    const r = calculateSchedule(
      {
        ...settings,
        queue: [
          { orderId: 'a', sizeUid: 'a2' },
          { orderId: 'a', sizeUid: 'a1' },
        ],
      },
      [sized('a', [s('a1', { gapEnabled: true, gapAfterMin: 30 }), s('a2')]), sized('b', [s('b1')])],
      { now: start },
    );
    const [a1, a2] = r.rows[0]!.sizeDetails!;
    expect(a2!.start.getTime()).toBe(at(3, 10).getTime());
    expect(a1!.start.getTime()).toBe(at(3, 11).getTime());
    expect(a1!.gapEnd!.getTime()).toBe(at(3, 12, 30).getTime());
    expect(r.rows[1]!.start.getTime()).toBe(at(3, 12, 30).getTime());
  });
});

describe('calculateSchedule — pallets not all alike (utils/palletPlan)', () => {
  const start = new Date('2026-04-23T10:00:00Z');
  const run = (orders: Order[]) =>
    calculateSchedule(
      { startMode: 'manual', startAt: start.toISOString(), gapMode: 'continuous', noLimits: true },
      orders,
      { now: start, mode: 'sheets' },
    );

  it('one size: the rest spread on full pallets, not a small last one', () => {
    const row = run([
      { id: 'a', speedMPerMin: 1, sizes: [{ sheets: 130, length: 1000 }], sheetsPerPallet: [{ value: 50 }] },
    ]).rows[0]!;
    expect(row.totalUnits).toBe(2);
    expect(row.unitSheets).toEqual([65, 65]);
    expect(row.timePerUnitMin).toBe(65); // 65 sheets × 1 m at 1 m/min
  });

  it('sizes: two a row in pairs, inherited by the next size; produced pallets as planned', () => {
    const row = run([
      {
        id: 'a',
        speedMPerMin: 1,
        sizes: [
          { sheets: 306, length: 1000, sheetsPerRow: 2 },
          { sheets: 102, length: 1000 },
        ],
        sheetsPerPallet: [{ value: 50, sizeIndex: 0 }],
        producedPallets: [{ value: 2, sizeIndex: 0 }],
      },
    ]).rows[0]!;
    const [s0, s1] = row.sizeDetails!;
    expect(s0!.unitSheets).toEqual([52, 52, 52, 50, 50, 50]);
    expect(s0!.producedSheetsAtSize).toBe(104); // 52 + 52
    expect(s0!.producedPalletsAtSize).toBe(2);
    expect(s0!.remainingPalletsAtSize).toBe(4);
    expect(s1!.unitSheets).toEqual([52, 50]); // rate 50 and 2 a row, inherited
  });

  it('the order\'s own composition over Lastre per Bancale', () => {
    const row = run([
      {
        id: 'a',
        speedMPerMin: 1,
        sizes: [
          {
            sheets: 306,
            length: 1000,
            palletRows: [
              { pallets: 3, sheets: 50 },
              { pallets: 3, sheets: 52 },
            ],
          },
        ],
        sheetsPerPallet: [{ value: 40 }],
        producedSheets: [{ value: 151 }],
      },
    ]).rows[0]!;
    expect(row.unitSheets).toEqual([50, 50, 50, 52, 52, 52]);
    expect(row.producedPallets).toBe(4); // the 151st sheet is on the 4th
    expect(row.remainingPallets).toBe(2);
  });
});
