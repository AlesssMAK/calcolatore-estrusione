import { Fragment, useMemo, useState } from 'react';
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
import type { FormValues } from '../formSchema';
import type { CalculatorMode } from '../types';
import { liveSchedule } from '../utils/liveSchedule';
import { blockIndexes, pauseOf } from '../utils/blocks';
import PauseChip from './PauseChip';
import { sizeGroupLabels } from '../utils/sizeGroups';
import {
  naturalSequence,
  resolveSequence,
  stepDone,
  stepInfo,
  type SeqStep,
} from '../utils/queue';
import MarqueeText from './MarqueeText';

interface Props {
  mode: CalculatorMode;
  /** The form as it was when «Organizza» opened. */
  values: FormValues;
  onCancel: () => void;
  /** Save the arranged sequence (the form decides whether it's still custom). */
  onApply: (seq: SeqStep[]) => void;
}

const stepKey = (s: SeqStep) => `${s.orderIdx}:${s.sizeIdx ?? '*'}`;

/**
 * «Organizza › Produzione»: every size of every order in its real production
 * order, re-arrangeable (drag the ⠿ handle, or ↑/↓). Sizes of different orders
 * may follow each other — within a block (orders between two pauses) only:
 * the pauses stay put between the blocks. In the form and results the sizes
 * stay under their order.
 */
function QueueEditor({ mode, values, onCancel, onApply }: Props) {
  'use no memo';
  const { t } = useTranslation();
  const orders = values.orders ?? [];
  const live = useMemo(() => liveSchedule(values, mode), [values, mode]);
  const [seq, setSeq] = useState<SeqStep[]>(() =>
    resolveSequence(values.settings?.queue, orders),
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  // The orders' size groups (a frame each in the card): a tag on their steps.
  const groupLabels = orders.map((o) => sizeGroupLabels(o));
  // Which block each step is in; the block's closing order carries its pause.
  const blockOf = blockIndexes(orders, values.settings?.gapMode);
  const blockOfStep = (st: SeqStep | undefined) => (st ? blockOf[st.orderIdx] : -1);
  const closerOf = (b: number) => blockOf.lastIndexOf(b);
  const keyBlock = new Map(seq.map((st) => [stepKey(st), blockOfStep(st)]));
  const collision: CollisionDetection = (args) =>
    closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (c) => keyBlock.get(String(c.id)) === keyBlock.get(String(args.active.id)),
      ),
    });

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = seq.findIndex((s) => stepKey(s) === active.id);
    const to = seq.findIndex((s) => stepKey(s) === over.id);
    if (from === -1 || to === -1 || blockOfStep(seq[from]) !== blockOfStep(seq[to])) return;
    setSeq((cur) => arrayMove(cur, from, to));
  };
  const canShift = (i: number, dir: -1 | 1) =>
    !!seq[i + dir] && blockOfStep(seq[i + dir]) === blockOfStep(seq[i]);
  const shift = (i: number, dir: -1 | 1) =>
    setSeq((cur) => (canShift(i, dir) ? arrayMove(cur, i, i + dir) : cur));

  const arrowCls =
    'flex h-8 w-8 items-center justify-center rounded-md border border-neutral-300 bg-white text-sm text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-neutral-300 disabled:hover:text-ink-soft';

  return (
    <>
        <p className="px-4 pt-3 text-xs text-ink-soft sm:px-5">{t('queue.hint')}</p>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
          <DndContext
            sensors={sensors}
            collisionDetection={collision}
            onDragEnd={onDragEnd}
          >
            <SortableContext
              items={seq.map(stepKey)}
              strategy={verticalListSortingStrategy}
            >
              <ol className="space-y-1.5">
                {seq.map((s, i) => {
                  const info = stepInfo(orders, s);
                  const done = !!live && stepDone(live, s);
                  // The block ends here → its pause, between this step and the next.
                  const b = blockOfStep(s);
                  const pauseAfter =
                    i < seq.length - 1 && blockOfStep(seq[i + 1]) !== b
                      ? pauseOf(orders[closerOf(b)], values.settings?.gapMode)
                      : null;
                  // A stop after this size goes with it, wherever it's made
                  // (as calculated) — when more work follows.
                  const order = orders[s.orderIdx];
                  const size =
                    s.sizeIdx !== null && !order?.useTotalLength
                      ? order?.sizes?.[s.sizeIdx]
                      : undefined;
                  const sizeStop =
                    size?.gapEnabled &&
                    s.sizeIdx! < (order?.sizes?.length ?? 0) - 1 &&
                    i < seq.length - 1
                      ? size
                      : null;
                  // Its group in the order card, when the order has several.
                  const group =
                    s.sizeIdx !== null && !order?.useTotalLength
                      ? groupLabels[s.orderIdx]?.[s.sizeIdx]
                      : undefined;
                  return (
                    <Fragment key={stepKey(s)}>
                      <SortableItem id={stepKey(s)}>
                        {({ setNodeRef, style, handleProps }) => (
                          <li
                            ref={setNodeRef}
                            style={style}
                            className={`flex items-center gap-2 rounded-md border px-2 py-1.5 ${
                              done
                                ? 'border-neutral-200 bg-neutral-50 opacity-60'
                                : 'border-neutral-200 bg-white'
                            }`}
                          >
                            <button
                              type="button"
                              {...handleProps}
                              aria-label={t('orders.reorder')}
                              title={t('orders.reorder')}
                              className="flex h-8 w-5 shrink-0 cursor-grab touch-none items-center justify-center text-neutral-400 transition hover:text-ink-soft active:cursor-grabbing"
                            >
                              ⠿
                            </button>
                            <span className="w-6 shrink-0 text-right text-xs font-semibold text-ink-soft">
                              {i + 1}.
                            </span>
                            <span className="shrink-0 rounded bg-brand-100 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">
                              #{info.orderNo}
                            </span>
                            <OrderNumberTag value={info.orderNumber} />
                            <span className="min-w-0 flex-1">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-ink">
                                  {info.size}
                                </span>
                                {group && (
                                  <span className="max-w-[45%] shrink-0 truncate rounded border border-neutral-200 bg-neutral-50 px-1 text-[10px] text-ink-soft">
                                    {group.title ?? t('orders.groupN', { n: group.n })}
                                  </span>
                                )}
                              </span>
                              {info.name && (
                                // A long product name scrolls.
                                <MarqueeText
                                  text={info.name}
                                  className="text-[11px] text-ink-soft"
                                />
                              )}
                            </span>
                            {done && (
                              <span
                                className="shrink-0 text-xs font-semibold text-success"
                                title={t('queue.done')}
                              >
                                ✓
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => shift(i, -1)}
                              disabled={!canShift(i, -1)}
                              aria-label={t('queue.moveUp')}
                              title={t('queue.moveUp')}
                              className={arrowCls}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              onClick={() => shift(i, 1)}
                              disabled={!canShift(i, 1)}
                              aria-label={t('queue.moveDown')}
                              title={t('queue.moveDown')}
                              className={arrowCls}
                            >
                              ↓
                            </button>
                          </li>
                        )}
                      </SortableItem>
                      {sizeStop && (
                        <PauseChip pause={sizeStop} label={t('orders.sizePause')} />
                      )}
                      {pauseAfter && <PauseChip pause={pauseAfter} />}
                    </Fragment>
                  );
                })}
              </ol>
            </SortableContext>
          </DndContext>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={() => setSeq(naturalSequence(orders))}
            className="mr-auto rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600"
          >
            ↺ {t('queue.natural')}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-ink-soft shadow-sm transition hover:border-neutral-400 hover:text-ink"
          >
            {t('queue.cancel')}
          </button>
          <button
            type="button"
            onClick={() => onApply(seq)}
            className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
          >
            {t('queue.apply')}
          </button>
        </div>
    </>
  );
}

export default QueueEditor;
