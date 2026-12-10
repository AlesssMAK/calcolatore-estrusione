import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import BareButton from './BareButton';
import { CloseIcon } from './ActionIcons';
import LayoutEditor, { type Layout } from './LayoutEditor';
import QueueEditor from './QueueEditor';
import type { FormValues } from '../formSchema';
import type { CalculatorMode, ScheduledOrder } from '../types';
import type { SeqStep } from '../utils/queue';

type Tab = 'layout' | 'production';

interface Props {
  mode: CalculatorMode;
  /** A custom production order is set (a dot on its tab). */
  queueSet: boolean;
  /** Closed without «Applica»: what was done to the form from here (an
   *  order made) is taken back. */
  onClose: () => void;
  /** Disposizione «Applica» (closes it): the blocks (old indexes, in the new
   *  order), the new orders under them, and what an order now in another
   *  block takes — null: nothing moved (only orders made). */
  onApplyLayout: (layout: Layout | null) => void;
  /** Disposizione «+»: a new order at the end of the form's `block` (what
   *  was moved here, `layout`, applied first) — its card then shown here
   *  (`newOrder`). */
  onAddOrder: (block: number, layout: Layout | null) => void;
  /** The order being made: its card (the form's own), its block's number
   *  (none: the only one). */
  newOrder?: { block?: number; card: ReactNode } | null;
  /** Back to the list with it / without it (taken back). */
  onNewDone: () => void;
  onNewCancel: () => void;
  /** The orders made that way (their ids): marked in Disposizione. */
  made?: string[];
  /** Something done to the form from here already: «Applica» keeps it. */
  pending?: boolean;
  /** Produzione «Applica» (closes it): the sizes' production order. */
  onApplyQueue: (seq: SeqStep[]) => void;
  /** Disposizione: the completed orders (↩ back), ✓ on the others — see
   *  LayoutEditor. */
  completed?: ScheduledOrder[];
  completedOpen?: boolean;
  onToggleCompleted?: () => void;
  onRestore?: (ids: string[], layout: Layout | null) => void;
  onComplete?: (id: string, layout: Layout | null) => void;
  restored?: string[];
  done?: string[];
}

const tabCls = (on: boolean) =>
  on
    ? 'flex-1 rounded-md bg-brand-600 px-2 py-1.5 text-sm font-semibold text-white transition'
    : 'flex-1 rounded-md px-2 py-1.5 text-sm font-medium text-ink-soft transition hover:bg-neutral-100';

/**
 * «Organizza» (the header of «Ordini in Coda»): two ways to arrange the
 * orders. Disposizione — where they stand in the form and the results (and
 * so in production); Produzione — only the order the sizes are made in, an
 * exception to the list (a size of another order made sooner). Each tab
 * applies on its own.
 */
export default function OrganizeDialog({
  mode,
  queueSet,
  onClose,
  onApplyLayout,
  onAddOrder,
  newOrder,
  onNewDone,
  onNewCancel,
  made,
  pending,
  onApplyQueue,
  completed,
  completedOpen,
  onToggleCompleted,
  onRestore,
  onComplete,
  restored,
  done,
}: Props) {
  const { t } = useTranslation();
  const { getValues } = useFormContext<FormValues>();
  // The form as it is when opened: both tabs work on it until «Applica».
  const [values] = useState(() => getValues());
  const [tab, setTab] = useState<Tab>('layout');

  // Esc on the order being made: back to the list, with it.
  const editingRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    editingRef.current = newOrder ? onNewDone : null;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // (one a list in the card closes itself is not this)
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (editingRef.current) editingRef.current();
      else onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('organize.title')}
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="relative flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-neutral-200 bg-white shadow-xl"
      >
        <div className="border-b border-neutral-100 px-4 pt-4 pb-3 sm:px-5">
          <BareButton
            onClick={onClose}
            title={t('actions.close')}
            iconCls="text-ink-soft group-hover/ib:text-ink group-focus-visible/ib:text-ink"
            className="absolute top-2 right-2"
          >
            <CloseIcon className="h-4.5 w-4.5 sm:h-5 sm:w-5" />
          </BareButton>
          <h2 className="pr-8 text-base font-semibold text-ink">
            {t('organize.title')}
          </h2>
          {newOrder ? (
            <p className="mt-1 text-xs font-semibold tracking-wide text-ink-soft uppercase">
              {newOrder.block
                ? t('organize.newIn', { n: newOrder.block })
                : t('organize.newOne')}
            </p>
          ) : (
          <div
            role="tablist"
            aria-label={t('organize.title')}
            className="mt-2 flex gap-0.5 rounded-lg border border-neutral-200 bg-white p-0.5"
          >
            {(['layout', 'production'] as const).map(k => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={tabCls(tab === k)}
              >
                {t(`organize.tabs.${k}`)}
                {k === 'production' && queueSet && (
                  <span
                    aria-label={t('queue.active')}
                    title={t('queue.active')}
                    className={`ml-1.5 inline-block h-2 w-2 rounded-full align-middle ${
                      tab === k ? 'bg-white' : 'bg-amber-500'
                    }`}
                  />
                )}
              </button>
            ))}
          </div>
          )}
        </div>

        {newOrder && (
          // The order being made, in its own card (the form's).
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
              {newOrder.card}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3 sm:px-5">
              <button
                type="button"
                onClick={onNewCancel}
                className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-ink-soft shadow-sm transition hover:border-neutral-400 hover:text-ink"
              >
                {t('queue.cancel')}
              </button>
              <button
                type="button"
                onClick={onNewDone}
                className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
              >
                {t('organize.addNew')}
              </button>
            </div>
          </div>
        )}

        {/* Both kept while switching (what was moved stays), one shown. */}
        <div
          className={
            tab === 'layout' && !newOrder ? 'flex min-h-0 flex-1 flex-col' : 'hidden'
          }
        >
          <LayoutEditor
            orders={values.orders ?? []}
            gapMode={values.settings?.gapMode}
            onCancel={onClose}
            onApply={onApplyLayout}
            onAdd={onAddOrder}
            made={made}
            pending={pending}
            completed={completed}
            completedOpen={completedOpen}
            onToggleCompleted={onToggleCompleted}
            onRestore={onRestore}
            onComplete={onComplete}
            restored={restored}
            done={done}
          />
        </div>
        <div
          className={
            tab === 'production' && !newOrder ? 'flex min-h-0 flex-1 flex-col' : 'hidden'
          }
        >
          <QueueEditor
            mode={mode}
            values={values}
            onCancel={onClose}
            onApply={onApplyQueue}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}
