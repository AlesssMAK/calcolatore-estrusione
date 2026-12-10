import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import BareButton from './BareButton';
import { CloseIcon, MinusIcon, PlusIcon } from './ActionIcons';
import {
  filledRows,
  palletPlan,
  planLabel,
  planRows,
  rowsTotal,
  type PalletRow,
} from '../utils/palletPlan';

/** What a size's pallets are made of (see OrderSize / utils/palletPlan). */
export interface PalletSetupValue {
  /** Its own «Lastre per Bancale» (none: the previous size's, if any). */
  rate?: number;
  sheetsPerRow?: number;
  /** The order's composition — none: worked out (Automatico). */
  palletRows?: PalletRow[];
}

const inputCls =
  'h-9 w-full min-w-0 rounded-md border border-neutral-300 bg-white px-2 text-sm text-ink shadow-sm transition focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none';
const labelCls =
  'block text-[10px] leading-tight font-medium tracking-wide text-ink-soft uppercase';
const num = (v: string) => {
  const n = Math.floor(Number(v));
  return v.trim() !== '' && n > 0 ? n : undefined;
};

/**
 * A size's pallets, by hand (a hold on Calcolo Avanzato's 📦): «Lastre per
 * Bancale», «Lastre per Fila» (2: the extra sheets go on in pairs) and the
 * way they're made up — worked out (full pallets, the extra on the first
 * ones) or as the order has them («3 × 52 + 3 × 50») — with what comes of it.
 */
export default function PalletModal({
  sizeNo,
  sheets,
  value,
  inheritedRate,
  inheritedPerRow,
  onApply,
  onClose,
}: {
  /** The size's number in its order (1…) — the title. */
  sizeNo: number;
  /** The size's sheets. */
  sheets?: number;
  value: PalletSetupValue;
  /** The previous size's «Lastre per Bancale», «Lastre per Fila» — in force
   *  while the size has none of its own. */
  inheritedRate?: number;
  inheritedPerRow: number;
  onApply: (v: PalletSetupValue) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [rate, setRate] = useState(value.rate ? String(value.rate) : '');
  const [perRow, setPerRow] = useState(value.sheetsPerRow ?? inheritedPerRow);
  const [byOrder, setByOrder] = useState(filledRows(value.palletRows).length > 0);
  const [rows, setRows] = useState<{ pallets: string; sheets: string }[]>(() =>
    filledRows(value.palletRows).map((r) => ({
      pallets: String(r.pallets),
      sheets: String(r.sheets),
    })),
  );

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

  const rateNow = num(rate) ?? inheritedRate;
  const asRows: PalletRow[] = rows.map((r) => ({
    pallets: num(r.pallets),
    sheets: num(r.sheets),
  }));
  const auto = palletPlan(sheets, rateNow, perRow);
  const plan = palletPlan(sheets, rateNow, perRow, byOrder ? asRows : undefined);
  const sum = rowsTotal(asRows);
  const total = sheets ?? 0;

  // «Come da Ordine»: it starts from what's worked out now.
  const pickOrder = () => {
    setByOrder(true);
    if (filledRows(asRows).length === 0) {
      setRows(
        (auto ? planRows(auto) : [{ pallets: 1, sheets: total }]).map((r) => ({
          pallets: String(r.pallets),
          sheets: String(r.sheets || ''),
        })),
      );
    }
  };
  const setRow = (i: number, key: 'pallets' | 'sheets', v: string) =>
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, [key]: v } : r)));

  const apply = () => {
    const own = filledRows(asRows);
    onApply({
      rate: num(rate),
      sheetsPerRow: perRow,
      palletRows: byOrder && own.length > 0 ? own : undefined,
    });
  };

  const choice = (on: boolean, label: string, hint: string, pick: () => void) => (
    <button
      type="button"
      onClick={pick}
      aria-pressed={on}
      className={`flex-1 rounded-md border px-3 py-2 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-200 ${
        on
          ? 'border-brand-600 bg-brand-50'
          : 'border-neutral-300 bg-white hover:border-brand-400'
      }`}
    >
      <span className={`block text-sm font-semibold ${on ? 'text-brand-700' : 'text-ink'}`}>
        {label}
      </span>
      <span className="mt-0.5 block text-[11px] leading-snug text-ink-soft">{hint}</span>
    </button>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('orders.advanced.palletsTitle', { n: sizeNo })}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-md flex-col rounded-xl border border-neutral-200 bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-2 px-4 pt-4 pb-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink">
              {t('orders.advanced.palletsTitle', { n: sizeNo })}
            </h2>
            {total > 0 && (
              <p className="mt-0.5 text-sm text-ink-soft">
                {total} {t('orders.advanced.sheetsCol').toLowerCase()}
              </p>
            )}
          </div>
          <BareButton
            onClick={onClose}
            title={t('orders.advanced.cancel')}
            x="close"
            className="-mt-1 -mr-1"
          >
            <CloseIcon className="h-4.5 w-4.5 sm:h-5 sm:w-5" />
          </BareButton>
        </div>

        <div className="min-h-0 space-y-4 overflow-y-auto px-4 pb-4 sm:px-5">
          <div className="grid grid-cols-2 gap-3">
            <label className="min-w-0">
              <span className={labelCls}>{t('orders.advanced.sheetsPerPallet')}</span>
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={rate}
                placeholder={inheritedRate ? String(inheritedRate) : undefined}
                onChange={(e) => setRate(e.target.value)}
                className={`mt-1 ${inputCls}`}
              />
            </label>
            {/* (the order's composition: as written, rows or not) */}
            <div
              className={`min-w-0 transition ${byOrder ? 'pointer-events-none opacity-40' : ''}`}
              title={t('orders.advanced.sheetsPerRowHint')}
            >
              <span className={labelCls}>{t('orders.advanced.sheetsPerRow')}</span>
              <div className="mt-1 flex h-9 rounded-md border border-neutral-300 bg-white p-0.5 shadow-sm">
                {[1, 2].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={perRow === n}
                    onClick={() => setPerRow(n)}
                    className={`flex-1 rounded text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-200 ${
                      perRow === n
                        ? 'bg-brand-600 text-white'
                        : 'text-ink-soft hover:text-brand-700'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            {choice(
              !byOrder,
              t('orders.advanced.planAuto'),
              t('orders.advanced.planAutoHint'),
              () => setByOrder(false),
            )}
            {choice(
              byOrder,
              t('orders.advanced.planOrder'),
              t('orders.advanced.planOrderHint'),
              pickOrder,
            )}
          </div>

          {byOrder && (
            <div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1.5">
                <span className={labelCls}>{t('orders.advanced.palletsCol')}</span>
                <span />
                <span className={labelCls}>{t('orders.advanced.sheetsCol')}</span>
                <span />
                <span />
                {rows.map((r, i) => (
                  <RowFields
                    key={i}
                    row={r}
                    onChange={(key, v) => setRow(i, key, v)}
                    onRemove={() => setRows((rs) => rs.filter((_, k) => k !== i))}
                    onAdd={() =>
                      setRows((rs) => [
                        ...rs.slice(0, i + 1),
                        { pallets: '', sheets: '' },
                        ...rs.slice(i + 1),
                      ])
                    }
                    removeDisabled={rows.length <= 1}
                    t={t}
                  />
                ))}
              </div>
              {total > 0 && sum > 0 && (
                <p
                  className={`mt-2 text-xs ${
                    sum === total ? 'text-success' : 'text-amber-700'
                  }`}
                >
                  {sum === total ? '✓ ' : ''}
                  {t('orders.advanced.planSum', { sum, total })}
                  {sum < total &&
                    ` — ${t('orders.advanced.planShort', {
                      n: total - sum,
                      rate: rateNow ?? filledRows(asRows).at(-1)?.sheets,
                    })}`}
                  {sum > total &&
                    ` — ${t('orders.advanced.planOver', { n: sum - total })}`}
                </p>
              )}
            </div>
          )}

          <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2">
            <span className={labelCls}>{t('orders.advanced.planResult')}</span>
            {plan ? (
              <p className="mt-0.5 text-sm text-ink">
                <span className="font-semibold">
                  {plan.length} {t('results.pallet.many')}
                </span>
                {' · '}
                {planLabel(plan)}
              </p>
            ) : (
              <p className="mt-0.5 text-sm text-ink-soft">
                {t('orders.advanced.planNeedRate')}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-neutral-100 px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-ink-soft shadow-sm transition hover:border-neutral-400 hover:text-ink"
          >
            {t('orders.advanced.cancel')}
          </button>
          <button
            type="button"
            onClick={apply}
            className="rounded-md border border-brand-600 bg-brand-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
          >
            {t('orders.advanced.apply')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function RowFields({
  row,
  onChange,
  onRemove,
  onAdd,
  removeDisabled,
  t,
}: {
  row: { pallets: string; sheets: string };
  onChange: (key: 'pallets' | 'sheets', v: string) => void;
  onRemove: () => void;
  onAdd: () => void;
  removeDisabled: boolean;
  t: ReturnType<typeof useTranslation>['t'];
}) {
  const field = (key: 'pallets' | 'sheets', label: string) => (
    <input
      type="number"
      min="1"
      step="1"
      inputMode="numeric"
      aria-label={label}
      value={row[key]}
      onChange={(e) => onChange(key, e.target.value)}
      className={inputCls}
    />
  );
  return (
    <>
      {field('pallets', t('orders.advanced.palletsCol'))}
      <span className="text-sm text-ink-soft">×</span>
      {field('sheets', t('orders.advanced.sheetsCol'))}
      <BareButton
        title={t('orders.removeSize')}
        onClick={onRemove}
        disabled={removeDisabled}
        iconCls="text-ink-soft group-hover/ib:text-danger group-focus-visible/ib:text-danger"
      >
        <MinusIcon className="h-4 w-4" />
      </BareButton>
      <BareButton
        title={t('orders.addSize')}
        onClick={onAdd}
        iconCls="text-brand-700 group-hover/ib:text-brand-800 group-focus-visible/ib:text-brand-800"
      >
        <PlusIcon className="h-4 w-4" />
      </BareButton>
    </>
  );
}
