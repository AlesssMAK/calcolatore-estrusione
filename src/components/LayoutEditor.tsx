import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import OrderNumberTag from './OrderNumberTag';
import { CheckIcon } from './ActionIcons';
import SortableItem from './SortableItem';
import MarqueeText from './MarqueeText';
import PauseChip from './PauseChip';
import type { BlockParams } from './MoveToBlockModal';
import type { FormValues } from '../formSchema';
import type { GapMode, ScheduledOrder } from '../types';
import { blockLists, layoutMoves, pauseOf, placedCount } from '../utils/blocks';
import { effectiveValue } from '../utils/inherit';
import { sizesText, type SearchableOrder } from '../utils/search';
import { sizesLine } from '../utils/sizeGroups';
import { formatShortDateTime } from '../utils/format';

/** A block here: what it was (`home`, its index when opened) and its orders. */
interface Block {
  key: string;
  home: number;
  items: number[];
}

interface Props {
  /** The orders as they were when «Organizza» opened. */
  orders: FormValues['orders'];
  gapMode?: GapMode;
  onCancel: () => void;
  /** «Applica»: the blocks by position (old indexes, in the new order; a
   *  block left empty goes with its pause), the new orders still waiting under
   *  them, and what each order now in another block takes over from it —
   *  null: nothing moved (what's `pending` kept). */
  onApply: (layout: Layout | null) => void;
  /** «+» under a block: a new order at its end, made in the form's own card
   *  (`block`: the form's block once what's moved here is applied — passed
   *  along, null when nothing was). */
  onAdd: (block: number, layout: Layout | null) => void;
  /** The orders made that way (their ids): marked «Nuovo», the last in sight. */
  made?: string[];
  /** Something done to the form from here already (an order made): «Applica»
   *  on, to keep it. */
  pending?: boolean;
  /** The completed orders (as they ran): «✓ Completati» above the blocks —
   *  folded unless `completedOpen`. */
  completed?: ScheduledOrder[];
  completedOpen?: boolean;
  onToggleCompleted?: () => void;
  /** ↩ on completed ones (their ids): back in the form, each in its block
   *  (what's moved here applied first). */
  onRestore?: (ids: string[], layout: Layout | null) => void;
  /** ✓ on an order in a block: made all — on one so marked, or brought back,
   *  taken back (what's moved here applied first). */
  onComplete?: (id: string, layout: Layout | null) => void;
  /** Marked here till «Applica»: brought back (↩, in their blocks) / to
   *  complete (✓: shown with the completed ones, still in their blocks in the
   *  form — split off once computed). */
  restored?: string[];
  done?: string[];
}

/** What «Applica» passes on. */
export type Layout = [
  blocks: number[][],
  free: number[],
  moved: Map<number, BlockParams>,
];

const FREE = 'free';
const orderId = (i: number) => `o:${i}`;
const emptyId = (key: string) => `e:${key}`;

const arrowCls =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-neutral-300 bg-white text-sm text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-neutral-300 disabled:hover:text-ink-soft';
const handleCls =
  'flex h-8 w-5 shrink-0 cursor-grab touch-none items-center justify-center text-neutral-400 transition hover:text-ink-soft active:cursor-grabbing';

/** Where a dragged order would land in another block. */
const DropLine = () => (
  <li aria-hidden className="h-0.5 rounded-full bg-brand-500" />
);

/** A block left empty: an order can still be dropped in (it then stays). */
function EmptyBlock({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <li
      ref={setNodeRef}
      className={`rounded-md border border-dashed px-2 py-2 text-xs ${
        isOver
          ? 'border-brand-500 bg-brand-50 text-ink'
          : 'border-amber-300 bg-amber-50 text-amber-900'
      }`}
    >
      {children}
    </li>
  );
}

/**
 * «Organizza › Disposizione»: where the orders stand — in the form, in the
 * results, and so in production. A block (the orders between two pauses)
 * moves whole; an order anywhere, into another block too (drag the ⠿ handle,
 * or ↑/↓ past its block's edge) — it then takes that block's parameters
 * (product, speed, cavity), shown on it. The pauses stay between the blocks;
 * a block left empty goes with its pause. The new orders wait under the
 * blocks, until put into one.
 */
export default function LayoutEditor({
  orders,
  gapMode,
  onCancel,
  onApply,
  onAdd,
  made,
  pending,
  completed = [],
  completedOpen,
  onToggleCompleted,
  onRestore,
  onComplete,
  restored,
  done,
}: Props) {
  'use no memo';
  const { t, i18n } = useTranslation();
  const placedN = placedCount(orders) || orders.length;
  const placed = orders.slice(0, placedN);
  // The blocks as they are (their boundaries' pauses stay where they are) —
  // without the orders marked ✓: those go at their block's end, out of sight.
  const [all] = useState(() => blockLists(placed, gapMode));
  const isDoneIdx = (i: number) => !!done?.includes(orders[i]?.id);
  const initial = all.map(list => list.filter(i => !isDoneIdx(i)));
  const [blocks, setBlocks] = useState<Block[]>(() =>
    initial.map((items, k) => ({ key: `b:${k}`, home: k, items }))
  );
  const [free, setFree] = useState<number[]>(() =>
    orders.map((_, i) => i).slice(placedN)
  );
  const [dropHint, setDropHint] = useState<{
    id: string;
    after: boolean;
  } | null>(null);
  const boundary = all.map(list =>
    pauseOf(placed[list[list.length - 1]], gapMode)
  );
  // A block whose orders are all marked ✓.
  const allDone = (b: Block) =>
    b.items.length === 0 && all[b.home].some(isDoneIdx);
  const multi = blocks.length > 1;
  const changed =
    blocks.some((b, k) => b.items.join() !== initial[k].join()) ||
    free.some((i, j) => i !== placedN + j);

  // What an order now in another block takes over (see layoutMoves).
  const paramsOf = (i: number): BlockParams => ({
    productName: orders[i]?.productName,
    speedMPerMin: effectiveValue(orders, i, 'speedMPerMin'),
    cavity: effectiveValue(orders, i, 'cavity'),
  });
  const moved = layoutMoves(orders, blocks, paramsOf, gapMode);
  const layout = (): Layout => [
    blocks.map(b => [...b.items, ...all[b.home].filter(isDoneIdx)]),
    free,
    moved,
  ];

  // «+» under a block (n: its number; none: the only one). What's moved here
  // goes to the form first: the new order is made in its card, at the end of
  // the block as it then stands (a block left empty is gone by then).
  const addButton = (k: number, n?: number) => (
    <button
      type="button"
      onClick={() =>
        onAdd(
          blocks.slice(0, k).filter(b => b.items.length > 0).length,
          changed ? layout() : null
        )
      }
      title={n ? t('orders.addToBlock', { n }) : t('organize.addOrder')}
      className="mt-1.5 flex h-8 w-full items-center justify-center gap-1 rounded-md border border-dashed border-brand-300 text-xs font-semibold text-brand-700 transition hover:border-brand-600 hover:bg-brand-50 sm:text-sm"
    >
      <span aria-hidden className="text-base leading-none">
        +
      </span>
      {n ? t('orders.addToBlock', { n }) : t('organize.addOrder')}
    </button>
  );

  // Back from making one: it in sight.
  const madeRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    madeRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  // Which group an id belongs to: the blocks themselves, a block (its orders,
  // or the drop spot of an empty one), or the new orders.
  const groupOf = (id: string): string | null => {
    if (id.startsWith('b:')) return 'blocks';
    if (id.startsWith('e:')) return id.slice(2);
    const i = Number(id.slice(2));
    return (
      blocks.find(b => b.items.includes(i))?.key ??
      (free.includes(i) ? FREE : null)
    );
  };
  // A block among the blocks; an order into any block — among the new ones
  // only when it's new itself.
  const canDrop = (active: string, target: string) => {
    const a = groupOf(active);
    const g = groupOf(target);
    if (!a || !g) return false;
    if (a === 'blocks' || g === 'blocks') return a === g;
    return g !== FREE || a === FREE;
  };
  const collision: CollisionDetection = args =>
    closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(c =>
        canDrop(String(args.active.id), String(c.id))
      ),
    });

  const itemsOf = (group: string) =>
    group === FREE ? free : (blocks.find(b => b.key === group)?.items ?? []);
  const setItems = (group: string, f: (items: number[]) => number[]) => {
    if (group === FREE) setFree(f);
    else
      setBlocks(cur =>
        cur.map(b => (b.key === group ? { ...b, items: f(b.items) } : b))
      );
  };
  // An order to `pos` of a group (its own or another one).
  const moveOrder = (i: number, to: string, pos: number) => {
    const from = groupOf(orderId(i));
    if (!from) return;
    if (from === to) {
      setItems(to, items => arrayMove(items, items.indexOf(i), pos));
      return;
    }
    setItems(from, items => items.filter(x => x !== i));
    setItems(to, items => [...items.slice(0, pos), i, ...items.slice(pos)]);
  };

  const isBelow = (e: DragMoveEvent | DragEndEvent) => {
    const r = e.active.rect.current.translated;
    const o = e.over?.rect;
    return !!r && !!o && r.top + r.height / 2 > o.top + o.height / 2;
  };
  // Into another group: a line where it would land.
  const onDragMove = (e: DragMoveEvent) => {
    const a = String(e.active.id);
    const o = e.over ? String(e.over.id) : null;
    const hint =
      o?.startsWith('o:') && !a.startsWith('b:') && groupOf(a) !== groupOf(o)
        ? { id: o, after: isBelow(e) }
        : null;
    setDropHint(h =>
      h?.id === hint?.id && h?.after === hint?.after ? h : hint
    );
  };
  const onDragEnd = (e: DragEndEvent) => {
    setDropHint(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const a = String(active.id);
    const o = String(over.id);
    if (!canDrop(a, o)) return;
    if (a.startsWith('b:')) {
      const keys = blocks.map(b => b.key);
      setBlocks(cur => arrayMove(cur, keys.indexOf(a), keys.indexOf(o)));
      return;
    }
    const i = Number(a.slice(2));
    const to = groupOf(o)!;
    if (o.startsWith('e:')) {
      moveOrder(i, to, 0);
      return;
    }
    const at = itemsOf(to).indexOf(Number(o.slice(2)));
    moveOrder(i, to, groupOf(a) === to ? at : at + (isBelow(e) ? 1 : 0));
  };

  // The orders' numbers as they'll be (#1 …), counted down the blocks.
  const position = new Map<number, number>();
  [...blocks.flatMap(b => b.items), ...free].forEach((i, n) =>
    position.set(i, n + 1)
  );

  const num = (n: number) => n.toLocaleString(i18n.resolvedLanguage);
  const takesText = (p: BlockParams) =>
    [
      p.productName?.trim(),
      p.speedMPerMin !== undefined && `${num(p.speedMPerMin)} m/min`,
      p.cavity !== undefined && `${t('orders.cavity')} ${num(p.cavity)}`,
    ]
      .filter(Boolean)
      .join(' · ');

  // ↑/↓ of an order: within its group, and past its edge into the block next
  // to it (a new order up into the last block).
  const stepOf = (group: string, idx: number, dir: -1 | 1) => {
    const items = itemsOf(group);
    if (items[idx + dir] !== undefined) {
      return { to: group, pos: idx + dir, block: null as number | null };
    }
    if (group === FREE) {
      return dir < 0 && blocks.length > 0
        ? {
            to: blocks[blocks.length - 1].key,
            pos: blocks[blocks.length - 1].items.length,
            block: blocks.length,
          }
        : null;
    }
    const k = blocks.findIndex(b => b.key === group) + dir;
    const next = blocks[k];
    if (!next) return null;
    return { to: next.key, pos: dir < 0 ? next.items.length : 0, block: k + 1 };
  };

  const orderRow = (i: number, group: string, idx: number) => {
    const o = orders[i];
    const sizes =
      !o.useTotalLength && o.sizes?.length ? sizesLine(o.sizes) : sizesText(o);
    const takes = moved.get(i);
    const isMade = !!made?.includes(o.id);
    const isBack = !!restored?.includes(o.id);
    // ✓: the order made all (one brought back: back with the completed ones).
    const checkTitle = t(isBack ? 'organize.unrestore' : 'orders.completeOrder');
    const check = onComplete && group !== FREE && !isMade && (
      <button
        type="button"
        onClick={() => onComplete(o.id, changed ? layout() : null)}
        aria-label={checkTitle}
        title={checkTitle}
        className={`${arrowCls} hover:border-success hover:text-success`}
      >
        <CheckIcon className="h-4 w-4" />
      </button>
    );
    const arrow = (dir: -1 | 1) => {
      const step = stepOf(group, idx, dir);
      const title = step?.block
        ? t('organize.toBlock', { n: step.block })
        : t(dir < 0 ? 'queue.moveUp' : 'queue.moveDown');
      return (
        <button
          type="button"
          onClick={() => step && moveOrder(i, step.to, step.pos)}
          disabled={!step}
          aria-label={title}
          title={title}
          className={`${arrowCls} ${
            step?.block ? 'border-dashed border-brand-300 text-brand-700' : ''
          }`}
        >
          {dir < 0 ? '↑' : '↓'}
        </button>
      );
    };
    return (
      <Fragment key={i}>
        {dropHint?.id === orderId(i) && !dropHint.after && <DropLine />}
        <SortableItem id={orderId(i)}>
          {({ setNodeRef, style, handleProps }) => (
            <li
              ref={node => {
                setNodeRef(node);
                if (isMade && o.id === made?.at(-1)) madeRef.current = node;
              }}
              style={style}
              className={`flex items-center gap-2 rounded-md border bg-white px-2 py-1.5 ${
                takes
                  ? 'border-amber-300'
                  : isMade
                    ? 'border-success'
                    : isBack
                      ? 'border-brand-300'
                      : 'border-neutral-200'
              }`}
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
                {isMade && (
                  <span className="mb-0.5 inline-block rounded bg-success/10 px-1.5 py-px text-[10px] font-semibold tracking-wide text-success uppercase">
                    {t('organize.madeBadge')}
                  </span>
                )}
                {isBack && (
                  <span className="mb-0.5 inline-block rounded bg-brand-50 px-1.5 py-px text-[10px] font-semibold tracking-wide text-brand-700 uppercase">
                    ↩ {t('organize.restoredBadge')}
                  </span>
                )}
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
                {takes && (
                  <span className="block text-[11px] leading-snug text-amber-800">
                    ↪ {t('organize.takes')} {takesText(takes) || '—'}
                  </span>
                )}
              </span>
              {check}
              {arrow(-1)}
              {arrow(1)}
            </li>
          )}
        </SortableItem>
        {dropHint?.id === orderId(i) && dropHint.after && <DropLine />}
      </Fragment>
    );
  };

  const orderList = (group: string, items: number[], empty?: ReactNode) => (
    <SortableContext
      items={items.map(orderId)}
      strategy={verticalListSortingStrategy}
    >
      <ol className="space-y-1.5">
        {items.length === 0 && empty}
        {items.map((i, idx) => orderRow(i, group, idx))}
      </ol>
    </SortableContext>
  );

  // The completed orders — the ones marked ✓ here first: each back with ↩
  // (a marked one: unmarked), or all the completed ones.
  const lang = i18n.resolvedLanguage ?? 'it';
  const marked = orders.filter(o => done?.includes(o.id));
  const listed = marked.length + completed.length;
  const doneItem = (
    o: SearchableOrder & { id: string },
    note: ReactNode,
    back: { title: string; run: () => void } | null
  ) => {
    const sizes =
      !o.useTotalLength && o.sizes?.length ? sizesLine(o.sizes) : sizesText(o);
    return (
      <li
        key={o.id}
        className="flex items-center gap-2 rounded-md border border-neutral-200 bg-white/70 px-2 py-1.5"
      >
        <span aria-hidden className="w-5 shrink-0 text-center text-success">
          ✓
        </span>
        <OrderNumberTag value={o.orderNumber} />
        <span className="min-w-0 flex-1">
          {o.productName?.trim() ? (
            <MarqueeText
              text={o.productName.trim()}
              className="text-sm font-medium text-ink-soft"
            />
          ) : (
            <span className="block text-sm text-ink-soft">—</span>
          )}
          {sizes && (
            <span className="block truncate text-[11px] text-ink-soft">
              {sizes}
            </span>
          )}
          <span className="block truncate text-[11px] text-ink-soft">
            {note}
          </span>
        </span>
        {back && (
          <button
            type="button"
            onClick={back.run}
            aria-label={back.title}
            title={back.title}
            className={arrowCls}
          >
            ↩
          </button>
        )}
      </li>
    );
  };
  const completedList = listed > 0 && (
    <div className="mb-3 rounded-lg border border-success/30 bg-success/5 p-1.5">
      <div className="flex items-center gap-2 px-0.5">
        <button
          type="button"
          onClick={onToggleCompleted}
          aria-expanded={!!completedOpen}
          className="flex h-8 min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-success uppercase"
        >
          <span aria-hidden className="w-3 shrink-0 text-center">
            {completedOpen ? '▾' : '▸'}
          </span>
          <span className="truncate">
            ✓ {t('advance.completedCount', { n: listed })}
          </span>
        </button>
        {onRestore && completed.length > 0 && (
          <button
            type="button"
            onClick={() =>
              onRestore(
                completed.map(r => r.order.id),
                changed ? layout() : null
              )
            }
            className="h-8 shrink-0 rounded-md border border-neutral-300 bg-white px-2.5 text-xs font-medium text-ink shadow-sm transition hover:border-brand-500 hover:text-brand-600"
          >
            ↩ {t('organize.restoreAll')}
          </button>
        )}
      </div>
      {completedOpen && (
        <ol className="mt-1.5 space-y-1.5">
          {marked.map(o =>
            doneItem(
              o,
              <span className="font-semibold text-success">
                {t('organize.doneBadge')}
              </span>,
              onComplete
                ? {
                    title: t('organize.undoComplete'),
                    run: () => onComplete(o.id, changed ? layout() : null),
                  }
                : null
            )
          )}
          {completed.map(r =>
            doneItem(
              r.order,
              `${t('orders.sizeEnds')} ${formatShortDateTime(r.end, lang)}`,
              onRestore
                ? {
                    title: t('advance.restoreCompleted'),
                    run: () => onRestore([r.order.id], changed ? layout() : null),
                  }
                : null
            )
          )}
        </ol>
      )}
    </div>
  );

  return (
    <>
      <p className="px-4 pt-3 text-xs text-ink-soft sm:px-5">
        {t('organize.layoutHint')}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
        {completedList}
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          onDragMove={onDragMove}
          onDragEnd={onDragEnd}
          onDragCancel={() => setDropHint(null)}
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
                          {orderList(
                            b.key,
                            b.items,
                            <EmptyBlock id={emptyId(b.key)}>
                              {allDone(b)
                                ? `✓ ${t('organize.blockDone')}`
                                : `⚠ ${t(
                                    boundary[k]
                                      ? 'orders.moveEmpties'
                                      : 'orders.moveEmptiesNoPause',
                                    { n: k + 1 }
                                  )}`}
                            </EmptyBlock>
                          )}
                          {b.items.length > 0 && addButton(k, k + 1)}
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
            blocks[0] && (
              <>
                {orderList(blocks[0].key, blocks[0].items)}
                {blocks[0].items.length > 0 && addButton(0)}
              </>
            )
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
          onClick={() => onApply(changed ? layout() : null)}
          disabled={!changed && !pending}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {t('queue.apply')}
        </button>
      </div>
    </>
  );
}
