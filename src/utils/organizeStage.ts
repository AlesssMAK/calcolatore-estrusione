// «Organizza › Disposizione»: completing an order and bringing a completed one
// back are done to the form at once (shown in the dialog, the form as it then
// is), and kept only with «Applica» — closed without it, the orders before
// come back.

import type { FormValues } from '../formSchema';
import type { CalculatorMode, GapMode } from '../types';
import { NO_PAUSE, pausesAfterRemoval, placedCount, samePause } from './blocks';
import { madeOrder, producedFields } from './restamp';

type Orders = FormValues['orders'];

/** ✓: the order made all (every size, all the meters). */
export function completeIn(orders: Orders, id: string, mode: CalculatorMode): Orders {
  return orders.map((o) => (o?.id === id ? madeOrder(o, mode) : o));
}

/** ✓ taken back: its produced as it was (`base`: the orders before). */
export function uncompleteIn(
  orders: Orders,
  id: string,
  base: Orders,
  mode: CalculatorMode,
): Orders {
  const was = base.find((o) => o?.id === id);
  if (!was) return orders;
  const fields = producedFields(mode);
  return orders.map((o) =>
    o?.id === id
      ? ({ ...o, ...Object.fromEntries(fields.map((f) => [f, was[f]])) } as typeof o)
      : o,
  );
}

/** A completed order brought back, out again: the pause closing its block
 *  stays with the block's last order left (its own block gone: its pause too). */
export function unrestoreIn(orders: Orders, id: string, gapMode?: GapMode): Orders {
  const placed = placedCount(orders);
  const pauses = pausesAfterRemoval(orders.slice(0, placed), (i) => orders[i]?.id !== id, gapMode);
  return orders.flatMap((o, i) => {
    if (o?.id === id) return [];
    if (i >= placed) return [o];
    const p = pauses.get(i) ?? null;
    return [samePause(o, p, gapMode) ? o : ({ ...o, ...(p ?? NO_PAUSE) } as typeof o)];
  });
}
