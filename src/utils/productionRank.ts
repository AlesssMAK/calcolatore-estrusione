import type { ScheduledOrder } from '../types';

/** The key of a step: a size of an order (0 for an order of one size). */
export const rankKey = (orderId: string, sizeIdx: number) =>
  `${orderId}:${sizeIdx}`;

/**
 * Where each step still to make — a size of an order, or a whole order of one
 * size — comes in production (1, 2, 3… by its start), when that isn't the
 * list's order: a custom production order («Organizza › Produzione») makes a
 * size of another order sooner. Null: production follows the list.
 */
export function productionRanks(
  rows: ScheduledOrder[]
): Map<string, number> | null {
  const steps: { key: string; start: number }[] = [];
  for (const row of rows) {
    const id = row.order?.id;
    if (!id || !(row.remainingMinutes > 0)) continue;
    const sizes = row.sizeDetails;
    if (sizes && sizes.length > 1) {
      sizes.forEach((sd, i) => {
        if (sd.remainingMinutes > 0)
          steps.push({ key: rankKey(id, i), start: sd.start.getTime() });
      });
    } else {
      steps.push({ key: rankKey(id, 0), start: row.start.getTime() });
    }
  }
  // (stable: steps starting together keep the list's order)
  const byStart = [...steps].sort((a, b) => a.start - b.start);
  if (byStart.every((s, i) => s === steps[i])) return null;
  return new Map(byStart.map((s, i) => [s.key, i + 1]));
}
