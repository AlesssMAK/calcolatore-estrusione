import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import OrderNumberTag from '../components/OrderNumberTag';
import Header from '../components/Header';
import PauseNowNote from '../components/PauseNowNote';
import LineStoppedNote from '../components/LineStoppedNote';
import { useStartChoice } from '../hooks/useStartChoice';
import ProducedEditor from '../components/ProducedEditor';
import { StatusChip } from '../components/CompanyReportModal';
import ReportFilters from '../components/ReportFilters';
import { useReportMoment } from '../hooks/useReportMoment';
import PageActions from '../components/PageActions';
import { useCatalog } from '../contexts/CatalogContext';
import { useAuth } from '../contexts/AuthContext';
import BareButton from '../components/BareButton';
import CompletedCalcCard from '../components/CompletedCalcCard';
import { CloseIcon, PauseIcon, PlayIcon } from '../components/ActionIcons';
import { bareIconSize, bareNeutral } from '../components/formStyles';
import { loadHistory } from '../lib/calcHistory';
import {
  currentSchedule,
  editableCompanyIds,
  saveCompanyPatch,
  toggleCompanyRunning,
  unpublishCompanyCalc,
} from '../lib/companyEdit';
import { fetchSharedCalc, loadCompanyCalcs, type CompanyCalc } from '../lib/sharedCalc';
import { markLaunchDone, saveProductionStart, stashCompanyOpen } from '../lib/productionView';
import { setProducedNow } from '../utils/calcMerge';
import type { CalcVersion } from '../utils/calcDiff';
import {
  endOf,
  isFinished,
  stageOf,
  stageSizes,
  weekStart,
  willBeDone,
  type ReportStage,
  type StageSize,
} from '../utils/companyReport';
import { formatDateParts, formatShortDateTime } from '../utils/format';
import MarqueeText from '../components/MarqueeText';
import ScheduleChart, { type ChartLane } from '../components/ScheduleChart';
import { chartModel } from '../utils/chartModel';

/** How often the times / counts move on, and the list is read again (ms). */
const TICK_MS = 30_000;
const REFRESH_MS = 60_000;

/**
 * Produzione: every company calc in production now, live — the order on the
 * line with when it ends, the size being made with when it ends, and (folded,
 * like "Calcolo Avanzato") every size of the order: how many, how far, when it
 * ends. Counts follow the published schedule as time passes; the list is read
 * again every minute and when the app comes back to the screen. The same calcs
 * as the Produzione list: also the ones not started yet and the suspended ones
 * (⏸ — where they stopped). It has the Report's filters: the same view at the
 * line's closing, or at a chosen day + time. Where this device may edit a
 * calc, the count of the size on the line is corrected right here, as in the
 * active-order modal, and it's paused / started again (⏸ / ▶) — taken off the
 * list (×) by its author or an admin. The calcs finished by now: a block of
 * their own at the bottom, this week's (from Monday only in Completati).
 * «Grafico» (/produzione/grafico): every calc in production on one time
 * scale, a lane each — one taken off it, an order found by its number. Also
 * from the calculator's Produzione list (under Report): its ← goes back there.
 */
export default function ProduzionePage() {
  const { t } = useTranslation();
  const { company, loading, settings } = useCatalog();
  const navigate = useNavigate();
  const { search, pathname, state } = useLocation();
  const chartOpen = pathname === '/produzione/grafico';
  // The chart opened from the calculator (its Produzione list): ← Calcolo.
  const chartFromCalc = (state as { from?: string } | null)?.from === 'calc';
  const [calcs, setCalcs] = useState<CompanyCalc[] | null>(null);
  const [now, setNow] = useState(() => new Date());
  // Now, the line's next closing, or a chosen day + time — as in the Report.
  const moment = useReportMoment(now);
  const { mode, closing, atMs } = moment;
  const live = mode === 'current';
  // Calcs whose sizes are unfolded (by id).
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  // Transient bottom notice (a count that couldn't be saved).
  const [notice, setNotice] = useState<string | null>(null);
  // Bumped when Salvati published / took off a calc: the list is read again.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => markLaunchDone(), []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!company) return;
    let cancelled = false;
    const read = () => {
      if (document.visibilityState === 'hidden') return;
      void loadCompanyCalcs(company.code).then((list) => {
        // Offline / error → keep showing the last list.
        if (cancelled || !list) return;
        // A count saved here meanwhile wins over a read started before it.
        setCalcs((cur) =>
          list.map((c) => {
            const mine = cur?.find((x) => x.id === c.id);
            return mine && mine.version > c.version ? mine : c;
          }),
        );
        setNow(new Date());
      });
    };
    read();
    const id = window.setInterval(read, REFRESH_MS);
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [company, reloadKey]);

  // At that moment: in production (on the line, the line stopped, a pause
  // between blocks), the order ending soonest first; then the ones not started
  // yet, the suspended ones and — looking ahead — the ones done by then. The
  // ones finished by now: a block of their own at the bottom — this week's
  // (from Monday they're only in Completati), the latest first.
  const { rows, doneWeek } = useMemo(() => {
    const all = calcs ?? [];
    const finished = new Set(all.filter((c) => isFinished(c.payload, now)).map((c) => c.id));
    const monday = weekStart(now).getTime();
    const doneWeek = all
      .filter((c) => finished.has(c.id) && endOf(c.payload).getTime() >= monday)
      .sort((a, b) => endOf(b.payload).getTime() - endOf(a.payload).getTime());
    if (Number.isNaN(atMs)) return { rows: [], doneWeek };
    const at = new Date(atMs);
    const rank: Record<ReportStage['status'], number> = {
      running: 0,
      stopped: 0,
      waiting: 0,
      notStarted: 1,
      suspended: 2,
      done: 3,
    };
    const time = (s: ReportStage) =>
      (s.status === 'done'
        ? s.calcEnd
        : s.status === 'notStarted'
          ? (s.stepStart ?? s.calcEnd)
          : (s.orderEnd ?? s.calcEnd)
      ).getTime();
    const rows = all
      .filter((c) => !finished.has(c.id))
      .map((calc) => ({ calc, stage: stageOf(calc.payload, at) }))
      .sort((a, b) => rank[a.stage.status] - rank[b.stage.status] || time(a.stage) - time(b.stage));
    return { rows, doneWeek };
  }, [calcs, atMs, now]);

  const editable = useMemo(
    () => editableCompanyIds(calcs ?? [], settings.savedRetentionDays),
    [calcs, settings.savedRetentionDays],
  );

  // ⏸ / ▶ where this device may edit the calc; × by its author (the edit
  // token here) or an admin of the company.
  const { companyId, isSuper } = useAuth();
  const isAdmin = isSuper || (!!company && companyId === company.id);
  // (read again with each list: the ones of it this device published)
  const owned = useMemo(() => {
    const listed = new Set((calcs ?? []).map((c) => c.id));
    return new Set(
      loadHistory(settings.savedRetentionDays).flatMap((e) =>
        e.sync?.token && listed.has(e.sync.id) ? [e.sync.id] : [],
      ),
    );
  }, [calcs, settings.savedRetentionDays]);
  // The calc whose ⏸ / ▶ / × is being saved (its buttons wait meanwhile).
  const [busyId, setBusyId] = useState<string | null>(null);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 4000);
  };
  const replaceCalc = (next: CompanyCalc) => {
    setCalcs((cur) => cur?.map((c) => (c.id === next.id ? next : c)) ?? cur);
    setNow(new Date());
  };

  // The count of a size corrected on a card: recomputed from now and written to
  // the calc itself. A calc changed since it was read shows that first — the
  // count was typed looking at the older one. True once saved.
  const saveProduced = async (
    calc: CompanyCalc,
    orderId: string,
    sizeIdx: number,
    produced: number,
  ): Promise<boolean> => {
    const latest = await fetchSharedCalc(calc.id);
    if (!latest) {
      flashNotice(t('production.saveFailed'));
      return false;
    }
    if (latest.version > calc.version) {
      replaceCalc({ ...calc, ...latest });
      flashNotice(t('production.changed'));
      return false;
    }
    let next: CalcVersion | null = null;
    try {
      next = setProducedNow(
        calc.payload,
        orderId,
        sizeIdx,
        produced,
        currentSchedule(calc.payload, settings),
      );
    } catch (err) {
      console.error('Failed to recompute company calc', calc.id, err);
      flashNotice(t('production.saveFailed'));
      return false;
    }
    if (!next) {
      // Finished in the meantime: the card moves on to what's next.
      setNow(new Date());
      flashNotice(t('production.changed'));
      return false;
    }
    const saved = await saveCompanyPatch(calc, next, settings.savedRetentionDays);
    if (!saved) {
      flashNotice(t('production.saveFailed'));
      return false;
    }
    replaceCalc(saved.calc);
    return true;
  };

  const { ask: askStart, modal: startChoiceModal } = useStartChoice();
  const toggleRunning = async (calc: CompanyCalc) => {
    // ▶ with the line off / warming up on the schedule: now, or next shift?
    const startNow = await askStart(calc.payload, settings);
    if (startNow === null) return;
    setBusyId(calc.id);
    const saved = await toggleCompanyRunning(
      calc,
      settings,
      settings.savedRetentionDays,
      startNow,
    );
    setBusyId(null);
    if (!saved) {
      flashNotice(t('production.saveFailed'));
      return;
    }
    replaceCalc(saved.calc);
  };
  const removeCalc = async (calc: CompanyCalc) => {
    if (!company) return;
    setBusyId(calc.id);
    const done = await unpublishCompanyCalc(calc, company.code, settings.savedRetentionDays);
    setBusyId(null);
    if (!done) {
      flashNotice(t('production.saveFailed'));
      return;
    }
    setCalcs((cur) => cur?.filter((c) => c.id !== calc.id) ?? cur);
  };
  const canRemove = (calc: CompanyCalc) => owned.has(calc.id) || isAdmin;

  const openInCalculator = (calc: CompanyCalc) => {
    stashCompanyOpen(calc);
    navigate(`/${search}`);
  };
  // «Grafico»: the calcs in production now (not the ones done), each as its
  // plan runs on — a suspended one where it stopped, faded.
  const chartLanes = useMemo((): ChartLane[] => {
    if (!chartOpen || !calcs) return [];
    return calcs
      .filter((c) => !isFinished(c.payload, now))
      .map((c) => {
        const p = c.payload;
        const frozen = !!p.values?.settings.frozen;
        return {
          key: c.id,
          label: p.label || '—',
          faded: frozen,
          note: frozen ? `⏸ ${t('report.status.suspended')}` : undefined,
          model: chartModel(p.result, p.completedRows ?? [], frozen ? p.result.startAt : now, {
            followPlan: true,
          }),
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [chartOpen, calcs, now, t]);
  // (the button: with a calc in production now)
  const inProduction = useMemo(
    () => (calcs ?? []).some((c) => !isFinished(c.payload, now)),
    [calcs, now],
  );
  const openChart = () => navigate(`/produzione/grafico${search}`, { state: { chart: true } });
  const closeChart = () => {
    if ((state as { chart?: boolean } | null)?.chart) navigate(-1);
    else navigate(`/produzione${search}`, { replace: true });
  };
  // A tap on the chart: the calc in the calculator — on the order tapped.
  const openFromChart = (id: string, orderId?: string) => {
    const calc = calcs?.find((c) => c.id === id);
    if (!calc) return;
    stashCompanyOpen(calc, orderId ? [orderId] : undefined);
    navigate(`/${search}`);
  };

  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="min-h-full bg-surface-alt">
      <Header title={t('production.title')} production="page" />

      {chartOpen &&
        (calcs !== null ? (
          <ScheduleChart
            lanes={chartLanes}
            label={t('chart.lines', { count: chartLanes.length })}
            backLabel={chartFromCalc ? t('chart.back') : t('production.title')}
            hint={t('chart.hintProduction')}
            now={now}
            filters
            shifts={settings.shifts}
            onBack={closeChart}
            onOpen={(id, target) => openFromChart(id, target.orderId)}
            onOpenLane={(id) => openFromChart(id)}
          />
        ) : !company && !loading ? (
          // (no company: nothing to show — its page says why)
          <Navigate to={`/produzione${search}`} replace />
        ) : (
          <p className="py-6 text-center text-sm text-ink-soft">{t('report.loading')}</p>
        ))}

      {/* Phone: room at the bottom for the pinned buttons. */}
      <main
        className={`mx-auto max-w-3xl px-3 pt-4 pb-20 sm:px-4 sm:py-8 ${chartOpen ? 'hidden' : ''}`}
      >
        {company && <ReportFilters moment={moment} className="mb-3" />}

        {!company ? (
          <div className="rounded-xl border border-dashed border-neutral-300 bg-white/50 p-5 text-center text-sm text-ink-soft">
            {loading ? (
              t('report.loading')
            ) : (
              <>
                <p>{t('production.noCompany')}</p>
                {/* No company → no switch in the header: the way out. */}
                <button
                  type="button"
                  onClick={() => {
                    saveProductionStart(false);
                    navigate(`/${search}`);
                  }}
                  className="mt-3 rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600"
                >
                  ← {t('production.toCalculator')}
                </button>
              </>
            )}
          </div>
        ) : calcs === null ? (
          <p className="py-6 text-center text-sm text-ink-soft">{t('report.loading')}</p>
        ) : (
          <>
          {rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-neutral-300 bg-white/50 p-5 text-center text-sm text-ink-soft">
            {mode === 'closing' && !closing
              ? t('report.noClosing')
              : t(live ? 'production.empty' : 'report.empty')}
          </p>
        ) : (
          <ul className="space-y-3">
            {rows.map(({ calc, stage }) => (
              <ProductionCard
                key={calc.id}
                calc={calc}
                stage={stage}
                // (a suspended one: where it stopped)
                sizes={stageSizes(
                  calc.payload,
                  stage,
                  stage.status === 'suspended' ? calc.payload.result.startAt : new Date(atMs),
                )}
                at={new Date(atMs)}
                now={now}
                live={live}
                busy={busyId === calc.id}
                onToggleRunning={
                  editable.has(calc.id) ? () => void toggleRunning(calc) : undefined
                }
                onRemove={canRemove(calc) ? () => void removeCalc(calc) : undefined}
                sizesOpen={open.has(calc.id)}
                onToggleSizes={() => toggle(calc.id)}
                onOpen={() => openInCalculator(calc)}
                // Now, not on a look ahead; where this device may edit it.
                onSaveProduced={
                  live && editable.has(calc.id)
                    ? (orderId, sizeIdx, n) => saveProduced(calc, orderId, sizeIdx, n)
                    : undefined
                }
              />
            ))}
          </ul>
        )}
          {doneWeek.length > 0 && (
            <section className="mt-6">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <h2 className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
                  {t('production.doneWeek')}
                </h2>
                <button
                  type="button"
                  onClick={() => navigate(`/completati${search}`)}
                  className="shrink-0 text-xs font-medium text-brand-700 transition hover:text-brand-800"
                >
                  {t('production.toCompleted')} ›
                </button>
              </div>
              <ul className="space-y-2">
                {doneWeek.map((calc) => (
                  <CompletedCalcCard
                    key={calc.id}
                    calc={calc}
                    onOpen={() => openInCalculator(calc)}
                    actions={
                      canRemove(calc) ? (
                        <BareButton
                          title={t('company.unpublish')}
                          onClick={() => void removeCalc(calc)}
                          disabled={busyId === calc.id}
                        x="remove"
                        >
                          <CloseIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        </BareButton>
                      ) : undefined
                    }
                  />
                ))}
              </ul>
              <p className="mt-1.5 text-[11px] text-ink-soft">{t('production.doneWeekHint')}</p>
            </section>
          )}
          </>
        )}
        {/* Its buttons at the end, as the form's (pinned while out of view). */}
        {!chartOpen && (
          <PageActions
            other="completati"
            className="mt-6"
            onPublished={() => setReloadKey((k) => k + 1)}
            onChart={inProduction ? openChart : undefined}
          />
        )}
      </main>

      {startChoiceModal}

      {notice && (
        <div
          role="alert"
          className="no-print fixed bottom-4 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md bg-ink px-4 py-2.5 text-sm font-medium text-white shadow-lg"
        >
          {notice}
        </div>
      )}
    </div>
  );
}

function ProductionCard({
  calc,
  stage,
  sizes,
  at,
  now,
  live,
  busy,
  sizesOpen,
  onToggleSizes,
  onOpen,
  onSaveProduced,
  onToggleRunning,
  onRemove,
}: {
  calc: CompanyCalc;
  stage: ReportStage;
  sizes: StageSize[];
  /** The moment shown. */
  at: Date;
  now: Date;
  /** Its ⏸ / ▶ / × is being saved. */
  busy: boolean;
  /** ⏸ / ▶: pause it / start it again. Absent: not on this device. */
  onToggleRunning?: () => void;
  /** ×: take it off the list. Absent: not on this device. */
  onRemove?: () => void;
  /** It's now ("In Corso") — what's on the line blinks. */
  live: boolean;
  sizesOpen: boolean;
  onToggleSizes: () => void;
  onOpen: () => void;
  /** Set the count of a size and recompute; resolves true once saved. Absent →
   *  the count is shown read-only. */
  onSaveProduced?: (orderId: string, sizeIdx: number, produced: number) => Promise<boolean>;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'it';
  const done = stage.status === 'done';
  // Done by a moment still ahead (a look ahead): it will be, not it is.
  const future = willBeDone(stage, now);
  const suspended = stage.status === 'suspended';
  // ⏸ / ▶ and ×: bare icons, at the top right of the size on the line (of
  // the card, when it's done by then). They don't open the calc.
  const controls = (onToggleRunning || onRemove) && (
    <span className="-my-1 -mr-1 flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
      {onToggleRunning && (
        <BareButton
          title={t(suspended ? 'company.resume' : 'company.pause')}
          onClick={onToggleRunning}
          disabled={busy}
          iconCls={bareNeutral}
          className="disabled:cursor-wait"
        >
          {suspended ? (
            <PlayIcon className={`${bareIconSize} fill-current`} />
          ) : (
            <PauseIcon className={bareIconSize} />
          )}
        </BareButton>
      )}
      {onRemove && (
        <BareButton
          title={t('company.unpublish')}
          onClick={onRemove}
          disabled={busy}
          x="remove"
          className="disabled:cursor-wait"
        >
          <CloseIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        </BareButton>
      )}
    </span>
  );
  // What a tap on the count corrects: the size on the line, as in the modal
  // (total-meters orders have no count per size). The editor belongs to that
  // size — it goes when the line moves on to the next one.
  const orderId =
    stage.orderIdx !== undefined ? calc.payload.result.rows[stage.orderIdx]?.order.id : undefined;
  const sizeIdx = stage.sizeIdx ?? 0;
  const target = onSaveProduced && orderId && stage.unit === 'pieces' ? `${orderId}/${sizeIdx}` : null;
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isEditing = target !== null && editing === target;
  const running = live && stage.status === 'running';
  const saveProduced = async (n: number) => {
    if (!onSaveProduced || !orderId) return;
    setSaving(true);
    const saved = await onSaveProduced(orderId, sizeIdx, n);
    setSaving(false);
    if (saved) setEditing(null);
  };
  const unit =
    stage.unit === 'meters'
      ? 'm'
      : t(calc.payload.mode === 'profiles' ? 'report.unitProfiles' : 'report.unitSheets');
  const multiSize = sizes.length > 1;
  const dateTime = (d: Date) => {
    const p = formatDateParts(d, lang);
    return (
      <span className="inline-flex flex-wrap justify-end gap-x-1.5">
        <span className="whitespace-nowrap">{p.date}</span>
        <span className="whitespace-nowrap">{p.time}</span>
      </span>
    );
  };

  return (
    // The whole card opens the calc (a tap beside the editor closes that first).
    // Its title is the button for the keyboard: the click comes up to here.
    <li
      onClick={() => {
        if (!isEditing) onOpen();
        else if (!saving) setEditing(null);
      }}
      title={t('production.open')}
      className="cursor-pointer rounded-xl border border-neutral-200 bg-white shadow-sm transition hover:border-brand-300"
    >
      <div className="flex items-start justify-between gap-2 px-3 pt-3 sm:px-4">
        <button
          type="button"
          className="flex min-w-0 cursor-pointer items-center gap-1 text-left font-semibold text-ink"
        >
          <MarqueeText text={calc.payload.label || '—'} />
          <span aria-hidden className="shrink-0 text-ink-soft">
            ›
          </span>
        </button>
        <span className="flex shrink-0 items-center gap-1">
          <StatusChip
            status={stage.status}
            future={future}
            label={t(future ? 'report.status.willBeDone' : `report.status.${stage.status}`)}
          />
          {done && controls}
        </span>
      </div>

      <div className="px-3 pt-1.5 pb-3 sm:px-4">
        {stage.pause && <PauseNowNote pause={stage.pause} now={at} className="mb-1.5" />}
        {stage.resumesAt && (
          <LineStoppedNote at={stage.resumesAt} now={at} className="mb-1.5" />
        )}

        {stage.orderNo !== undefined && (
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <span className="shrink-0 rounded-md bg-brand-600 px-2 py-0.5 text-xs font-semibold text-white">
              #{stage.orderNo}
            </span>
            <OrderNumberTag value={stage.orderNumber} />
            {stage.productName && (
              // A long name scrolls.
              <MarqueeText text={stage.productName} className="text-ink" />
            )}
          </span>
        )}

        {/* The size on the line: how far, and (several sizes) when it ends. */}
        {!done && (
          <div
            className={`mt-2 rounded-md border border-brand-200 bg-brand-50 p-2 text-xs ${
              running && !isEditing ? 'active-blink' : ''
            }`}
          >
            <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-ink-soft">
                {stage.sizeLength !== undefined && (
                  <>
                    {stage.sizeLength} mm{!isEditing && ' · '}
                  </>
                )}
                {!isEditing && (
                  <>
                    {target ? (
                      // Looks like the plain count; a tap opens the editor.
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditing(target);
                        }}
                        title={t('activeModal.edit')}
                        aria-label={t('activeModal.edit')}
                        className={`-my-1.5 inline-block cursor-pointer rounded px-1.5 py-1.5 text-sm font-semibold text-ink underline decoration-dotted underline-offset-4 transition hover:bg-brand-100 ${
                          running ? 'num-blink' : ''
                        }`}
                      >
                        {stage.produced ?? 0}
                      </button>
                    ) : (
                      <strong className={`text-ink ${running ? 'num-blink' : ''}`}>
                        {stage.produced ?? 0}
                      </strong>
                    )}
                    {stage.total !== undefined && <> / {stage.total}</>} {unit}
                  </>
                )}
              </span>
              {multiSize && stage.stepEnd && (
                <span className="flex items-baseline gap-1.5">
                  <span className="text-ink-soft">{t('production.sizeEnd')}</span>
                  <strong className="text-brand-700">{dateTime(stage.stepEnd)}</strong>
                </span>
              )}
            </div>
            {isEditing && (
              <dl className="mt-2">
                <ProducedEditor
                  produced={stage.produced ?? 0}
                  total={stage.total ?? 0}
                  onSave={(n) => void saveProduced(n)}
                  onCancel={() => setEditing(null)}
                  busy={saving}
                />
              </dl>
            )}
            </div>
            {controls}
            </div>
          </div>
        )}

        {multiSize && (
          <div className="pt-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSizes();
              }}
              aria-expanded={sizesOpen}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 transition hover:text-brand-800 sm:text-sm"
            >
              {sizesOpen ? '▾' : '▸'} {t('production.sizes', { n: sizes.length })}
            </button>
            {sizesOpen && (
              <ul className="mt-2 space-y-1 rounded-md border border-brand-100 bg-brand-50/40 p-1.5 text-xs sm:p-2">
                {sizes.map((s) => (
                  <li
                    key={s.idx}
                    className={`flex items-baseline justify-between gap-2 rounded px-1.5 py-1 ${
                      s.state === 'active'
                        ? `border border-brand-200 bg-brand-50 ${running ? 'active-blink' : ''}`
                        : ''
                    }`}
                  >
                    <span className="min-w-0">
                      <span
                        className={
                          s.state === 'done'
                            ? 'font-semibold text-success'
                            : s.state === 'active'
                              ? 'font-semibold text-brand-700'
                              : 'text-ink-soft'
                        }
                      >
                        {s.state === 'done' ? '✓' : '↳'} #{stage.orderNo}.{s.idx + 1}
                      </span>{' '}
                      <span className={s.state === 'done' ? 'text-ink-soft' : 'text-ink'}>
                        {s.sheets} × {s.length} mm
                      </span>
                      {s.state === 'active' && (
                        <span className="text-ink-soft">
                          {' · '}
                          <strong className={`text-ink ${running ? 'num-blink' : ''}`}>
                            {s.produced}
                          </strong>{' '}
                          / {s.sheets}
                        </span>
                      )}
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap ${
                        s.state === 'done'
                          ? 'text-success'
                          : s.state === 'active'
                            ? 'font-semibold text-brand-700'
                            : 'font-medium text-ink'
                      }`}
                    >
                      {formatShortDateTime(s.end, lang)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Finished by then (looking ahead): when it ends, as in the Report.
            (none for a suspended one: its plan stands still) */}
        {!suspended && (
        <>
        <div
          className={`flex items-baseline justify-between gap-3 ${
            done ? 'mt-1' : 'mt-2.5 border-t border-neutral-100 pt-2'
          }`}
        >
          <span className="shrink-0 text-xs tracking-wide text-ink-soft uppercase">
            {t(
              done
                ? future
                  ? 'report.willEnd'
                  : 'report.ended'
                : stage.status === 'notStarted'
                  ? 'report.starts'
                  : 'report.orderEnd',
            )}
          </span>
          <span
            className={`min-w-0 text-right text-sm font-semibold ${
              done ? 'text-success' : 'text-brand-700'
            }`}
          >
            {dateTime(
              done
                ? stage.calcEnd
                : stage.status === 'notStarted'
                  ? (stage.stepStart ?? stage.calcEnd)
                  : (stage.orderEnd ?? stage.calcEnd),
            )}
          </span>
        </div>
        {!done && (
          <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-ink-soft">
            <span className="shrink-0">{t('production.calcEnd')}</span>
            <span className="min-w-0 text-right">{dateTime(stage.calcEnd)}</span>
          </div>
        )}
        </>
        )}
      </div>
    </li>
  );
}
