import { Fragment, useRef, useState, type ReactNode } from 'react';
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
import SortableItem from './SortableItem';
import MarqueeText from './MarqueeText';
import PauseChip from './PauseChip';
import NewOrderForm from './NewOrderForm';
import type { BlockParams } from './MoveToBlockModal';
import type { FormValues } from '../formSchema';
import { useCatalog } from '../contexts/CatalogContext';
import { reasonSnapshot } from '../lib/pauseReasons';
import type { CalculatorMode, GapMode } from '../types';
import {
  blockLists,
  layoutMoves,
  pauseOf,
  placedCount,
  type PauseFields,
} from '../utils/blocks';
import { makeEmptyOrder, makeEmptySize } from '../utils/defaults';
import { effectiveValue } from '../utils/inherit';
import {
  isNewProduct,
  parseNum,
  type NewOrderBlock,
  type NewOrderDraft,
} from '../utils/newOrder';
import { sizesText } from '../utils/search';
import { sizesLine } from '../utils/sizeGroups';

/** A block here: what it was (`home`, its index when opened; one made here
 *  for a new product: below 0) and its orders. */
interface Block {
  key: string;
  home: number;
  items: number[];
}

/** A pause between two blocks (by position), `id`: which one it is. */
interface Bound {
  id: string;
  pause: PauseFields | null;
}

type FormOrder = FormValues['orders'][number];

/** An order made here (its index: past the list's, in the order made). */
interface Made {
  order: FormOrder;
  /** As typed — to change it again. */
  draft: NewOrderDraft;
  /** What it makes (an order moved into its block takes it). */
  params: BlockParams;
  /** The block it's at home in (one it made: its own). */
  home: number;
  /** The block it was made for. */
  at: string;
  /** It made a block of its own (another product): the stop before it. */
  stopId?: string;
  /** Taken out again. */
  gone?: boolean;
}

interface Props {
  mode: CalculatorMode;
  /** The orders as they were when «Organizza» opened. */
  orders: FormValues['orders'];
  gapMode?: GapMode;
  onCancel: () => void;
  /** The blocks by position (indexes — of the orders, then of those made
   *  here, in `added`'s order; a block left empty goes with its pause), the
   *  new orders still waiting under them, what each order now in another
   *  block takes over from it (an order made here: what it was made with),
   *  the orders made here and the pause after each block. */
  onApply: (
    blocks: number[][],
    free: number[],
    moved: Map<number, BlockParams>,
    added: FormOrder[],
    bounds: (PauseFields | null)[]
  ) => void;
}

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
 * blocks, until put into one. «+» under a block: a new order for it (see
 * NewOrderForm) — another product makes a block of its own after it.
 */
export default function LayoutEditor({
  mode,
  orders,
  gapMode,
  onCancel,
  onApply,
}: Props) {
  'use no memo';
  const { t, i18n } = useTranslation();
  const { settings } = useCatalog();
  const placedN = placedCount(orders) || orders.length;
  const placed = orders.slice(0, placedN);
  // The blocks as they are (their boundaries' pauses stay where they are).
  const [initial] = useState(() => blockLists(placed, gapMode));
  const [blocks, setBlocks] = useState<Block[]>(() =>
    initial.map((items, k) => ({ key: `b:${k}`, home: k, items }))
  );
  const [free, setFree] = useState<number[]>(() =>
    orders.map((_, i) => i).slice(placedN)
  );
  const [bounds, setBounds] = useState<Bound[]>(() =>
    initial.map((list, k) => ({
      id: `p:${k}`,
      pause: pauseOf(placed[list[list.length - 1]], gapMode),
    }))
  );
  const [made, setMade] = useState<Made[]>([]);
  // A new order being made (for the block `at`), or one made changed.
  const [form, setForm] = useState<{ at: string; edit?: number } | null>(null);
  const newHome = useRef(0);
  const [dropHint, setDropHint] = useState<{
    id: string;
    after: boolean;
  } | null>(null);
  const multi = blocks.length > 1;
  const madeLive = made.some(m => !m.gone);
  const changed =
    madeLive ||
    blocks.length !== initial.length ||
    blocks.some((b, k) => b.items.join() !== initial[k].join()) ||
    free.some((i, j) => i !== placedN + j);

  // The orders, then those made here.
  const all = [...orders, ...made.map(m => m.order)];
  const madeOf = (i: number) =>
    i >= orders.length ? made[i - orders.length] : undefined;
  // What an order now in another block takes over (see layoutMoves).
  const paramsOf = (i: number): BlockParams =>
    madeOf(i)?.params ?? {
      productName: orders[i]?.productName,
      speedMPerMin: effectiveValue(orders, i, 'speedMPerMin'),
      cavity: effectiveValue(orders, i, 'cavity'),
    };
  const madeHomes = new Map(made.map((m, j) => [orders.length + j, m.home]));
  const moved = layoutMoves(orders, blocks, paramsOf, gapMode, madeHomes);
  const homeOf = (i: number) =>
    madeOf(i)?.home ?? initial.findIndex(list => list.includes(i));

  // What a block makes: its own orders' (the last of them — not `skip`, the
  // one being changed), else its first order's as it was.
  const blockOf = (b: Block, skip?: number): NewOrderBlock => {
    const others = b.items.filter(i => i !== skip);
    const own = others.filter(i => homeOf(i) === b.home);
    const ref = own[own.length - 1] ?? initial[b.home]?.[0] ?? others[others.length - 1];
    const params = ref !== undefined ? paramsOf(ref) : {};
    // Its product: the last one named in it (an order without one makes it too).
    const named = [...own]
      .reverse()
      .map(i => all[i]?.productName?.trim())
      .find(Boolean);
    return {
      n: blocks.length > 1 ? blocks.indexOf(b) + 1 : 0,
      params: { ...params, productName: named || params.productName },
      useTotalLength: ref !== undefined && !!all[ref]?.useTotalLength,
    };
  };

  // The stop picked for a new product's block.
  const stopPause = (stop: string): PauseFields => {
    const r = settings.pauseReasons.find(x => x.id === stop);
    return {
      gapEnabled: true,
      gapAfterMin: r?.durationMin ?? undefined,
      gapUntil: undefined,
      gapReason: r ? reasonSnapshot(r) : undefined,
    };
  };

  // The order as the form keeps it: the block's speed / cavity are inherited
  // (left empty) unless it's another product's or they were changed.
  const orderOf = (d: NewOrderDraft, b: NewOrderBlock, own: boolean, id?: string): FormOrder => {
    const base = makeEmptyOrder(mode, d.useTotalLength, d.productName.trim());
    const speed = parseNum(d.speed);
    const cavity = parseNum(d.cavity);
    return {
      ...base,
      id: id ?? base.id,
      orderNumber: d.orderNumber.trim() || undefined,
      totalLengthM: d.useTotalLength ? parseNum(d.totalLengthM) : undefined,
      sizes: d.useTotalLength
        ? base.sizes
        : d.sizes.map(s => ({
            ...makeEmptySize(),
            uid: s.uid,
            sheets: parseNum(s.sheets),
            length: parseNum(s.length),
          })),
      speedMPerMin: own || speed !== b.params.speedMPerMin ? speed : undefined,
      ...(mode === 'profiles'
        ? { cavity: own || cavity !== b.params.cavity ? cavity : undefined }
        : {}),
    } as FormOrder;
  };

  interface State {
    blocks: Block[];
    bounds: Bound[];
    made: Made[];
  }
  // An order made here out again; a block it made, left empty, goes with the
  // stop it came with.
  const without = (st: State, j: number): State => {
    const i = orders.length + j;
    const m = st.made[j];
    let blocks = st.blocks.map(b => ({ ...b, items: b.items.filter(x => x !== i) }));
    let bounds = st.bounds;
    const mine = blocks.find(b => b.home === m.home && m.stopId);
    if (mine && mine.items.length === 0) {
      blocks = blocks.filter(b => b !== mine);
      bounds = bounds.filter(x => x.id !== m.stopId);
    }
    return {
      blocks,
      bounds,
      made: st.made.map((x, k) => (k === j ? { ...x, gone: true } : x)),
    };
  };
  // A new order (or one changed: `slot`) at the end of the block `at` — or,
  // another product, in a block of its own right after it: the stop between
  // them, the block's closing pause now after it.
  const withNew = (st: State, at: string, d: NewOrderDraft, slot?: number): State => {
    const k = st.blocks.findIndex(b => b.key === at);
    const b = st.blocks[k];
    const nb = blockOf(b);
    const own = isNewProduct(nb.params.productName, d.productName);
    const j = slot ?? st.made.length;
    const i = orders.length + j;
    const order = orderOf(d, nb, own, slot !== undefined ? st.made[slot].order.id : undefined);
    const params: BlockParams = {
      productName: d.productName.trim() || undefined,
      speedMPerMin: parseNum(d.speed),
      cavity: mode === 'profiles' ? parseNum(d.cavity) : nb.params.cavity,
    };
    const put = (m: Made) =>
      slot !== undefined
        ? st.made.map((x, q) => (q === slot ? m : x))
        : [...st.made, m];
    if (!own) {
      return {
        blocks: st.blocks.map(x => (x === b ? { ...x, items: [...x.items, i] } : x)),
        bounds: st.bounds,
        made: put({ order, draft: d, params, home: b.home, at }),
      };
    }
    newHome.current += 1;
    const home = -newHome.current;
    const stopId = `s:${newHome.current}`;
    const blocks = [...st.blocks];
    blocks.splice(k + 1, 0, { key: `n:${newHome.current}`, home, items: [i] });
    const bounds = [...st.bounds];
    bounds.splice(k, 0, { id: stopId, pause: stopPause(d.stop) });
    return {
      blocks,
      bounds,
      made: put({ order, draft: d, params, home, at, stopId }),
    };
  };
  const commit = (st: State) => {
    setBlocks(st.blocks);
    setBounds(st.bounds);
    setMade(st.made);
  };
  const state = (): State => ({ blocks, bounds, made });
  // The block an order made here is for: the one it's in — or, in the block
  // it made, the one that was for.
  const madeFor = (j: number): Block | undefined => {
    const m = made[j];
    const cur = blocks.find(b => b.items.includes(orders.length + j));
    const inOwn = !!cur && !!m.stopId && cur.home === m.home;
    return (inOwn ? blocks.find(b => b.key === m.at) : cur) ?? cur;
  };
  // Made: back to the list, on it.
  const saveForm = (d: NewOrderDraft) => {
    if (!form) return;
    const j = form.edit;
    setForm(null);
    if (j === undefined) {
      commit(withNew(state(), form.at, d));
      return;
    }
    const m = made[j];
    const i = orders.length + j;
    const ref = madeFor(j);
    const cur = blocks.find(b => b.items.includes(i));
    const inOwn = !!cur && !!m.stopId && cur.home === m.home;
    const nb = ref ? blockOf(ref, i) : undefined;
    const own = !!nb && isNewProduct(nb.params.productName, d.productName);
    if (nb && own === inOwn) {
      // Where it is: just what it is (and the stop before its block).
      const params: BlockParams = {
        productName: d.productName.trim() || undefined,
        speedMPerMin: parseNum(d.speed),
        cavity: mode === 'profiles' ? parseNum(d.cavity) : nb.params.cavity,
      };
      setMade(cur =>
        cur.map((x, q) =>
          q === j ? { ...x, draft: d, params, order: orderOf(d, nb, own, x.order.id) } : x
        )
      );
      if (own && m.stopId) {
        setBounds(cur =>
          cur.map(x => (x.id === m.stopId ? { ...x, pause: stopPause(d.stop) } : x))
        );
      }
      return;
    }
    // Into a block of its own, or back into the one it was for.
    const st = without(state(), j);
    const at =
      ref && st.blocks.some(b => b.key === ref.key)
        ? ref.key
        : st.blocks[st.blocks.length - 1].key;
    commit(withNew(st, at, d, j));
  };
  const removeMade = (j: number) => {
    commit(without(state(), j));
    setForm(null);
  };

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

  // «Applica»: a block made here left empty goes with its stop; the orders
  // made here numbered after the list's, in the order made.
  const apply = () => {
    let bl = blocks;
    let bd = bounds;
    for (const b of blocks) {
      const m = made.find(x => x.home === b.home && x.stopId);
      if (b.home < 0 && b.items.length === 0 && m) {
        bl = bl.filter(x => x !== b);
        bd = bd.filter(x => x.id !== m.stopId);
      }
    }
    const live = made.filter(m => !m.gone);
    const index = new Map<number, number>();
    made.forEach((m, j) => {
      if (!m.gone) index.set(orders.length + j, orders.length + index.size);
    });
    const at = (i: number) => index.get(i) ?? i;
    const out = new Map<number, BlockParams>();
    moved.forEach((p, i) => out.set(at(i), p));
    // An order made here, at home: what it was made with (its speed / cavity
    // left to inherit stay so).
    made.forEach((m, j) => {
      const i = orders.length + j;
      if (m.gone || moved.has(i)) return;
      out.set(at(i), {
        productName: m.order.productName,
        speedMPerMin: m.order.speedMPerMin,
        cavity: m.order.cavity,
      });
    });
    onApply(
      bl.map(b => b.items.map(at)),
      free,
      out,
      live.map(m => m.order),
      bd.map(x => x.pause)
    );
  };

  if (form) {
    const m = form.edit !== undefined ? made[form.edit] : undefined;
    const b =
      (form.edit !== undefined ? madeFor(form.edit) : undefined) ??
      blocks.find(x => x.key === form.at) ??
      blocks[blocks.length - 1];
    return (
      <NewOrderForm
        // a fresh form for each one
        key={`${form.at}:${form.edit ?? 'new'}`}
        mode={mode}
        block={blockOf(b, form.edit !== undefined ? orders.length + form.edit : undefined)}
        initial={m?.draft}
        productNames={all.map(o => o?.productName)}
        onCancel={() => setForm(null)}
        onSave={saveForm}
        onRemove={form.edit !== undefined ? () => removeMade(form.edit!) : undefined}
      />
    );
  }

  // «+» under a block (n: its number; none: the only one): a new order for it.
  const addButton = (b: Block, n?: number) => (
    <button
      type="button"
      onClick={() => setForm({ at: b.key })}
      title={n ? t('orders.addToBlock', { n }) : t('organize.addOrder')}
      className="mt-1.5 flex h-8 w-full items-center justify-center gap-1 rounded-md border border-dashed border-brand-300 text-xs font-semibold text-brand-700 transition hover:border-brand-600 hover:bg-brand-50 sm:text-sm"
    >
      <span aria-hidden className="text-base leading-none">
        +
      </span>
      {n ? t('orders.addToBlock', { n }) : t('organize.addOrder')}
    </button>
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
    const o = all[i];
    const mine = madeOf(i);
    const sizes =
      !o.useTotalLength && o.sizes?.length ? sizesLine(o.sizes) : sizesText(o);
    const takes = moved.get(i);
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
              ref={setNodeRef}
              style={style}
              className={`flex items-center gap-2 rounded-md border bg-white px-2 py-1.5 ${
                takes
                  ? 'border-amber-300'
                  : mine
                    ? 'border-success/40'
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
              {(() => {
                const body = (
                  <>
                    {mine && (
                      <span className="mb-0.5 inline-block rounded bg-success/10 px-1.5 text-[10px] font-semibold text-success uppercase">
                        {t('organize.madeBadge')}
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
                  </>
                );
                // One made here: a tap changes it.
                return mine ? (
                  <button
                    type="button"
                    onClick={() =>
                      setForm({ at: mine.at, edit: i - orders.length })
                    }
                    title={t('organize.editNew')}
                    className="min-w-0 flex-1 rounded text-left transition hover:bg-brand-50"
                  >
                    {body}
                  </button>
                ) : (
                  <span className="min-w-0 flex-1">{body}</span>
                );
              })()}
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

  return (
    <>
      <p className="px-4 pt-3 text-xs text-ink-soft sm:px-5">
        {t('organize.layoutHint')}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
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
                              ⚠{' '}
                              {t(
                                bounds[k]?.pause
                                  ? 'orders.moveEmpties'
                                  : 'orders.moveEmptiesNoPause',
                                { n: k + 1 }
                              )}
                            </EmptyBlock>
                          )}
                          {addButton(b, k + 1)}
                        </li>
                      )}
                    </SortableItem>
                    {/* The boundary's pause stays here, whatever block comes. */}
                    {bounds[k]?.pause &&
                      (k < blocks.length - 1 || free.length > 0) && (
                        <PauseChip pause={bounds[k].pause!} />
                      )}
                  </Fragment>
                ))}
              </ol>
            </SortableContext>
          ) : (
            blocks[0] && (
              <>
                {orderList(blocks[0].key, blocks[0].items)}
                {addButton(blocks[0])}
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
          onClick={apply}
          disabled={!changed}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {t('queue.apply')}
        </button>
      </div>
    </>
  );
}
