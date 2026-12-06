// «Cerca» (the row of Lastre / Profili): what a calc and its orders are found
// by — the order number, the product, the sizes, the calc's name — matched by
// every word typed, anywhere in it, case and accents ignored.

/** Lowercase, no accents, "×" as "x": what's typed and what's searched alike. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/×/g, 'x');
}

/** The words typed (nothing: nothing to look for). */
export function searchWords(query: string): string[] {
  return normalizeText(query).split(/\s+/).filter(Boolean);
}

/** Every word somewhere in it. */
export function matchesAll(haystack: string, words: string[]): boolean {
  return words.length > 0 && words.every(w => haystack.includes(w));
}

/** An order as the form, Salvati and Produzione keep it. */
export interface SearchableOrder {
  id?: string;
  orderNumber?: string;
  productName?: string;
  sizes?: { sheets?: number; length?: number }[];
  /** (an order of one size, kept the older way) */
  sheets?: number;
  sheetLengthMm?: number;
  useTotalLength?: boolean;
  totalLengthM?: number;
}

/** "300 × 2500, 50 × 2000" (or "1200 m" for a total-meters order). */
export function sizesText(o: SearchableOrder): string {
  if (o.useTotalLength) return o.totalLengthM ? `${o.totalLengthM} m` : '';
  const sizes =
    o.sizes && o.sizes.length > 0
      ? o.sizes
      : o.sheets || o.sheetLengthMm
        ? [{ sheets: o.sheets, length: o.sheetLengthMm }]
        : [];
  return sizes
    .filter(s => s.sheets || s.length)
    .map(s => `${s.sheets ?? '—'} × ${s.length ?? '—'}`)
    .join(', ');
}

/** What an order is found by: its number, product and sizes — each size also
 *  as "300x2500" (typed without spaces). */
export function orderHaystack(o: SearchableOrder): string {
  const sizes = sizesText(o);
  return normalizeText(
    [
      o.orderNumber ?? '',
      o.productName ?? '',
      sizes,
      sizes.replace(/ × /g, 'x'),
    ].join(' ')
  );
}

/** How a calc matches: by its name alone (all of it — no order shown), or by
 *  the orders that match (its name counting for each of them). Null: no match. */
export function matchCalc<T extends SearchableOrder>(
  label: string,
  orders: T[],
  words: string[]
): { orders: T[]; byName: boolean } | null {
  const name = normalizeText(label);
  if (matchesAll(name, words)) return { orders: [], byName: true };
  const hits = orders.filter(o =>
    matchesAll(`${name} ${orderHaystack(o)}`, words)
  );
  return hits.length > 0 ? { orders: hits, byName: false } : null;
}
