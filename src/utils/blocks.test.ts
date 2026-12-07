import { describe, expect, it } from 'vitest';
import {
  blockEndInsert,
  blockIndexes,
  blockLists,
  blockMateIds,
  blockRanges,
  layoutBlocks,
  layoutMoves,
  moveBlock,
  moveInBlock,
  moveToBlock,
  leaveBlock,
  pausesAfterRemoval,
  placedCount,
  type PauseFields,
} from './blocks';
import type { Order } from '../types';

const cambio: PauseFields = {
  gapEnabled: true,
  gapAfterMin: 120,
  gapReason: { id: 'r1', name: 'Cambio stampo', color: 'blue', defaultMin: 120 },
};
const pulizia: PauseFields = { gapEnabled: true, gapAfterMin: 30 };

// [A1 A2] ⏸cambio [B1] ⏸pulizia [C1 C2]
const list = (): Order[] => [
  { id: 'A1' },
  { id: 'A2', ...cambio },
  { id: 'B1', ...pulizia },
  { id: 'C1' },
  { id: 'C2' },
];
const ids = (orders: Order[], order: number[]) => order.map((i) => orders[i]!.id);

describe('blocks', () => {
  it('splits the orders at their pauses', () => {
    expect(blockIndexes(list())).toEqual([0, 0, 1, 2, 2]);
    expect(blockRanges(list())).toEqual([
      { start: 0, end: 1 },
      { start: 2, end: 2 },
      { start: 3, end: 4 },
    ]);
  });

  it('a pause on the last order opens an (empty) next block', () => {
    const o: Order[] = [{ id: 'A' }, { id: 'B', ...pulizia }];
    expect(blockRanges(o)).toEqual([{ start: 0, end: 1 }]);
  });

  it('legacy "with gaps" calcs: every order is its own block', () => {
    const legacy: Order[] = [{ id: 'a' }, { id: 'b' }];
    expect(blockIndexes(legacy, 'withGaps')).toEqual([0, 1]);
  });
});

describe('moveInBlock', () => {
  it('reorders inside the block; the pause stays at the block end', () => {
    const o = list();
    const r = moveInBlock(o, 1, 0)!; // A2 above A1
    expect(ids(o, r.order)).toEqual(['A2', 'A1', 'B1', 'C1', 'C2']);
    expect(r.pauses).toEqual([null, cambio, pulizia, null, null]);
  });

  it('refuses a move into another block', () => {
    expect(moveInBlock(list(), 0, 3)).toBeNull();
    expect(moveInBlock(list(), 1, 2)).toBeNull();
  });
});

describe('moveBlock', () => {
  it('moves a whole block; the pauses stay on the boundaries', () => {
    const o = list();
    const r = moveBlock(o, 2, 0)!; // C to the front
    expect(ids(o, r.order)).toEqual(['C1', 'C2', 'A1', 'A2', 'B1']);
    // [C1 C2] ⏸cambio [A1 A2] ⏸pulizia [B1]
    expect(r.pauses).toEqual([null, cambio, null, pulizia, null]);
  });

  it('keeps a trailing pause at the end', () => {
    const o: Order[] = [{ id: 'A', ...cambio }, { id: 'B', ...pulizia }];
    const r = moveBlock(o, 1, 0)!;
    expect(ids(o, r.order)).toEqual(['B', 'A']);
    expect(r.pauses).toEqual([cambio, pulizia]);
  });
});

describe('moveToBlock', () => {
  it('moves an order into another block, after / before the one it lands on', () => {
    const o = list();
    const r = moveToBlock(o, 3, 0, true)!; // C1 after A1
    expect(ids(o, r.order)).toEqual(['A1', 'C1', 'A2', 'B1', 'C2']);
    expect(r.pauses).toEqual([null, null, cambio, pulizia, null]);
    const up = moveToBlock(o, 0, 3, false)!; // A1 before C1
    expect(ids(o, up.order)).toEqual(['A2', 'B1', 'A1', 'C1', 'C2']);
    expect(up.pauses).toEqual([cambio, pulizia, null, null, null]);
  });

  it('as the last of a block it takes over the block pause', () => {
    const o = list();
    const r = moveToBlock(o, 0, 1, true)!; // A1 after A2 (works in its own block too)
    expect(ids(o, r.order)).toEqual(['A2', 'A1', 'B1', 'C1', 'C2']);
    expect(r.pauses).toEqual([null, cambio, pulizia, null, null]);
  });

  it('a block left empty disappears with its closing pause', () => {
    const o = list();
    const r = moveToBlock(o, 2, 4, true)!; // B1 (alone) into C
    expect(ids(o, r.order)).toEqual(['A1', 'A2', 'C1', 'C2', 'B1']);
    // [A1 A2] ⏸cambio [C1 C2 B1] — pulizia went with block B
    expect(r.pauses).toEqual([null, cambio, null, null, null]);
  });

  it('a new order not placed yet goes into a block; the others stay at the end', () => {
    const o: Order[] = [...list(), { id: 'N1', unplaced: true }, { id: 'N2', unplaced: true }];
    expect(placedCount(o)).toBe(5);
    const r = moveToBlock(o, 5, 2, false)!; // N1 before B1
    expect(ids(o, r.order)).toEqual(['A1', 'A2', 'N1', 'B1', 'C1', 'C2', 'N2']);
    expect(r.pauses).toEqual([null, cambio, null, pulizia, null, null, null]);
    // …but never among the new ones
    expect(moveToBlock(o, 0, 6, false)).toBeNull();
  });
});

describe('blockMateIds', () => {
  it('lists the orders of each one’s block', () => {
    expect(blockMateIds(list())).toEqual([
      ['A1', 'A2'],
      ['A1', 'A2'],
      ['B1'],
      ['C1', 'C2'],
      ['C1', 'C2'],
    ]);
  });
});

describe('pausesAfterRemoval', () => {
  it('a block whose last order is done keeps its pause on the one left', () => {
    const o = list();
    const done = new Set([1]); // A2 done (queue ran it first), A1 not
    const p = pausesAfterRemoval(o, (i) => !done.has(i));
    expect(p.get(0)).toEqual(cambio);
    expect(p.has(1)).toBe(false);
    expect(p.get(2)).toEqual(pulizia);
  });

  it('a finished block drops its pause', () => {
    const o = list();
    const p = pausesAfterRemoval(o, (i) => i >= 2);
    expect([...p.keys()]).toEqual([2, 3, 4]);
    expect(p.get(2)).toEqual(pulizia);
  });
});

describe('leaveBlock', () => {
  it('an order leaves for a block of its own right after its block', () => {
    const o = [...list(), { id: 'C3' }];
    const r = leaveBlock(o, 4)!; // C2 out of [C1 C2 C3]
    expect(ids(o, r.order)).toEqual(['A1', 'A2', 'B1', 'C1', 'C3', 'C2']);
    expect(r.pauses).toEqual([null, cambio, pulizia, null, null, null]);
  });

  it('the block pause stays on the boundary — now after the order that left', () => {
    const o = list();
    const r = leaveBlock(o, 0)!; // A1 out of [A1 A2] ⏸cambio
    expect(ids(o, r.order)).toEqual(['A2', 'A1', 'B1', 'C1', 'C2']);
    // [A2] (no pause yet) [A1] ⏸cambio [B1] ⏸pulizia [C1 C2]
    expect(r.pauses).toEqual([null, cambio, pulizia, null, null]);
  });

  it('nothing for an order alone in its block or not placed yet', () => {
    const o: Order[] = [...list(), { id: 'N1', unplaced: true }];
    expect(leaveBlock(o, 2)).toBeNull();
    expect(leaveBlock(o, 5)).toBeNull();
  });
});

describe('layoutBlocks («Organizza › Disposizione»)', () => {
  it('starts from the blocks as they are', () => {
    expect(blockLists(list())).toEqual([[0, 1], [2], [3, 4]]);
  });

  it('blocks and the orders in them, in one go; the pauses stay on the boundaries', () => {
    const o = list();
    const r = layoutBlocks(o, [[4, 3], [1, 0], [2]], [])!;
    expect(ids(o, r.order)).toEqual(['C2', 'C1', 'A2', 'A1', 'B1']);
    // [C2 C1] ⏸cambio [A2 A1] ⏸pulizia [B1]
    expect(r.pauses).toEqual([null, cambio, null, pulizia, null]);
  });

  it('an order into another block: the boundary pauses stay where they are', () => {
    const o = list();
    const r = layoutBlocks(o, [[0], [1, 2], [3, 4]], [])!;
    expect(ids(o, r.order)).toEqual(['A1', 'A2', 'B1', 'C1', 'C2']);
    expect(r.pauses).toEqual([cambio, null, pulizia, null, null]);
  });

  it('a block left empty disappears with its closing pause', () => {
    const o = list();
    const r = layoutBlocks(o, [[0, 1], [], [2, 3, 4]], [])!;
    expect(ids(o, r.order)).toEqual(['A1', 'A2', 'B1', 'C1', 'C2']);
    expect(r.pauses).toEqual([null, cambio, null, null, null]);
  });

  it('new orders: into a block, or left waiting with their own pause', () => {
    const o: Order[] = [...list(), { id: 'N1', unplaced: true }, { id: 'N2', unplaced: true, ...pulizia }];
    const r = layoutBlocks(o, [[5, 0, 1], [2], [3, 4]], [6])!;
    expect(ids(o, r.order)).toEqual(['N1', 'A1', 'A2', 'B1', 'C1', 'C2', 'N2']);
    expect(r.pauses).toEqual([null, null, cambio, pulizia, null, null, pulizia]);
  });

  it('not every order once: null', () => {
    expect(layoutBlocks(list(), [[0, 1], [2], [3]], [])).toBeNull();
    expect(layoutBlocks(list(), [[0, 1], [2, 2], [3, 4]], [])).toBeNull();
    expect(layoutBlocks(list(), [[0, 1, 2], [3, 4]], [])).toBeNull();
  });

  it('orders made meanwhile, a block of a new product with its stop (bounds given)', () => {
    const o: Order[] = [...list(), { id: 'N1' }, { id: 'N2' }];
    // N1 at the end of A; N2 a new block after A: ⏸pulizia before it, A's ⏸cambio after it
    const r = layoutBlocks(o, [[0, 1, 5], [6], [2], [3, 4]], [], undefined, [pulizia, cambio, pulizia, null])!;
    expect(ids(o, r.order)).toEqual(['A1', 'A2', 'N1', 'N2', 'B1', 'C1', 'C2']);
    expect(r.pauses).toEqual([null, null, pulizia, cambio, pulizia, null, null]);
  });
});

describe('layoutMoves (what a moved order takes over)', () => {
  const o = list();
  const at = (blocks: number[][]) => blocks.map((items, home) => ({ home, items }));

  it('from the order of the block above it, else below; nothing for the ones at home', () => {
    const moves = layoutMoves(o, at([[0, 1, 3], [2], [4]]), (i) => o[i].id);
    expect([...moves]).toEqual([[3, 'A2']]);
    expect([...layoutMoves(o, at([[4, 0, 1], [2], [3]]), (i) => o[i].id)]).toEqual([[4, 'A1']]);
  });

  it('a block holding only newcomers: its first order as it was', () => {
    // B1 goes to A, C1 into B
    const moves = layoutMoves(o, at([[0, 1, 2], [3], [4]]), (i) => o[i].id);
    expect([...moves]).toEqual([[2, 'A2'], [3, 'B1']]);
  });

  it('blocks moved: by what they were, not where they are', () => {
    const moves = layoutMoves(
      o,
      [
        { home: 2, items: [3, 4, 0] },
        { home: 0, items: [1] },
        { home: 1, items: [2] },
      ],
      (i) => o[i].id,
    );
    expect([...moves]).toEqual([[0, 'C2']]);
  });

  it('orders made meanwhile are at home in the block they were made in', () => {
    const p = [...o, { id: 'N1' }, { id: 'N2' }] as Order[];
    const made = new Map([[5, 0], [6, -1]]);
    // N1 made in A stays; N2 made in a new block (-1); B1 dragged into it
    const moves = layoutMoves(
      o,
      [
        { home: 0, items: [0, 1, 5] },
        { home: -1, items: [6, 2] },
        { home: 2, items: [3, 4] },
      ],
      (i) => p[i].id,
      undefined,
      made,
    );
    expect([...moves]).toEqual([[2, 'N2']]);
    // N1 into C: it takes C's
    expect([...layoutMoves(o, [{ home: 0, items: [0, 1] }, { home: 1, items: [2] }, { home: 2, items: [3, 5, 4] }], (i) => p[i].id, undefined, made)]).toEqual([[5, 'C1']]);
  });
});

describe('blockEndInsert («+» at the end of a block)', () => {
  it('right after the last order of the block, which hands it the closing pause', () => {
    expect(blockEndInsert(list(), 0)).toEqual({ at: 2, closer: 1, pause: cambio });
    expect(blockEndInsert(list(), 1)).toEqual({ at: 3, closer: 2, pause: pulizia });
  });

  it('the last block, with no pause after it: at its end, nothing to move', () => {
    expect(blockEndInsert(list(), 2)).toEqual({ at: 5, closer: 4, pause: null });
  });

  it('no such block: null', () => {
    expect(blockEndInsert(list(), 3)).toBeNull();
    expect(blockEndInsert([], 0)).toBeNull();
  });
});
