// A new order made in «Organizza › Disposizione» (components/NewOrderForm):
// what's typed, what it starts from — the block's — and whether it makes a
// block of its own (another product).

import type { BlockParams } from '../components/MoveToBlockModal';
import { genId } from './defaults';
import { sameProduct } from './productChange';

/** A new order as typed (numbers as text, the way the fields hold them). */
export interface NewOrderDraft {
  productName: string;
  orderNumber: string;
  speed: string;
  cavity: string;
  useTotalLength: boolean;
  totalLengthM: string;
  sizes: { sheets: string; length: string; uid: string }[];
  /** A new product (a block of its own): the stop before it — a reason's id,
   *  or 'free'. */
  stop: string;
}

/** The block a new order goes in: its number (0: the only one) and what it
 *  makes. */
export interface NewOrderBlock {
  n: number;
  params: BlockParams;
  useTotalLength: boolean;
}

/** A number as a field holds it (none: empty). */
export const numText = (v: number | undefined) => (v === undefined ? '' : String(v));

/** A blank order for a block: its product, speed, cavity, kind of quantity. */
export function draftFor(block: NewOrderBlock): NewOrderDraft {
  return {
    productName: block.params.productName ?? '',
    orderNumber: '',
    speed: numText(block.params.speedMPerMin),
    cavity: numText(block.params.cavity),
    useTotalLength: block.useTotalLength,
    totalLengthM: '',
    sizes: [{ sheets: '', length: '', uid: genId() }],
    stop: '',
  };
}

/** A number typed ("1,5" too); undefined when there's none. */
export function parseNum(v: string): number | undefined {
  const t = v.trim().replace(',', '.');
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** Another product than the block's makes a block of its own (both named). */
export function isNewProduct(block: string | undefined, name: string): boolean {
  return !!block?.trim() && !!name.trim() && !sameProduct(block, name);
}
