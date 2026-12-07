// Blocks of orders. A pause after an order ("Pausa Dopo") closes a block: the
// orders up to it are one product type, the ones after it the next. Rules
// (agreed with the user):
//  - orders move freely inside their block; into another block too, taking
//    that block's parameters (after a confirmation) — a block left empty
//    disappears with its closing pause;
//  - a whole block can move among the blocks;
//  - pauses belong to the boundaries, not to the blocks: after any move the
//    pause between block k and k+1 is still the same one;
//  - new orders (`unplaced`) wait under the blocks, at the end of the queue,
//    until dragged into one;
//  - a custom size queue only re-arranges sizes within a block.
// A block's closing pause is stored on its last order (gapEnabled /
// gapAfterMin / gapReason), so every move re-seats the pauses on the new last
// orders.

import type { GapMode, Order } from '../types';

/** Is a pause scheduled after this order? Per-order toggle; orders saved before
 *  the toggle existed fall back to the old global "with gaps" setting. */
export function isGapEnabled(
  order: Pick<Order, 'gapEnabled'> | undefined,
  settings: { gapMode?: GapMode } | undefined,
): boolean {
  return order?.gapEnabled ?? settings?.gapMode === 'withGaps';
}

export type PauseFields = Pick<Order, 'gapEnabled' | 'gapAfterMin' | 'gapUntil' | 'gapReason'>;

type BlockOrder = Pick<Order, 'gapEnabled' | 'gapAfterMin' | 'gapUntil' | 'gapReason'>;

/** The pause after an order, or null when there's none. */
export function pauseOf(order: BlockOrder | undefined, gapMode?: GapMode): PauseFields | null {
  if (!order || !isGapEnabled(order, { gapMode })) return null;
  return {
    gapEnabled: true,
    gapAfterMin: order.gapAfterMin,
    gapUntil: order.gapUntil,
    gapReason: order.gapReason,
  };
}

/** Block number of each order. */
export function blockIndexes(orders: BlockOrder[], gapMode?: GapMode): number[] {
  let b = 0;
  return orders.map((o) => {
    const mine = b;
    if (isGapEnabled(o, { gapMode })) b += 1;
    return mine;
  });
}

/** Index ranges (inclusive) of the non-empty blocks, in order. */
export function blockRanges(
  orders: BlockOrder[],
  gapMode?: GapMode,
): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  blockIndexes(orders, gapMode).forEach((b, i) => {
    if (out[b]) out[b].end = i;
    else out[b] = { start: i, end: i };
  });
  return out;
}

/** A new arrangement of the orders: who goes where, and the pause after each. */
export interface Rearrangement {
  /** New position → old index. */
  order: number[];
  /** Pause after each new position (null → none). */
  pauses: (PauseFields | null)[];
}

/** Lay blocks (lists of old indexes) out one after another; block k's last
 *  order gets the k-th boundary pause, every other order none. */
function arrange(blocks: number[][], boundary: (PauseFields | null)[]): Rearrangement {
  const order: number[] = [];
  const pauses: (PauseFields | null)[] = [];
  blocks.forEach((list, k) => {
    list.forEach((oldIdx, j) => {
      order.push(oldIdx);
      pauses.push(j === list.length - 1 ? (boundary[k] ?? null) : null);
    });
  });
  return { order, pauses };
}

function split(orders: BlockOrder[], gapMode?: GapMode) {
  const ranges = blockRanges(orders, gapMode);
  const blocks = ranges.map(({ start, end }) =>
    Array.from({ length: end - start + 1 }, (_, i) => start + i),
  );
  const boundary = ranges.map(({ end }) => pauseOf(orders[end], gapMode));
  return { blocks, boundary };
}

function arrayMove<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Move an order within its block. Null when `to` is in another block (not
 *  allowed) or nothing changes. */
export function moveInBlock(
  orders: BlockOrder[],
  from: number,
  to: number,
  gapMode?: GapMode,
): Rearrangement | null {
  if (from === to) return null;
  const idx = blockIndexes(orders, gapMode);
  if (idx[from] === undefined || idx[from] !== idx[to]) return null;
  const { blocks, boundary } = split(orders, gapMode);
  const b = idx[from];
  const list = blocks[b];
  blocks[b] = arrayMove(list, list.indexOf(from), list.indexOf(to));
  return arrange(blocks, boundary);
}

/** How many orders are placed in blocks: the new ones not placed yet
 *  (`unplaced`) are always the last ones. */
export function placedCount(orders: ReadonlyArray<Pick<Order, 'unplaced'> | undefined>): number {
  const i = orders.findIndex((o) => o?.unplaced);
  return i === -1 ? orders.length : i;
}

/**
 * Move an order (of a block, or a new one not placed yet) into a block, next
 * to `to` — before it, or after it with `after`. A block left empty disappears
 * with its closing pause; the new orders not placed stay at the end. Null when
 * `to` isn't in a block.
 */
export function moveToBlock(
  orders: (BlockOrder & Pick<Order, 'unplaced'>)[],
  from: number,
  to: number,
  after: boolean,
  gapMode?: GapMode,
): Rearrangement | null {
  const placed = placedCount(orders);
  if (from === to || to >= placed) return null;
  const { blocks, boundary } = split(orders.slice(0, placed), gapMode);
  const lists = blocks.map((list) => list.filter((i) => i !== from));
  const dst = lists.findIndex((list) => list.includes(to));
  lists[dst].splice(lists[dst].indexOf(to) + (after ? 1 : 0), 0, from);
  const kept = lists.map((list) => list.length > 0);
  const r = arrange(
    lists.filter((_, k) => kept[k]),
    boundary.filter((_, k) => kept[k]),
  );
  for (let i = placed; i < orders.length; i++) {
    if (i === from) continue;
    r.order.push(i);
    r.pauses.push(pauseOf(orders[i], gapMode));
  }
  return r;
}

/**
 * An order leaves its block (it now makes another product) for a block of its
 * own right after it. The pause closing the block stays on the boundary to the
 * next one — now after the order that left — and the two get no pause between
 * them yet (the product change asks for one). Null when the order isn't in a
 * block or is alone in it.
 */
export function leaveBlock(
  orders: (BlockOrder & Pick<Order, 'unplaced'>)[],
  from: number,
  gapMode?: GapMode,
): Rearrangement | null {
  const placed = placedCount(orders);
  if (from >= placed) return null;
  const { blocks, boundary } = split(orders.slice(0, placed), gapMode);
  const k = blocks.findIndex((list) => list.includes(from));
  if (k < 0 || blocks[k].length < 2) return null;
  const r = arrange(
    [...blocks.slice(0, k), blocks[k].filter((i) => i !== from), [from], ...blocks.slice(k + 1)],
    [...boundary.slice(0, k), null, boundary[k], ...boundary.slice(k + 1)],
  );
  for (let i = placed; i < orders.length; i++) {
    r.order.push(i);
    r.pauses.push(pauseOf(orders[i], gapMode));
  }
  return r;
}

/** For each order, the ids of the orders in its block (itself included), in
 *  queue order — what a completed row keeps to come back into its block. */
export function blockMateIds(
  orders: (BlockOrder & Pick<Order, 'id'>)[],
  gapMode?: GapMode,
): string[][] {
  const idx = blockIndexes(orders, gapMode);
  return orders.map((_, i) => orders.filter((__, j) => idx[j] === idx[i]).map((o) => o.id));
}

/** Move a whole block among the blocks; the pauses stay on the boundaries. */
export function moveBlock(
  orders: BlockOrder[],
  fromBlock: number,
  toBlock: number,
  gapMode?: GapMode,
): Rearrangement | null {
  const { blocks, boundary } = split(orders, gapMode);
  if (fromBlock === toBlock || !blocks[fromBlock] || !blocks[toBlock]) return null;
  return arrange(arrayMove(blocks, fromBlock, toBlock), boundary);
}

/** The blocks as lists of their orders' indexes, in order (what «Organizza ›
 *  Disposizione» starts from). */
export function blockLists(orders: BlockOrder[], gapMode?: GapMode): number[][] {
  return split(orders, gapMode).blocks;
}

/**
 * Lay the orders out anew («Organizza › Disposizione»): the blocks by position
 * (each a list of old indexes, in their new order — blocks in any order,
 * orders into any block, new ones too) and the new orders still waiting under
 * them. The pauses stay on the boundaries (by position); a block left empty
 * disappears with its closing pause. Null when it isn't every order once.
 * (The same places can still be a change: a new order into the block right
 * above it.) `bounds`: the pause after each block by position, when blocks
 * were added (a new product's) — else the boundaries as they were.
 */
export function layoutBlocks(
  orders: (BlockOrder & Pick<Order, 'unplaced'>)[],
  blocks: number[][],
  free: number[],
  gapMode?: GapMode,
  bounds?: (PauseFields | null)[],
): Rearrangement | null {
  const placed = placedCount(orders) || orders.length;
  const boundary = bounds ?? split(orders.slice(0, placed), gapMode).boundary;
  const all = [...blocks.flat(), ...free];
  if (
    blocks.length !== boundary.length ||
    all.length !== orders.length ||
    new Set(all).size !== all.length ||
    all.some((i) => !(i >= 0 && i < orders.length))
  ) {
    return null;
  }
  const kept = blocks.map((list) => list.length > 0);
  const r = arrange(
    blocks.filter((_, k) => kept[k]),
    boundary.filter((_, k) => kept[k]),
  );
  for (const i of free) {
    r.order.push(i);
    r.pauses.push(pauseOf(orders[i], gapMode));
  }
  return r;
}

/**
 * Which orders change block in a new layout and what each takes over from its
 * new block: the parameters of the nearest order that was already there —
 * above it, else below — or, in a block holding only newcomers, of the block's
 * first order as it was. `blocks`: each block by what it was (`home`, its
 * index before) with its orders now; a new order still waiting is in none.
 * `made`: orders made meanwhile (past the list), by the block they were made
 * in — theirs, as its own orders (a block made then: a home of its own).
 */
export function layoutMoves<P>(
  orders: (BlockOrder & Pick<Order, 'unplaced'>)[],
  blocks: { home: number; items: number[] }[],
  paramsOf: (i: number) => P,
  gapMode?: GapMode,
  made?: ReadonlyMap<number, number>,
): Map<number, P> {
  const placed = placedCount(orders) || orders.length;
  const was = split(orders.slice(0, placed), gapMode).blocks;
  const homeOf = new Map<number, number>(made);
  was.forEach((list, k) => list.forEach((i) => homeOf.set(i, k)));
  const out = new Map<number, P>();
  for (const { home, items } of blocks) {
    const native = (i: number) => homeOf.get(i) === home;
    items.forEach((i, j) => {
      if (native(i)) return;
      const above = items.slice(0, j).reverse().find(native);
      const below = items.slice(j + 1).find(native);
      const from = above ?? below ?? was[home]?.[0];
      if (from !== undefined) out.set(i, paramsOf(from));
    });
  }
  return out;
}

/**
 * A new order at the end of a block («+» under its last order): where it goes
 * — right after the block's last order — and the block's closing pause, which
 * moves onto it (the pause stays on the boundary, so the new order is still
 * in the block). Null when there's no such block.
 */
export function blockEndInsert(
  orders: BlockOrder[],
  block: number,
  gapMode?: GapMode,
): { at: number; closer: number; pause: PauseFields | null } | null {
  const range = blockRanges(orders, gapMode)[block];
  if (!range) return null;
  return { at: range.end + 1, closer: range.end, pause: pauseOf(orders[range.end], gapMode) };
}

/**
 * Some orders leave the list (completed ones, after an advance): the pause
 * closing a block stays with the block's last remaining order, so a block that
 * isn't finished keeps its pause. A block with nothing left drops its pause.
 * Returns the pause for each kept order (by old index).
 */
export function pausesAfterRemoval(
  orders: BlockOrder[],
  keep: (i: number) => boolean,
  gapMode?: GapMode,
): Map<number, PauseFields | null> {
  const { blocks, boundary } = split(orders, gapMode);
  const out = new Map<number, PauseFields | null>();
  blocks.forEach((list, k) => {
    const kept = list.filter(keep);
    kept.forEach((i, j) => out.set(i, j === kept.length - 1 ? boundary[k] : null));
  });
  return out;
}

/** The pause fields to write on an order that has no pause. */
export const NO_PAUSE: PauseFields = {
  gapEnabled: false,
  gapAfterMin: undefined,
  gapUntil: undefined,
  gapReason: undefined,
};

/** Same pause (or none) on both? */
export function samePause(
  a: BlockOrder | undefined,
  b: PauseFields | null,
  gapMode?: GapMode,
): boolean {
  const pa = pauseOf(a, gapMode);
  if (!pa || !b) return !pa && !b;
  return (
    pa.gapAfterMin === b.gapAfterMin &&
    pa.gapUntil === b.gapUntil &&
    JSON.stringify(pa.gapReason ?? null) === JSON.stringify(b.gapReason ?? null)
  );
}
