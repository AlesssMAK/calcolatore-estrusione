import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import OrderNumberTag from './OrderNumberTag';
import SortableItem from './SortableItem';
import MarqueeText from './MarqueeText';
import PauseChip from './PauseChip';
import type { FormValues } from '../formSchema';
import type { GapMode } from '../types';
import { blockLists, pauseOf, placedCount } from '../utils/blocks';
import { sizesText } from '../utils/search';

/** A group of orders moved together here: a block, or the new ones. */
interface Group {
  key: string;
  items: number[];
}

interface Props {
  /** The orders as they were when «Organizza» opened. */
  orders: FormValues['orders'];
  gapMode?: GapMode;
  onCancel: () => void;
  /** The blocks (old indexes, in the new order) and the new orders under them. */
  onApply: (blocks: number[][], free: number[]) => void;
}

const FREE = 'free';
const orderId = (i: number) => `o:${i}`;

const arrowCls =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-neutral-300 bg-white text-sm text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-neutral-300 disabled:hover:text-ink-soft';
const handleCls =
  'flex h-8 w-5 shrink-0 cursor-grab touch-none items-center justify-center text-neutral-400 transition hover:text-ink-soft active:cursor-grabbing';

/**
 * «Organizza › Disposizione»: where the orders stand — in the form, in the
 * results, and so in production. A block (the orders between two pauses)
 * moves whole, an order within its block (drag the ⠿ handle, or ↑/↓); the
 * pauses stay between the blocks. The new orders, under the blocks, among
 * themselves. Into another block an order still goes in the form (it takes
 * that block's parameters, asked first).
 */
export default function LayoutEditor({
  orders,
  gapMode,
  onCancel,
  onApply,
}: Props) {
  'use no memo';
  const { t } = useTranslation();
  const placedN = placedCount(orders) || orders.length;
  const placed = orders.slice(0, placedN);
  // The blocks as they are (their boundaries' pauses stay where they are).
  const [initial] = useState(() => blockLists(placed, gapMode));
  const [blocks, setBlocks] = useState<Group[]>(() =>
    initial.map((items, k) => ({ key: `b:${k}`, items }))
  );
  const [free, setFree] = useState<number[]>(() =>
    orders.map((_, i) => i).slice(placedN)
  );
  const boundary = initial.map(list =>
    pauseOf(placed[list[list.length - 1]], gapMode)
  );
  const multi = blocks.length > 1;
  const changed =
    blocks.some((b, k) => b.items.join() !== initial[k].join()) ||
    free.some((i, j) => i !== placedN + j);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  // Which group an id belongs to: a block's own key, or its orders.
  const groupOf = (id: string): string | null => {
    if (id.startsWith('b:')) return 'blocks';
    const i = Number(id.slice(2));
    return (
      blocks.find(b => b.items.includes(i))?.key ??
      (free.includes(i) ? FREE : null)
    );
  };
  // A block among the blocks; an order within its own group.
  const collision: CollisionDetection = args =>
    closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        c => groupOf(String(c.id)) === groupOf(String(args.active.id))
      ),
    });

  const moveInGroup = (group: string, from: number, to: number) => {
    if (group === FREE) {
      setFree(cur => arrayMove(cur, from, to));
      return;
    }
    setBlocks(cur =>
      cur.map(b =>
        b.key === group ? { ...b, items: arrayMove(b.items, from, to) } : b
      )
    );
  };
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const a = String(active.id);
    const o = String(over.id);
    const group = groupOf(a);
    if (!group || group !== groupOf(o)) return;
    if (group === 'blocks') {
      const keys = blocks.map(b => b.key);
      setBlocks(cur => arrayMove(cur, keys.indexOf(a), keys.indexOf(o)));
      return;
    }
    const items =
      group === FREE ? free : blocks.find(b => b.key === group)!.items;
    moveInGroup(
      group,
      items.indexOf(Number(a.slice(2))),
      items.indexOf(Number(o.slice(2)))
    );
  };

  // The orders' numbers as they'll be (#1 …), counted down the blocks.
  const position = new Map<number, number>();
  [...blocks.flatMap(b => b.items), ...free].forEach((i, n) =>
    position.set(i, n + 1)
  );

  const orderRow = (i: number, group: string, idx: number, count: number) => {
    const o = orders[i];
    const sizes = sizesText(o);
    return (
      <SortableItem key={i} id={orderId(i)}>
        {({ setNodeRef, style, handleProps }) => (
          <li
            ref={setNodeRef}
            style={style}
            className="flex items-center gap-2 rounded-md border border-neutral-200 bg-white px-2 py-1.5"
          >
            <button
              type="button"
              {...handleProps}
              aria-label={t('orders.reorder')}
              title={t('orders.reorder')}
              className={handleCls}
            >
              ⠿
            </button>
            <span className="shrink-0 rounded bg-brand-100 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">
              #{position.get(i)}
            </span>
            <OrderNumberTag value={o.orderNumber} />
            <span className="min-w-0 flex-1">
              {o.productName?.trim() ? (
                <MarqueeText
                  text={o.productName.trim()}
                  className="text-sm font-medium text-ink"
                />
              ) : (
                <span className="block text-sm text-ink-soft">—</span>
              )}
              {sizes && (
                <span className="block truncate text-[11px] text-ink-soft">
                  {sizes}
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => moveInGroup(group, idx, idx - 1)}
              disabled={idx === 0}
              aria-label={t('queue.moveUp')}
              title={t('queue.moveUp')}
              className={arrowCls}
            >
              ↑
            </button>
            <button
              type="button"
              onClick={() => moveInGroup(group, idx, idx + 1)}
              disabled={idx === count - 1}
              aria-label={t('queue.moveDown')}
              title={t('queue.moveDown')}
              className={arrowCls}
            >
              ↓
            </button>
          </li>
        )}
      </SortableItem>
    );
  };

  const orderList = (group: string, items: number[]) => (
    <SortableContext
      items={items.map(orderId)}
      strategy={verticalListSortingStrategy}
    >
      <ol className="space-y-1.5">
        {items.map((i, idx) => orderRow(i, group, idx, items.length))}
      </ol>
    </SortableContext>
  );

  return (
    <>
      <p className="px-4 pt-3 text-xs text-ink-soft sm:px-5">
        {t('organize.layoutHint')}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          onDragEnd={onDragEnd}
        >
          {multi ? (
            <SortableContext
              items={blocks.map(b => b.key)}
              strategy={verticalListSortingStrategy}
            >
              <ol className="space-y-1.5">
                {blocks.map((b, k) => (
                  <Fragment key={b.key}>
                    <SortableItem id={b.key}>
                      {({ setNodeRef, style, handleProps }) => (
                        <li
                          ref={setNodeRef}
                          style={style}
                          className="rounded-lg border border-neutral-300 bg-neutral-50 p-1.5"
                        >
                          <div className="mb-1.5 flex items-center gap-2 px-0.5">
                            <button
                              type="button"
                              {...handleProps}
                              aria-label={t('orders.moveBlock')}
                              title={t('orders.moveBlock')}
                              className={handleCls}
                            >
                              ⠿
                            </button>
                            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink-soft uppercase">
                              {t('orders.block', { n: k + 1 })}
                              <span className="font-normal normal-case">
                                {' · '}
                                {t('orders.blockOrders', {
                                  count: b.items.length,
                                })}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setBlocks(cur => arrayMove(cur, k, k - 1))
                              }
                              disabled={k === 0}
                              aria-label={t('organize.blockUp')}
                              title={t('organize.blockUp')}
                              className={arrowCls}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setBlocks(cur => arrayMove(cur, k, k + 1))
                              }
                              disabled={k === blocks.length - 1}
                              aria-label={t('organize.blockDown')}
                              title={t('organize.blockDown')}
                              className={arrowCls}
                            >
                              ↓
                            </button>
                          </div>
                          {orderList(b.key, b.items)}
                        </li>
                      )}
                    </SortableItem>
                    {/* The boundary's pause stays here, whatever block comes. */}
                    {boundary[k] &&
                      (k < blocks.length - 1 || free.length > 0) && (
                        <PauseChip pause={boundary[k]!} />
                      )}
                  </Fragment>
                ))}
              </ol>
            </SortableContext>
          ) : (
            blocks[0] && orderList(blocks[0].key, blocks[0].items)
          )}

          {free.length > 0 && (
            <div className="mt-3">
              <p className="mb-1.5 text-xs font-semibold text-ink-soft uppercase">
                {t('orders.freeZone')}
              </p>
              {orderList(FREE, free)}
            </div>
          )}
        </DndContext>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3 sm:px-5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-ink-soft shadow-sm transition hover:border-neutral-400 hover:text-ink"
        >
          {t('queue.cancel')}
        </button>
        <button
          type="button"
          onClick={() =>
            onApply(
              blocks.map(b => b.items),
              free
            )
          }
          disabled={!changed}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {t('queue.apply')}
        </button>
      </div>
    </>
  );
}
