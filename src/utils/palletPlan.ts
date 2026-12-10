// How a size's sheets go on pallets (bancali) — the Calcolo Avanzato's
// «Lastre per Bancale», «Lastre per Fila» and the order's own composition.

/** A row of a size's composition: so many pallets of so many sheets. */
export interface PalletRow {
  pallets?: number;
  sheets?: number;
}

const whole = (n: number | undefined) => Math.floor(Number(n) || 0);

/** The composition's rows that say something (pallets and sheets both). */
export function filledRows(rows?: PalletRow[]): { pallets: number; sheets: number }[] {
  return (rows ?? [])
    .map((r) => ({ pallets: whole(r?.pallets), sheets: whole(r?.sheets) }))
    .filter((r) => r.pallets > 0 && r.sheets > 0);
}

/** The sheets a composition holds. */
export function rowsTotal(rows?: PalletRow[]): number {
  return filledRows(rows).reduce((sum, r) => sum + r.pallets * r.sheets, 0);
}

/**
 * A size's pallets as they come off the line: how many sheets each.
 * Its own composition (`rows`: «3 × 52 + 3 × 50») when it has one; else full
 * pallets of `rate`, what's left over spread on them — the first ones first,
 * `perRow` sheets at a time (two a row: in pairs, one left over on the first)
 * — never a small pallet of the rest (fewer sheets than one: one pallet).
 * Always `total` sheets: a composition short of it goes on with pallets of
 * `rate` (of its last row's, without one), the last as it comes; one over it
 * ends sooner. Null: nothing to plan (no sheets; no rate nor composition).
 */
export function palletPlan(
  total: number | undefined,
  rate: number | undefined,
  perRow = 1,
  rows?: PalletRow[],
): number[] | null {
  const all = whole(total);
  if (all <= 0) return null;
  const listed = filledRows(rows);
  if (listed.length > 0) {
    const out: number[] = [];
    let left = all;
    for (const r of listed) {
      for (let i = 0; i < r.pallets && left > 0; i++) {
        const s = Math.min(r.sheets, left);
        out.push(s);
        left -= s;
      }
    }
    const more = whole(rate) > 0 ? whole(rate) : listed[listed.length - 1].sheets;
    while (left > 0) {
      const s = Math.min(more, left);
      out.push(s);
      left -= s;
    }
    return out;
  }
  const r = whole(rate);
  if (r <= 0) return null;
  const n = Math.floor(all / r);
  if (n === 0) return [all];
  const rest = all - n * r;
  const step = whole(perRow) > 1 ? whole(perRow) : 1;
  const steps = Math.floor(rest / step);
  const odd = rest - steps * step;
  const each = Math.floor(steps / n);
  const more = steps % n;
  return Array.from(
    { length: n },
    (_, i) => r + (each + (i < more ? 1 : 0)) * step + (i === 0 ? odd : 0),
  );
}

/** Its pallets as a composition: the same ones in a run make a row. */
export function planRows(plan: number[]): { pallets: number; sheets: number }[] {
  const runs: { pallets: number; sheets: number }[] = [];
  for (const s of plan) {
    const last = runs[runs.length - 1];
    if (last && last.sheets === s) last.pallets++;
    else runs.push({ pallets: 1, sheets: s });
  }
  return runs;
}

/** Its pallets in short: «3 × 52 + 3 × 50». */
export function planLabel(plan: number[]): string {
  return planRows(plan)
    .map((r) => `${r.pallets} × ${r.sheets}`)
    .join(' + ');
}

/** All its pallets the same size. */
export const evenPlan = (plan: number[]) => plan.every((s) => s === plan[0]);

/** The sheets on its first `count` pallets (past its end: all of them). */
export function sheetsOnPallets(plan: number[], count: number): number {
  let sum = 0;
  for (let i = 0; i < Math.min(whole(count), plan.length); i++) sum += plan[i];
  return sum;
}

/** The pallets `sheets` reach — the one they're on counts (as ⌈sheets /
 *  rate⌉ with pallets all the same). */
export function palletsReached(plan: number[], sheets: number): number {
  if (!(sheets > 0)) return 0;
  let sum = 0;
  for (let i = 0; i < plan.length; i++) {
    sum += plan[i];
    if (sum >= sheets) return i + 1;
  }
  return plan.length;
}
