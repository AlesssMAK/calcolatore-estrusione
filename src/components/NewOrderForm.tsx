import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ComboField from './ComboField';
import { useCatalog } from '../contexts/CatalogContext';
import { fmtPause } from '../lib/pauseReasons';
import type { CalculatorMode } from '../types';
import { genId } from '../utils/defaults';
import { isTouchScreen } from '../utils/liftOnFocus';
import { sameProduct } from '../utils/productChange';
import {
  draftFor,
  isNewProduct,
  numText,
  parseNum,
  type NewOrderBlock,
  type NewOrderDraft,
} from '../utils/newOrder';
import { productOptions } from '../utils/search';

const labelCls = 'mb-0.5 block truncate text-[11px] font-medium text-ink-soft sm:text-xs';
// 16px on a phone: an iPhone zooms the page on anything smaller.
const fieldCls = (bad: boolean) =>
  `h-9 w-full min-w-0 rounded-md border bg-white px-2 text-base text-ink shadow-sm focus:ring-2 focus:outline-none sm:text-sm ${
    bad
      ? 'border-danger focus:border-danger focus:ring-red-200'
      : 'border-neutral-300 focus:border-brand-600 focus:ring-brand-200'
  }`;
const errCls = 'mt-0.5 block text-[11px] text-danger sm:text-xs';

/**
 * «Organizza › Disposizione»: a new order for a block — its product, speed,
 * cavity and kind of quantity to start from, all of them to change. Another
 * product makes a block of its own right after it: the stop before it is
 * picked here (every product change stops the line).
 */
export default function NewOrderForm({
  mode,
  block,
  initial,
  productNames,
  onCancel,
  onSave,
  onRemove,
}: {
  mode: CalculatorMode;
  block: NewOrderBlock;
  /** One made before, to change. */
  initial?: NewOrderDraft;
  /** The products of the orders here (with the catalog's: the list). */
  productNames: (string | undefined)[];
  onCancel: () => void;
  onSave: (draft: NewOrderDraft) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const { products: catalog, settings } = useCatalog();
  // The catalog's products of this kind (sheets / profiles).
  const products = useMemo(() => catalog.filter(p => p.category === mode), [catalog, mode]);
  const [d, setD] = useState<NewOrderDraft>(() => initial ?? draftFor(block));
  const [tried, setTried] = useState(false);
  const isProfiles = mode === 'profiles';
  const newBlock = isNewProduct(block.params.productName, d.productName);
  const options = useMemo(
    () => productOptions([...products.map(p => p.name), ...productNames]),
    [products, productNames]
  );

  // The quantity first: the product, speed and the rest are the block's.
  const firstQty = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!isTouchScreen()) firstQty.current?.focus();
  }, []);

  const set = (patch: Partial<NewOrderDraft>) => setD(cur => ({ ...cur, ...patch }));
  // The block's product: its speed / cavity; one of the catalog: the catalog's.
  const setName = (name: string) =>
    setD(cur => {
      const next = { ...cur, productName: name };
      if (sameProduct(name, block.params.productName)) {
        next.speed = numText(block.params.speedMPerMin);
        next.cavity = numText(block.params.cavity);
        return next;
      }
      const p = products.find(x => sameProduct(x.name, name));
      if (p) {
        next.speed = numText(p.speed_m_per_min);
        if (isProfiles && p.cavity != null && p.cavity > 0) next.cavity = String(p.cavity);
      }
      return next;
    });
  const setSize = (k: number, patch: Partial<NewOrderDraft['sizes'][number]>) =>
    setD(cur => ({
      ...cur,
      sizes: cur.sizes.map((s, j) => (j === k ? { ...s, ...patch } : s)),
    }));

  // What's missing (shown once «Aggiungi» was tried).
  const positive = (v: string) => (parseNum(v) ?? 0) > 0;
  const speedBad = !positive(d.speed);
  const totalBad = d.useTotalLength && !positive(d.totalLengthM);
  const sizeBad = d.sizes.map(s => ({
    sheets: !positive(s.sheets),
    length: !positive(s.length),
  }));
  const sizesBad = !d.useTotalLength && sizeBad.some(s => s.sheets || s.length);
  const stopBad = newBlock && !d.stop;
  const bad = speedBad || totalBad || sizesBad || stopBad;
  const show = (b: boolean) => tried && b;

  const save = () => {
    setTried(true);
    if (!bad) onSave(d);
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={e => {
        // Esc: back to the list (not the whole «Organizza»).
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          onCancel();
        }
      }}
    >
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 sm:px-5">
        <h3 className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
          {initial
            ? t('organize.editNew')
            : block.n
              ? t('organize.newIn', { n: block.n })
              : t('organize.newOne')}
        </h3>

        <ComboField
          label={t('orders.productName')}
          placeholder={t('orders.productName')}
          value={d.productName}
          onChange={setName}
          options={options}
        />

        {newBlock && (
          // Another product: a block of its own, after a stop.
          <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <p className="font-medium">
              {block.n
                ? t('organize.newBlock', { n: block.n })
                : t('organize.newBlockOne')}
            </p>
            <label className="mt-1.5 block">
              <span className={labelCls}>{t('organize.newBlockStop')}</span>
              <select
                value={d.stop}
                onChange={e => set({ stop: e.target.value })}
                aria-invalid={show(stopBad) || undefined}
                className={`${fieldCls(show(stopBad))} px-2 font-medium`}
              >
                <option value="">{t('orders.productChangePick')}</option>
                {settings.pauseReasons.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.durationMin != null ? ` · ${fmtPause(r.durationMin)}` : ''}
                  </option>
                ))}
                <option value="free">{t('orders.pauseFree')}</option>
              </select>
              {show(stopBad) && (
                <span className={errCls}>{t('validation.required')}</span>
              )}
            </label>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0">
            <span className={labelCls}>{t('orders.orderNumber')}</span>
            <input
              value={d.orderNumber}
              onChange={e => set({ orderNumber: e.target.value })}
              autoComplete="off"
              className={fieldCls(false)}
            />
          </label>
          <label className="block min-w-0">
            <span className={labelCls}>{t('orders.speed')}</span>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={d.speed}
              onChange={e => set({ speed: e.target.value })}
              aria-invalid={show(speedBad) || undefined}
              className={fieldCls(show(speedBad))}
            />
            {show(speedBad) && (
              <span className={errCls}>{t('validation.enterOrderSpeed')}</span>
            )}
          </label>
          {isProfiles && (
            <label className="col-span-2 block min-w-0 sm:col-span-1">
              <span className={labelCls}>{t('orders.cavity')}</span>
              <input
                type="number"
                inputMode="numeric"
                step="1"
                min="1"
                value={d.cavity}
                onChange={e => set({ cavity: e.target.value })}
                placeholder={t('orders.cavityHint')}
                className={fieldCls(false)}
              />
            </label>
          )}
        </div>

        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={d.useTotalLength}
            onChange={e => set({ useTotalLength: e.target.checked })}
            className="h-4 w-4 accent-brand-600"
          />
          {t('orders.toggleTotalLength')}
        </label>

        {d.useTotalLength ? (
          <label className="block">
            <span className={labelCls}>{t('orders.totalLength')}</span>
            <input
              ref={firstQty}
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={d.totalLengthM}
              onChange={e => set({ totalLengthM: e.target.value })}
              aria-invalid={show(totalBad) || undefined}
              className={fieldCls(show(totalBad))}
            />
            {show(totalBad) && (
              <span className={errCls}>{t('validation.enterTotalLength')}</span>
            )}
          </label>
        ) : (
          <div className="space-y-2">
            {d.sizes.map((s, k) => (
              <div key={s.uid} className="flex items-start gap-2">
                <label className="block min-w-0 flex-1">
                  <span className={labelCls}>
                    {t(isProfiles ? 'orders.profiles' : 'orders.sheets')}
                  </span>
                  <input
                    ref={k === 0 ? firstQty : undefined}
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="0"
                    value={s.sheets}
                    onChange={e => setSize(k, { sheets: e.target.value })}
                    aria-invalid={show(sizeBad[k].sheets) || undefined}
                    className={fieldCls(show(sizeBad[k].sheets))}
                  />
                  {show(sizeBad[k].sheets) && (
                    <span className={errCls}>
                      {t(isProfiles ? 'validation.enterProfiles' : 'validation.enterSheets')}
                    </span>
                  )}
                </label>
                <label className="block min-w-0 flex-1">
                  <span className={labelCls}>
                    {t(isProfiles ? 'orders.profileLength' : 'orders.sheetLength')}
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    step="any"
                    min="0"
                    value={s.length}
                    onChange={e => setSize(k, { length: e.target.value })}
                    aria-invalid={show(sizeBad[k].length) || undefined}
                    className={fieldCls(show(sizeBad[k].length))}
                  />
                  {show(sizeBad[k].length) && (
                    <span className={errCls}>{t('validation.enterLength')}</span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setD(cur => ({ ...cur, sizes: cur.sizes.filter((_, j) => j !== k) }))
                  }
                  disabled={d.sizes.length === 1}
                  aria-label={t('orders.removeSize')}
                  title={t('orders.removeSize')}
                  className="mt-[18px] flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-neutral-300 bg-white text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-neutral-300 disabled:hover:text-ink-soft sm:mt-5"
                >
                  −
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                setD(cur => ({
                  ...cur,
                  sizes: [...cur.sizes, { sheets: '', length: '', uid: genId() }],
                }))
              }
              className="flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-dashed border-neutral-300 text-xs font-medium text-ink-soft transition hover:border-brand-500 hover:text-brand-700 sm:text-sm"
            >
              <span aria-hidden className="text-base leading-none">
                +
              </span>
              {t('orders.addSize')}
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3 sm:px-5">
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="mr-auto rounded-md border border-red-200 bg-white px-3 py-2 text-sm font-medium text-danger shadow-sm transition hover:border-danger"
          >
            {t('orders.remove')}
          </button>
        )}
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-ink-soft shadow-sm transition hover:border-neutral-400 hover:text-ink"
        >
          {t('queue.cancel')}
        </button>
        <button
          type="button"
          onClick={save}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
        >
          {initial ? t('organize.saveNew') : t('organize.addNew')}
        </button>
      </div>
    </div>
  );
}
