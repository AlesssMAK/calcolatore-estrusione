import { z } from 'zod';
import type { CalculatorMode } from './types';

const sizeSchema = z.object({
  sheets: z.number().int('integer').positive('positive').optional(),
  length: z.number().positive('positive').optional(),
  profilesPerPackage: z
    .number()
    .int('integer')
    .positive('positive')
    .optional(),
  uid: z.string().optional(),
  // Its group in the order card (a frame; visual only — utils/sizeGroups).
  group: z.number().int().min(0).optional(),
  // A stop after this size (see OrderSize.gapEnabled).
  gapEnabled: z.boolean().optional(),
  gapAfterMin: z.number().min(0, 'nonNegative').optional(),
  gapUntil: z.string().optional(),
  gapReason: z
    .object({
      id: z.string().optional(),
      name: z.string(),
      color: z.string(),
      defaultMin: z.number().nullable().optional(),
    })
    .optional(),
  // Its pallets: sheets a row, the order's composition (see OrderSize).
  sheetsPerRow: z.number().int().min(1).max(2).optional(),
  palletRows: z
    .array(
      z.object({
        pallets: z.number().int('integer').positive('positive').optional(),
        sheets: z.number().int('integer').positive('positive').optional(),
      }),
    )
    .optional(),
});

const producedEntrySchema = z.object({
  value: z.number().min(0, 'nonNegative').optional(),
  // Optional tag that pins an entry to a specific size in sizes-mode (lets
  // a single size accumulate multiple partial-production entries). Must be
  // declared here — otherwise zod strips it when parsing through the
  // resolver and useFieldArray state loses the tag right after append().
  sizeIndex: z.number().int().min(0).optional(),
});

// The produced/rate arrays are PARALLEL (indexed by position). Rendering only
// the visible sizes' advanced blocks can leave undefined holes in the shorter
// arrays (e.g. producedSheets filled by an advance, sheetsPerPallet not), which
// would fail validation ("expected object, received undefined") and block a
// recompute until every size is expanded. The calculator already treats a
// missing entry as empty (`e?.value ?? 0`), so normalise holes to empty entries
// before validating instead of rejecting them. `Array.from` also materialises
// sparse holes (not just explicit undefined).
// Typed as the plain optional array: `z.preprocess` widens the *input* type to
// `unknown`, which breaks the RHF resolver ↔ FormValues match under `tsc -b`.
// The runtime still preprocesses; the declared types are unchanged.
const producedArray = z
  .preprocess(
    (v) =>
      Array.isArray(v)
        ? Array.from(v, (e) => (e == null ? { value: undefined } : e))
        : v,
    z.array(producedEntrySchema),
  )
  .optional() as unknown as z.ZodOptional<
  z.ZodArray<typeof producedEntrySchema>
>;

const orderSchema = z.object({
  id: z.string(),
  productName: z.string().optional(),
  orderNumber: z.string().optional(),
  useTotalLength: z.boolean().optional(),
  totalLengthM: z.number().positive('positive').optional(),
  sizes: z.array(sizeSchema).optional(),
  sheets: z.number().int('integer').positive('positive').optional(),
  sheetLengthMm: z.number().positive('positive').optional(),
  speedMPerMin: z.number().positive('positive').optional(),
  cavity: z.number().int('integer').positive('positive').optional(),
  gapEnabled: z.boolean().optional(),
  gapAfterMin: z.number().min(0, 'nonNegative').optional(),
  // The pause lasts until then (see Order.gapUntil).
  gapUntil: z.string().optional(),
  // Snapshot of the company pause reason (see Order.gapReason).
  gapReason: z
    .object({
      id: z.string().optional(),
      name: z.string(),
      color: z.string(),
      defaultMin: z.number().nullable().optional(),
    })
    .optional(),
  // A new order not yet placed in a block (see Order.unplaced).
  unplaced: z.boolean().optional(),
  // Its size groups' titles (see Order.sizeGroupTitles).
  sizeGroupTitles: z.record(z.string(), z.string()).optional(),
  // How its size groups' frames look (see Order.sizeGroupStyle).
  sizeGroupStyle: z
    .object({
      border: z.number().int().min(0).optional(),
      fill: z.number().int().min(0).optional(),
    })
    .optional(),
  producedProfiles: producedArray,
  producedPackages: producedArray,
  producedSheets: producedArray,
  sheetsPerPallet: producedArray,
  producedPallets: producedArray,
  producedItemLength: producedArray,
  profilesPerPackage: producedArray,
  // Opaque Piramide layout (NestingResult) carried with the order so it can show
  // its pallet-arrangement schema. Not validated — passed through as-is.
  piramideSchema: z.any().optional(),
  // Sizes from before Piramide replaced them ("Annulla Piramide"). Passed as-is.
  piramideOriginal: z.any().optional(),
});

const weekendDaySchema = z.object({
  enabled: z.boolean(),
  full24: z.boolean(),
  start: z.number().min(0).max(23.5),
  end: z.number().min(0.5).max(24),
});

const settingsSchema = z.object({
  startMode: z.enum(['now', 'manual']),
  startAt: z.string().optional(),
  gapMode: z.enum(['continuous', 'withGaps']),
  productName: z.string().optional(),
  weekend: z
    .object({
      enabled: z.boolean(),
      sat: weekendDaySchema,
      sun: weekendDaySchema,
    })
    .optional(),
  warmupMinutes: z.number().min(0).max(1440).optional(),
  shutdownMinutes: z.number().min(0).max(1440).optional(),
  noLimits: z.boolean().optional(),
  // ▶ «Avvia adesso» (see GlobalSettings.lineOnAt).
  lineOnAt: z.string().optional(),
  frozen: z.boolean().optional(),
  queue: z
    .array(z.object({ orderId: z.string(), sizeUid: z.string().optional() }))
    .optional(),
  // A running pause's end (see GlobalSettings.resumeAt).
  resumeAt: z.string().optional(),
  // The line stopped until then (see GlobalSettings.hold).
  hold: z
    .object({
      from: z.string(),
      until: z.string(),
      reason: z
        .object({
          id: z.string().optional(),
          name: z.string(),
          color: z.string(),
          defaultMin: z.number().nullable().optional(),
        })
        .optional(),
    })
    .optional(),
});

export const buildFormSchema = (mode: CalculatorMode = 'sheets') => {
  const enterPiecesCode =
    mode === 'profiles' ? 'enterProfiles' : 'enterSheets';

  return z
    .object({
      settings: settingsSchema,
      orders: z.array(orderSchema).min(1, 'minRequired'),
    })
    .superRefine((data, ctx) => {
      const { settings, orders } = data;

      if (settings.startMode === 'manual' && !settings.startAt) {
        ctx.addIssue({
          code: 'custom',
          path: ['settings', 'startAt'],
          message: 'enterStartTime',
        });
      }

      if (orders.length > 0) {
        const first = orders[0];
        if (first.speedMPerMin === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['orders', 0, 'speedMPerMin'],
            message: 'enterOrderSpeed',
          });
        } else if (first.speedMPerMin <= 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['orders', 0, 'speedMPerMin'],
            message: 'positive',
          });
        }
      }

      orders.forEach((order, idx) => {
        // A pause "until": its moment picked on the calendar.
        if (
          order.gapUntil === '' &&
          (order.gapEnabled ?? settings.gapMode === 'withGaps')
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['orders', idx, 'gapUntil'],
            message: 'pickResume',
          });
        }
        if (order.useTotalLength) {
          if (order.totalLengthM === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: ['orders', idx, 'totalLengthM'],
              message: 'enterTotalLength',
            });
          } else if (order.totalLengthM <= 0) {
            ctx.addIssue({
              code: 'custom',
              path: ['orders', idx, 'totalLengthM'],
              message: 'positive',
            });
          }
          return;
        }

        if (!order.sizes || order.sizes.length === 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['orders', idx, 'sizes'],
            message: 'minRequired',
          });
          return;
        }

        order.sizes.forEach((size, sIdx) => {
          // Its stop "until": the moment picked (not on the last size).
          if (
            size.gapEnabled &&
            size.gapUntil === '' &&
            sIdx < (order.sizes?.length ?? 0) - 1
          ) {
            ctx.addIssue({
              code: 'custom',
              path: ['orders', idx, 'sizes', sIdx, 'gapUntil'],
              message: 'pickResume',
            });
          }
          if (size.sheets === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: ['orders', idx, 'sizes', sIdx, 'sheets'],
              message: enterPiecesCode,
            });
          } else if (size.sheets <= 0) {
            ctx.addIssue({
              code: 'custom',
              path: ['orders', idx, 'sizes', sIdx, 'sheets'],
              message: 'positive',
            });
          }
          if (size.length === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: ['orders', idx, 'sizes', sIdx, 'length'],
              message: 'enterLength',
            });
          } else if (size.length <= 0) {
            ctx.addIssue({
              code: 'custom',
              path: ['orders', idx, 'sizes', sIdx, 'length'],
              message: 'positive',
            });
          }
        });
      });
    });
};

export type FormValues = z.infer<ReturnType<typeof buildFormSchema>>;
