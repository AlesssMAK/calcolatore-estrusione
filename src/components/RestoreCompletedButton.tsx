import { useTranslation } from 'react-i18next';

interface Props {
  count: number;
  /** Opens «Organizza» on the completed orders (each back with ↩, or all). */
  onOpen: () => void;
}

/** Over the results while completed orders are set aside: how many, and
 *  «↩ Ripristina» to bring some back. */
function RestoreCompletedButton({ count, onOpen }: Props) {
  const { t } = useTranslation();
  return (
    <div className="no-print mb-3 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
      <span>✓ {t('advance.completedCount', { n: count })}</span>
      <button
        type="button"
        onClick={onOpen}
        className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2.5 py-1 font-medium text-ink shadow-sm transition hover:border-brand-500 hover:text-brand-600"
      >
        ↩ {t('advance.restoreCompleted')}
      </button>
    </div>
  );
}

export default RestoreCompletedButton;
