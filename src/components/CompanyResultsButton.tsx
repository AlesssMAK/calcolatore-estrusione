import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useCatalog } from '../contexts/CatalogContext';
import { useAuth } from '../contexts/AuthContext';
import { fetchCompanyCalcs, type CompanyCalc } from '../lib/sharedCalc';
import { loadHistory } from '../lib/calcHistory';
import { CloseIcon, GanttIcon, ProductionIcon, PauseIcon, PlayIcon } from './ActionIcons';
import BareButton from './BareButton';
import { bareIconSize, bareNeutral } from './formStyles';
import PauseNowNote from './PauseNowNote';
import { useMenuPlacement } from '../hooks/useMenuPlacement';
import { pauseAt } from '../utils/pauseAt';
import { isFinished, onProductionList } from '../utils/companyReport';
import {
  floatBadgeCls,
  floatBtnCls,
  floatMenuCls,
  type FloatPlacement,
} from './floatStyles';
import MarqueeText from './MarqueeText';

interface Props {
  /** Open a company-published result (parent restores it as a synced doc). */
  onOpen: (calc: CompanyCalc) => void;
  /** Remove a result from the company list (unpublish). Shown only for results
   *  this device authored (holds the edit token). */
  onDelete?: (calc: CompanyCalc) => void | Promise<void>;
  /** Bump to re-read the list (after a publish/unpublish). */
  refreshKey?: number;
  /** "Report" at the bottom of the list: production status of all results.
   *  «Grafico» under it (with a result in production): the Produzione page's
   *  chart — every one on a time scale; its ← comes back here. */
  onOpenReport?: () => void;
  /** ⏸ / ▶: pause a running result or start it again. Resolves to the updated
   *  row (null on failure). Shown where this device may edit the result. */
  onToggleRunning?: (calc: CompanyCalc) => Promise<CompanyCalc | null>;
  /** Compact icon variant for the pinned floating actions. Omit → full button. */
  placement?: FloatPlacement;
}

function formatRelative(ts: number, lang: string): string {
  const minutes = Math.round((Date.now() - ts) / 60_000);
  try {
    const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
    if (Math.abs(minutes) < 60) return rtf.format(-minutes, 'minute');
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return rtf.format(-hours, 'hour');
    return rtf.format(-Math.round(hours / 24), 'day');
  } catch {
    return new Date(ts).toLocaleString(lang);
  }
}

/** Dropdown of the calculations the active company has published to its shared
 *  list. Visible only when a company is active. Opening one restores it as a
 *  live (followed / editable) document. */
function CompanyResultsButton({
  onOpen,
  onDelete,
  refreshKey = 0,
  placement,
  onOpenReport,
  onToggleRunning,
}: Props) {
  const { t, i18n } = useTranslation();
  const { company, settings } = useCatalog();
  const { companyId, isSuper } = useAuth();
  // A logged-in admin of THIS company (or a super-admin) may remove any result.
  const isAdmin = isSuper || (!!company && companyId === company.id);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<CompanyCalc[]>([]);
  const [count, setCount] = useState(0);
  // Shared-row ids this device authored (has the edit token) → deletable here.
  const [ownedIds, setOwnedIds] = useState<Set<string>>(() => new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  // The full button's menu stays on screen: below it, or above when there's
  // no room (the pinned buttons' menus always open upward).
  const anchorRef = useRef<HTMLButtonElement>(null);
  const place = useMenuPlacement(anchorRef, open && !placement, 480, 352);
  const lang = i18n.resolvedLanguage ?? 'it';
  // The row whose ⏸ / ▶ is being saved (its button waits meanwhile).
  const [busyId, setBusyId] = useState<string | null>(null);
  const navigate = useNavigate();
  const { search } = useLocation();
  // As the Produzione page: not the ones finished before this week (they're
  // in Completati).
  const shown = (list: CompanyCalc[]) => {
    const now = new Date();
    return list.filter((c) => onProductionList(c.payload, now));
  };
  // «Grafico»: as on the Produzione page, with one still in production.
  const chartable = open && items.some((c) => !isFinished(c.payload, new Date()));
  const footBtnCls =
    'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-medium text-brand-700 transition hover:bg-brand-50 focus:outline-none focus-visible:bg-brand-50';

  // Keep the badge count fresh (also when closed) so members notice new results.
  useEffect(() => {
    if (!company) return;
    let cancelled = false;
    void fetchCompanyCalcs(company.code).then((list) => {
      if (!cancelled) setCount(shown(list).length);
    });
    return () => {
      cancelled = true;
    };
  }, [company, refreshKey]);

  useEffect(() => {
    if (!open || !company) return;
    void fetchCompanyCalcs(company.code).then((list) => {
      setItems(shown(list));
      setCount(shown(list).length);
    });
    // Which of these did this device publish (holds the token) → can unpublish.
    const owned = new Set(
      loadHistory(settings.savedRetentionDays)
        .filter((e) => e.sync?.token && e.sync?.id)
        .map((e) => e.sync!.id),
    );
    setOwnedIds(owned);
  }, [open, company, refreshKey, settings.savedRetentionDays]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!company) return null;

  return (
    <div
      ref={rootRef}
      // In the form's buttons (group/actions): full width in a column, its own
      // width once they stand in a row (data-row).
      className={
        placement === 'bar'
          ? 'contents'
          : placement === 'rail'
            ? 'relative'
            : 'relative order-3 w-full group-data-row/actions:order-0 group-data-row/actions:w-auto'
      }
    >
      {placement ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="listbox"
          aria-expanded={open}
          title={t('company.results')}
          aria-label={t('company.results')}
          className={floatBtnCls()}
        >
          <ProductionIcon />
          {count > 0 && <span className={floatBadgeCls}>{count}</span>}
        </button>
      ) : (
        <button
          ref={anchorRef}
          type="button"
          onClick={() => {
            if (!open) place.measure();
            setOpen((v) => !v);
          }}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600 group-data-row/actions:w-auto"
        >
          <ProductionIcon className="h-4 w-4" />
          <span>{t('company.results')}</span>
          {count > 0 && (
            <span className="ml-0.5 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-brand-100 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700">
              {count}
            </span>
          )}
        </button>
      )}

      {open && (
        <div
          role="listbox"
          aria-label={t('company.results')}
          className={
            placement
              ? floatMenuCls(placement)
              : `absolute right-0 z-30 ${place.up ? 'bottom-full mb-2' : 'mt-2'} w-[min(22rem,calc(100vw-1.5rem))] overflow-auto rounded-lg border border-neutral-200 bg-white p-2 shadow-lg`
          }
          style={
            placement
              ? undefined
              : { maxHeight: place.maxHeight, right: -place.shift }
          }
        >
          {/* Its name opens the Produzione page. */}
          <div className="border-b border-neutral-100 px-2 pb-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate(`/produzione${search}`);
              }}
              title={t('production.openPage')}
              className="inline-flex items-center gap-1 text-xs font-semibold tracking-wide text-ink-soft uppercase transition hover:text-brand-700"
            >
              {t('company.results')}
              <span aria-hidden>›</span>
            </button>
          </div>
          {items.length === 0 ? (
            <div className="px-2 py-3 text-sm text-ink-soft">
              {t('company.empty')}
            </div>
          ) : (
            <ul className="my-1 flex flex-col gap-0.5">
              {items.map((c) => {
                const now = Date.now();
                // A "Calcolo fisso" is a static result → never flagged.
                const inProduction =
                  !c.payload.values?.settings.frozen &&
                  c.payload.result?.startAt instanceof Date &&
                  c.payload.result?.endAt instanceof Date &&
                  c.payload.result.startAt.getTime() <= now &&
                  now < c.payload.result.endAt.getTime();
                const ts = c.updatedAt ? new Date(c.updatedAt).getTime() : now;
                const canDelete = !!onDelete && (ownedIds.has(c.id) || isAdmin);
                // ⏸ while it runs, ▶ once paused (a frozen result) — where this
                // device may edit it. A finished run has nothing to pause.
                const paused = !!c.payload.values?.settings.frozen;
                const finished =
                  c.payload.result?.endAt instanceof Date &&
                  c.payload.result.endAt.getTime() <= now;
                const canToggle =
                  !!onToggleRunning &&
                  (ownedIds.has(c.id) || c.isEditable) &&
                  (paused || !finished);
                // A pause between blocks running now (its block may already be
                // among the completed orders).
                const pauseNow = paused
                  ? null
                  : pauseAt(
                      [...(c.payload.completedRows ?? []), ...(c.payload.result?.rows ?? [])],
                      new Date(now),
                      c.payload.result?.hold,
                    );
                return (
                  <li
                    key={c.id}
                    className="flex items-center gap-1 rounded-md hover:bg-brand-50"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => {
                        onOpen(c);
                        setOpen(false);
                      }}
                      className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md px-2 py-2 text-left transition"
                    >
                      <span className="flex w-full items-center gap-1.5">
                        {inProduction && !pauseNow && (
                          <span
                            className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500"
                            aria-hidden
                          />
                        )}
                        <MarqueeText
                          text={c.payload.label || '—'}
                          className="text-sm font-medium text-ink"
                        />
                        {c.isEditable && (
                          <span
                            className="shrink-0 rounded bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700"
                            title={t('company.editable')}
                          >
                            ✎
                          </span>
                        )}
                      </span>
                      {pauseNow && <PauseNowNote pause={pauseNow} now={new Date(now)} />}
                      <span className="text-[11px] text-ink-soft">
                        {formatRelative(ts, lang)}
                      </span>
                    </button>
                    {canToggle && (
                      <BareButton
                        disabled={busyId === c.id}
                        onClick={() => {
                          setBusyId(c.id);
                          void onToggleRunning!(c)
                            .then((updated) => {
                              if (updated) {
                                setItems((cur) =>
                                  cur.map((x) => (x.id === c.id ? updated : x)),
                                );
                              }
                            })
                            .finally(() => setBusyId(null));
                        }}
                        title={t(paused ? 'company.resume' : 'company.pause')}
                        iconCls={bareNeutral}
                        className="last:mr-1 disabled:cursor-wait"
                      >
                        {paused ? (
                          <PlayIcon className={`${bareIconSize} fill-current`} />
                        ) : (
                          <PauseIcon className={bareIconSize} />
                        )}
                      </BareButton>
                    )}
                    {canDelete && (
                      <BareButton
                        onClick={() => {
                          void Promise.resolve(onDelete!(c)).then(() => {
                            setItems((cur) => cur.filter((x) => x.id !== c.id));
                            setCount((n) => Math.max(0, n - 1));
                          });
                        }}
                        title={t('company.unpublish')}
                        x="remove"
                        className="mr-1"
                      >
                        <CloseIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                      </BareButton>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {(onOpenReport || chartable) && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-neutral-100 pt-1">
              {onOpenReport && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenReport();
                  }}
                  className={footBtnCls}
                >
                  <span aria-hidden className="w-5 text-center">📊</span>
                  <span>{t('report.open')}</span>
                </button>
              )}
              {chartable && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    navigate(`/produzione/grafico${search}`, {
                      state: { chart: true, from: 'calc' },
                    });
                  }}
                  className={footBtnCls}
                >
                  <span aria-hidden className="flex w-5 justify-center">
                    <GanttIcon className="h-4 w-4" />
                  </span>
                  <span>{t('chart.open')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default CompanyResultsButton;
