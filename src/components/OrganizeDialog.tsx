import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import BareButton from './BareButton';
import { CloseIcon } from './ActionIcons';
import LayoutEditor from './LayoutEditor';
import type { BlockParams } from './MoveToBlockModal';
import QueueEditor from './QueueEditor';
import type { FormValues } from '../formSchema';
import type { CalculatorMode } from '../types';
import type { SeqStep } from '../utils/queue';

type Tab = 'layout' | 'production';

interface Props {
  mode: CalculatorMode;
  /** A custom production order is set (a dot on its tab). */
  queueSet: boolean;
  onClose: () => void;
  /** Disposizione: the blocks (old indexes, in the new order), the new
   *  orders under them, and what an order now in another block takes. */
  onApplyLayout: (
    blocks: number[][],
    free: number[],
    moved: Map<number, BlockParams>
  ) => void;
  /** Disposizione «+»: a new order at the end of the form's `block`, in
   *  the form's own card (what was moved here applied first). */
  onAddOrder: (block: number) => void;
  /** The order just made that way (its id): marked in Disposizione. */
  made?: string;
  /** Produzione: the sizes' production order. */
  onApplyQueue: (seq: SeqStep[]) => void;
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
  made,
  onApplyQueue,
}: Props) {
  const { t } = useTranslation();
  const { getValues } = useFormContext<FormValues>();
  // The form as it is when opened: both tabs work on it until «Applica».
  const [values] = useState(() => getValues());
  const [tab, setTab] = useState<Tab>('layout');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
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
        </div>

        {/* Both kept while switching (what was moved stays), one shown. */}
        <div
          className={
            tab === 'layout' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'
          }
        >
          <LayoutEditor
            orders={values.orders ?? []}
            gapMode={values.settings?.gapMode}
            onCancel={onClose}
            onApply={(blocks, free, moved) => {
              onApplyLayout(blocks, free, moved);
              onClose();
            }}
            onAdd={(block, layout) => {
              if (layout) onApplyLayout(...layout);
              onAddOrder(block);
              onClose();
            }}
            made={made}
          />
        </div>
        <div
          className={
            tab === 'production' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'
          }
        >
          <QueueEditor
            mode={mode}
            values={values}
            onCancel={onClose}
            onApply={seq => {
              onApplyQueue(seq);
              onClose();
            }}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}
