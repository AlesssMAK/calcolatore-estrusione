import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import Header from './components/Header';
import { ProductionIcon } from './components/ActionIcons';
import Tabs from './components/Tabs';
import SearchDialog, { type PlanSource } from './components/SearchDialog';
import ScheduleChart from './components/ScheduleChart';
import { chartModel, type ChartTarget } from './utils/chartModel';
import CalculatorForm from './components/CalculatorForm';
import ResultsPanel from './components/ResultsPanel';
import AdvanceBanner from './components/AdvanceBanner';
import RestoreCompletedButton from './components/RestoreCompletedButton';
import CompanyReportModal from './components/CompanyReportModal';
import CompareModal from './components/CompareModal';
import type { CalcDiff, CalcVersion } from './utils/calcDiff';
import { settleDiffs, type DiffSide } from './utils/calcMerge';
import { flashJump, revealJump } from './utils/tapToJump';
import { activeStep, resultNow } from './utils/formTiming';
import { restamp, startMovedLater, unstart, type Restamped } from './utils/restamp';
import { completedTotals } from './utils/completedTotals';
import {
  ScheduleResultContext,
  TrackedResultContext,
} from './contexts/trackedResult';
import ErrorBoundary from './components/ErrorBoundary';
import TailRoom from './components/TailRoom';
import ActiveOrderModal, {
  type ActiveModalInfo,
} from './components/ActiveOrderModal';
import { formatDateParts, formatShortDateTime } from './utils/format';
import { pauseAt } from './utils/pauseAt';
import { CatalogProvider, useCatalog } from './contexts/CatalogContext';
import { AuthProvider } from './contexts/AuthContext';
import AdminLoginPage from './pages/AdminLoginPage';
import AdminResetPage from './pages/AdminResetPage';
import AdminPage from './pages/AdminPage';
import PiramidePage from './pages/PiramidePage';
import MarcaturaPage from './pages/MarcaturaPage';
import type {
  CalculatorMode,
  FormMountState,
  ScheduledOrder,
  ScheduleResult,
  ScheduleSnapshot,
} from './types';
import type { FormValues } from './formSchema';
import {
  deriveLabel,
  isOriginal,
  isViewOnly,
  loadHistory,
  removeCalculation,
  restoreBeforeProduction,
  saveCalculation,
  updateBeforeProduction,
  updateProduction,
  updateSyncMeta,
  type ProductionSnapshot,
  type SavedCalculation,
  type SyncMeta,
} from './lib/calcHistory';
import {
  currentSchedule,
  toggleCompanyRunning as toggleCompanyRunningIn,
  unpublishCompanyCalc,
} from './lib/companyEdit';
import { checkProduction, productionStatus } from './lib/productionCheck';
import {
  payloadOf,
  versionOf as asVersion,
  publishSaved,
  pushSavedToShared,
  toggleSavedTracking,
  type SharedPush,
} from './lib/savedEdit';
import {
  buildAdvancedCalc,
  type AdvancedCalc,
} from './utils/advance';
import { buildEmptyDefaults, makeEmptyOrder } from './utils/defaults';
import { popOrderImport } from './lib/orderImport';
import { popOpenSaved, takePiramidePending } from './lib/piramidePending';
import { launchOnProduction, takeCompanyOpen } from './lib/productionView';
import ProduzionePage from './pages/ProduzionePage';
import CompletatiPage from './pages/CompletatiPage';
import { applyPiramideToOrder } from './utils/piramideApply';
import { loadDraft, clearDraft } from './lib/formDraft';
import { isSupabaseConfigured } from './lib/supabase';
import { RESET_PATH } from './lib/authUrl';
import { CONFIRM_PATH, REGISTER_PATH } from './lib/signup';
import AdminRegisterPage from './pages/AdminRegisterPage';
import AdminConfirmPage from './pages/AdminConfirmPage';
import { useStartChoice } from './hooks/useStartChoice';
import {
  fetchSharedCalc,
  loadCompanyCalcs,
  updateSharedCalc,
  type SharedPayload,
  type CompanyCalc,
} from './lib/sharedCalc';

/** How often a synced calc on screen asks whether it changed elsewhere (as
 *  the Produzione page reads its list). */
const PULL_MS = 60_000;

/** A field being typed in (a pull mustn't reopen the form under it). */
const isTyping = (el: Element | null) =>
  el instanceof HTMLInputElement ||
  el instanceof HTMLTextAreaElement ||
  el instanceof HTMLSelectElement ||
  (el instanceof HTMLElement && el.isContentEditable);

// The order + size currently in production ("active"): the not-yet-done step
// (a size, or a whole single-size order) that runs first in time — the form
// order normally, the custom queue's when one is set. Returns null when
// everything is finished. Drives the active-order modal and the form collapse.
function computeActive(
  result: ScheduleResult,
  lang: string,
  // Already-completed orders: a pause after the last of them may be running.
  completed: ScheduledOrder[] = [],
): { info: ActiveModalInfo; orderIdx: number; sizeIdx: number } | null {
  const rows = result.rows ?? [];
  const isProfiles = result.mode === 'profiles';
  const pick = activeStep(result);
  if (pick) {
    const i = pick.row;
    const row = rows[i];
    const sizes = row.sizeDetails;
    let sizeIdx = 0;
    let length: number | undefined;
    let produced = 0;
    let total = 0;
    // Its pallets / packages, as the results have them (a rate known).
    let perUnit: ActiveModalInfo['perUnit'];
    if (sizes && sizes.length > 0) {
      sizeIdx = pick.size;
      const sd = sizes[sizeIdx];
      length = sd.length;
      total = sd.sheets;
      produced = isProfiles
        ? (sd.producedProfiles ?? 0)
        : (sd.producedSheetsAtSize ?? 0);
      if (sd.timePerUnitMin !== undefined && sd.totalUnits !== undefined) {
        perUnit = {
          mode: result.mode,
          start: sd.start,
          end: sd.end,
          timePerUnitMin: sd.timePerUnitMin,
          totalUnits: sd.totalUnits,
          unitSheets: sd.unitSheets,
          producedMinutes: sd.productionMinutes - sd.remainingMinutes,
          windows: row.segments,
          produced: (isProfiles ? sd.producedPackages : sd.producedPalletsAtSize) ?? 0,
        };
      }
    } else {
      // Single-size order: the count/length live on the order's sizes, and the
      // row only carries produced counts when some are done (else 0).
      const os = row.order?.sizes?.[0];
      length = os?.length;
      total =
        os?.sheets ??
        (isProfiles ? (row.totalProfiles ?? 0) : (row.totalSheets ?? 0));
      produced = isProfiles
        ? (row.producedProfiles ?? 0)
        : (row.producedSheets ?? 0);
      if (row.timePerUnitMin !== undefined && row.totalUnits !== undefined) {
        perUnit = {
          mode: result.mode,
          start: row.start,
          end: row.end,
          timePerUnitMin: row.timePerUnitMin,
          totalUnits: row.totalUnits,
          unitSheets: row.unitSheets,
          producedMinutes: row.productionMinutes - row.remainingMinutes,
          windows: row.segments,
          produced: (isProfiles ? row.producedPackages : row.producedPallets) ?? 0,
        };
      }
    }
    // Multi-size: when this size ends, then the sizes still to come (in the
    // order they run) and when each ends.
    const multi = sizes && sizes.length > 1;
    // When it goes on the line (what's left of it).
    const begin = multi ? sizes[sizeIdx].start : row.start;
    const otherSizes = multi
      ? sizes
          .map((sd, j) => ({ sd, j }))
          .filter(({ sd, j }) => j !== sizeIdx && sd.remainingMinutes >= 0.5)
          .sort((a, b) => a.sd.start.getTime() - b.sd.start.getTime())
          .map(({ sd }) => ({
            label: `${sd.sheets} × ${sd.length} mm`,
            end: formatShortDateTime(sd.end, lang),
          }))
      : [];
    return {
      info: {
        orderNo: i + 1,
        orderNumber: row.order?.orderNumber?.trim() || undefined,
        productName: row.order?.productName?.trim() || undefined,
        sizeLabel: length ? `${length} mm` : '—',
        produced,
        total,
        sizeEnd: multi ? formatDateParts(sizes[sizeIdx].end, lang) : undefined,
        otherSizes,
        orderMinutes: row.remainingMinutes,
        orderEnd: formatDateParts(row.end, lang),
        pause: pauseAt([...completed, ...rows], new Date(), result.hold) ?? undefined,
        startsAt: begin.getTime() > resultNow(result)
          ? { ...formatDateParts(begin, lang), again: produced > 0 || row.productionMinutes - row.remainingMinutes >= 0.5 }
          : undefined,
        perUnit,
      },
      orderIdx: i,
      sizeIdx,
    };
  }
  return null;
}

function CalculatorApp() {
  const { t, i18n } = useTranslation();
  const { settings, company } = useCatalog();
  const location = useLocation();
  const navigate = useNavigate();
  // «Grafico» (/grafico): the calc on a time scale, over the form — which
  // stays as it is underneath (hidden), to come back to.
  const chartOpen = location.pathname === '/grafico';
  // ▶ on a paused calc while the line is off / warming up: now or next shift?
  const { ask: askStart, modal: startChoiceModal } = useStartChoice();
  // The company's name rides along in the address (the install's name on
  // Android, public/pwa-boot.js); the company itself comes with the device's
  // code (lib/companyCode).
  const piramideHref = company
    ? `/piramide?company=${encodeURIComponent(company.slug)}`
    : '/piramide';
  const marcaturaHref = company
    ? `/marcatura?company=${encodeURIComponent(company.slug)}`
    : '/marcatura';
  const [selectedMode, setSelectedMode] = useState<CalculatorMode>('sheets');
  // A company can restrict to a single mode; otherwise the user's tab wins.
  // Derived (not state) so it stays in sync with settings without an effect.
  const mode: CalculatorMode =
    settings.modes === 'both' ? selectedMode : settings.modes;
  const [result, setResult] = useState<ScheduleResult | null>(null);
  const [formKey, setFormKey] = useState(0);
  // When a saved calc is restored, the form remounts pre-filled with these
  // inputs; cleared on reset / tab change so the next mount is empty.
  const [restoredValues, setRestoredValues] = useState<FormValues | undefined>(
    undefined,
  );
  // What the next form mount carries: 'saved' — a saved / viewed calc or a
  // clean form; 'unsaved' — work not saved yet (a draft, a Piramide import,
  // completed orders brought back), kept as a draft until "Calcola";
  // 'recompute' — a change applied for the user (a Piramide result for the
  // order it came from, "Annulla Piramide") that's recomputed + saved at once.
  const [mountState, setMountState] = useState<FormMountState>('saved');
  // The saved entry currently on screen + its "as of now" view (null when the
  // calc can't be advanced). Drives the advance/original banner + toggle.
  const [restoredEntry, setRestoredEntry] = useState<SavedCalculation | null>(
    null,
  );
  const [advancedCalc, setAdvancedCalc] = useState<AdvancedCalc | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  // Orders already completed as of "now" — shown (done) in the result but kept
  // out of the form. Prepended to the displayed result; restorable to the form.
  const [completedRows, setCompletedRows] = useState<ScheduledOrder[]>([]);
  // Id of the saved entry the current form is bound to (restored or just
  // saved). Submitting updates this slot in place instead of duplicating.
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Bumped after each successful save so the dropdown re-reads history.
  const [savedRefreshKey, setSavedRefreshKey] = useState(0);
  // Set to the error message when advancing a restored calc to "now" throws —
  // the saved result is shown as-is instead, and the note surfaces the actual
  // message (so the cause is visible even on a phone with no console).
  const [restoreAdvanceError, setRestoreAdvanceError] = useState<string | null>(
    null,
  );
  // True while viewing a calc opened from Salvati / a shared link (production
  // tracking) — gates the per-order / per-size "✓ Completa" buttons. A fresh
  // calc keeps it false.
  const [fromSaved, setFromSaved] = useState(false);
  // Live-sync binding of the currently displayed calc (null = not synced). Set
  // when the calc is shared/synced or when a synced entry is restored; drives
  // pushing edits to the shared document.
  const [syncMeta, setSyncMeta] = useState<SyncMeta | null>(null);
  // Active-order modal shown once when a saved calc is opened (which size is in
  // production, how much is done, ETA). Null = hidden.
  const [activeModal, setActiveModal] = useState<{
    info: ActiveModalInfo;
    orderIdx: number;
    sizeIdx: number;
  } | null>(null);
  // Which order+size is in production while viewing a saved calc — drives the
  // form collapse (inactive orders shown as summaries, only the active size
  // expanded). Null = no collapse (fresh calc, or everything finished).
  const [activeLoc, setActiveLoc] = useState<{
    orderIdx: number;
    sizeIdx: number;
  } | null>(null);
  // The displayed result is a "Calcolo fisso": a static result, not tracked as
  // in production → no active modal / collapse, and the blinking is off.
  const [viewFrozen, setViewFrozen] = useState(false);
  // "Report" of the company's results (opened from the Produzione list).
  const [reportOpen, setReportOpen] = useState(false);
  // Bumped whenever an original's Produzione snapshot / listing changes, so the
  // banner's "Confronta · N" / "non più in Produzione" follow.
  const [productionRev, setProductionRev] = useState(0);
  // Set by the modal's Calcola: the recompute keeps the modal open.
  const keepModalRef = useRef(false);
  // Transient notice for company-publish feedback (e.g. limit reached).
  const [companyNotice, setCompanyNotice] = useState<string | null>(null);
  // The form registers its "mark fully produced" handler here, so the results
  // panel (a sibling of the form) can trigger completion too.
  // The form also registers "set a size's produced count" for the modal.
  const setProducedRef = useRef<
    ((orderIdx: number, sizeIdx: number, produced: number) => void) | null
  >(null);
  const completeRef = useRef<
    ((orderId: string, sizeIdx?: number) => void) | null
  >(null);
  // The form's «Organizza», opened on the completed orders.
  const organizeRef = useRef<(() => void) | null>(null);
  // The synced calc on screen as this device last had it in step with the
  // shared document (opened, pulled, written): what it changed since is what
  // a write carries over a newer version (pushSavedToShared).
  const syncBaseRef = useRef<CalcVersion | null>(null);
  // The calc on screen — a write answered after it changed follows nothing.
  const editingIdRef = useRef(editingId);
  useEffect(() => {
    editingIdRef.current = editingId;
  }, [editingId]);
  // Whether the form holds changes not saved yet (a pull waits for them).
  const formHasEditsRef = useRef<(() => boolean) | null>(null);
  // The progress the tracked calc's form was given (opened / last computed)
  // and the calc it came from: a later "Calcola" takes where it stands by
  // then for what wasn't changed by hand (see freshen).
  const stampRef = useRef<{ got: FormValues; source: SavedCalculation } | null>(null);

  // Prepend already-completed orders (shown as done) to a result for display.
  const withCompleted = (
    r: ScheduleResult,
    completed: ScheduledOrder[],
  ): ScheduleResult => {
    if (completed.length === 0) return r;
    const rows = [...completed, ...r.rows];
    // Every order done: its summary is what the calc took.
    const done = r.rows.length === 0 ? completedTotals(completed) : null;
    // (its stops then read off the orders: `r` had none of them)
    return done ? { ...r, rows, ...done, stops: undefined } : { ...r, rows };
  };

  const scrollToTop = () => {
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  };

  // The results sit under the form: "Calcola" and the pinned "Risultati"
  // scroll down to them.
  const openResults = () => {
    window.requestAnimationFrame(() => {
      document
        .getElementById('results')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };
  // An order's card in the form and its result jump to each other (a tap).
  // To the form: once its cards are open (a tracked calc collapses them).
  const jumpToFormRef = useRef<string[] | null>(null);
  // The orders to open in the form (collapsed in a tracked calc).
  const [revealOrder, setRevealOrder] = useState<{
    ids: string[];
    n: number;
  } | null>(null);
  const openResultFor = result
    ? (orderId: string) =>
        result.rows.some((r) => r.order.id === orderId)
          ? () => {
              // (a frame later: a window over the page closes first)
              window.requestAnimationFrame(() =>
                revealJump(`[data-result-order="${CSS.escape(orderId)}"]`),
              );
            }
          : undefined
    : undefined;
  const openOrdersInForm = (ids: string[]) => {
    setRevealOrder((r) => ({ ids, n: (r?.n ?? 0) + 1 }));
    jumpToFormRef.current = ids;
  };
  const openOrderInForm = (orderId: string) => openOrdersInForm([orderId]);
  // An order's card in the results — a completed one too (its block opens).
  const [revealResult, setRevealResult] = useState<{ id: string; n: number } | null>(
    null,
  );
  const jumpToResultRef = useRef<string | null>(null);
  const openResultCard = (orderId: string) => {
    setRevealResult((r) => ({ id: orderId, n: (r?.n ?? 0) + 1 }));
    jumpToResultRef.current = orderId;
  };
  useLayoutEffect(() => {
    const id = jumpToResultRef.current;
    jumpToResultRef.current = null;
    if (id) revealJump(`[data-result-card="${CSS.escape(id)}"]`);
  }, [revealResult]);

  // «Cerca» (the row of Lastre / Profili): this calc's orders as the form has
  // them now (and its name, for the «Filtri»), and the company's Produzione —
  // each order found with its plan (the result's, at its now: as the form
  // shows it).
  const getFormValuesRef = useRef<(() => FormValues) | null>(null);
  const [search, setSearch] = useState<{
    label: string;
    orders: FormValues['orders'];
    completed: ScheduledOrder['order'][];
    plan?: PlanSource;
  } | null>(null);
  const openSearch = () => {
    const values = getFormValuesRef.current?.();
    setSearch({
      label:
        values?.settings?.productName?.trim() ||
        (result ? deriveLabel(result) : ''),
      orders: values?.orders ?? [],
      completed: completedRows.map((r) => r.order),
      plan: result
        ? { result, completed: completedRows, at: new Date(resultNow(result)) }
        : undefined,
    });
  };
  // A calc found in Produzione opens (no window over it), then straight on its
  // orders that matched: in the form, or — made already — in the results
  // (two frames: after its own scroll to the top).
  const revealAfterOpen = (ids: string[]) => {
    if (ids.length === 0) return;
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        const inForm = new Set(
          (getFormValuesRef.current?.().orders ?? []).map((o) => o.id),
        );
        const form = ids.filter((id) => inForm.has(id));
        if (form.length > 0) openOrdersInForm(form);
        else openResultCard(ids[0]);
      }),
    );
  };
  useLayoutEffect(() => {
    const ids = jumpToFormRef.current;
    jumpToFormRef.current = null;
    if (ids?.length) {
      revealJump(ids.map((id) => `[data-order-card="${CSS.escape(id)}"]`).join(', '));
    }
  }, [revealOrder]);

  // «Grafico»: opened from the results; back where the page was — or, from a
  // tap on it, on what was tapped in the form.
  const afterChartRef = useRef<(() => void) | null>(null);
  const openChart = () => {
    const y = window.scrollY;
    afterChartRef.current = () => window.scrollTo({ top: y });
    // The way back puts the page where it says (not the browser: it would
    // undo a jump to what was tapped).
    window.history.scrollRestoration = 'manual';
    navigate(`/grafico${location.search}`, { state: { chart: true } });
  };
  const closeChart = (then?: () => void) => {
    if (then) afterChartRef.current = then;
    if ((location.state as { chart?: boolean } | null)?.chart) navigate(-1);
    else navigate(`/${location.search}`, { replace: true });
  };
  // (the browser's ← too)
  useLayoutEffect(() => {
    if (chartOpen) return;
    const then = afterChartRef.current;
    afterChartRef.current = null;
    if (!then) return;
    then();
    window.history.scrollRestoration = 'auto';
  }, [chartOpen]);
  // (its now: the result's, as the form shows it)
  const chartOfResult = useMemo(
    () =>
      chartOpen && result
        ? chartModel(result, completedRows, new Date(resultNow(result)))
        : null,
    [chartOpen, result, completedRows],
  );
  // An order, a size or a pause of the chart: it in the form (its card
  // opened); a completed order: its result.
  const openFromChart = (target: ChartTarget) =>
    closeChart(() => {
      const { orderId, formIdx } = target;
      if (formIdx == null) {
        openResultCard(orderId);
        return;
      }
      if (target.kind === 'order') {
        openOrderInForm(orderId);
        return;
      }
      const size = target.sizeIdx != null ? `#size-${formIdx}-${target.sizeIdx}` : null;
      const pause =
        target.kind === 'pause'
          ? `[data-pause-card="${formIdx}${target.sizeIdx != null ? `-${target.sizeIdx}` : ''}"]`
          : null;
      if (size) openOrdersInForm([orderId]);
      // (after the card opens and comes on screen)
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => {
          if (!(pause && revealJump(pause)) && !(size && revealJump(size))) {
            openOrderInForm(orderId);
          }
        }),
      );
    });

  const clearRestored = () => {
    setRestoredEntry(null);
    setAdvancedCalc(null);
    setShowOriginal(false);
    setRestoreAdvanceError(null);
  };

  const onModeChange = (next: CalculatorMode) => {
    if (next === mode) return;
    clearDraft(); // the form starts clean in the other mode
    setSelectedMode(next);
    setResult(null);
    setRestoredValues(undefined);
    setMountState('saved');
    setEditingId(undefined);
    setCompletedRows([]);
    setFromSaved(false);
    setSyncMeta(null);
    setActiveModal(null);
    setActiveLoc(null);
    setViewFrozen(false);
    clearRestored();
    stampRef.current = null;
    setFormKey((k) => k + 1);
  };

  const onReset = () => {
    clearDraft(); // "Nuovo calcolo" → drop the crash-safety draft too
    setResult(null);
    setRestoredValues(undefined);
    setMountState('saved');
    setEditingId(undefined);
    setCompletedRows([]);
    setFromSaved(false);
    setSyncMeta(null);
    setActiveModal(null);
    setActiveLoc(null);
    setViewFrozen(false);
    clearRestored();
    stampRef.current = null;
    setFormKey((k) => k + 1);
  };

  // Build the shareable payload for a set of values/result/completed rows,
  // carrying the effective schedule snapshot (from the bound saved entry) so a
  // recipient can advance it to "now".
  const buildPayload = (
    r: ScheduleResult,
    values: FormValues,
    completed: ScheduledOrder[],
    /** The schedule the result was computed on (else the bound entry's). */
    computedOn?: ScheduleSnapshot,
  ): SharedPayload => {
    const snapshot =
      computedOn ??
      (editingId
        ? loadHistory(settings.savedRetentionDays).find((e) => e.id === editingId)
            ?.snapshot
        : undefined);
    return {
      v: 1,
      mode,
      values,
      result: r,
      completedRows: completed.length > 0 ? completed : undefined,
      label: deriveLabel(r),
      snapshot,
    };
  };

  // A submit from the form ("Calcola"). keepCompleted is true when the tracked
  // calc already has completed orders (recompute of a saved calc keeps them),
  // false for a fresh calc. Orders fully produced this submit arrive in
  // `newlyCompleted` — they leave the form (it remounts without them) and join
  // the completed rows shown in the results. Either way it clears the
  // advance/original banner (it's a new result now).
  const onFormResult = (
    r: ScheduleResult,
    values: FormValues,
    keepCompleted?: boolean,
    newlyCompleted: ScheduledOrder[] = [],
    computedOn?: ScheduleSnapshot,
    /** The progress was brought up to now: the form shows it (remounts). */
    restamped = false,
    /** Completed orders back in the form (the start moved to later). */
    undone?: ReadonlySet<string>,
  ) => {
    clearRestored();
    const frozen = !!values.settings.frozen;
    const prior = keepCompleted ? completedRows.filter((r) => !undone?.has(r.order.id)) : [];
    const allCompleted = [...prior, ...newlyCompleted];
    stampRef.current =
      fromSaved && !frozen
        ? {
            got: values,
            source: {
              id: editingId ?? 'form',
              ts: 0,
              label: '',
              result: r,
              values,
              snapshot: computedOn,
              completedRows: allCompleted.length > 0 ? allCompleted : undefined,
            },
          }
        : null;
    setViewFrozen(frozen);
    // While tracking a saved calc, move the collapse to the new active order /
    // size (e.g. after "✓ Completa" the done size folds and the next one opens).
    // `r` holds only the still-active orders → indices match the form. A fixed
    // calc isn't tracked → no collapse.
    const nextActive =
      fromSaved && !frozen
        ? computeActive(r, i18n.resolvedLanguage ?? 'it', allCompleted)
        : null;
    // Recomputed from the active-order modal → it stays open on the new state
    // (the next size / order once this one is done); otherwise it closes.
    setActiveModal(keepModalRef.current ? nextActive : null);
    keepModalRef.current = false;
    setActiveLoc(
      nextActive
        ? { orderIdx: nextActive.orderIdx, sizeIdx: nextActive.sizeIdx }
        : null,
    );
    if (newlyCompleted.length > 0 || (undone?.size ?? 0) > 0) {
      setCompletedRows((prev) => [
        ...(keepCompleted ? prev.filter((r) => !undone?.has(r.order.id)) : []),
        ...newlyCompleted,
      ]);
    } else if (!keepCompleted) {
      setCompletedRows([]);
    }
    // Orders were split off / the progress brought up to now → remount the
    // form with what was computed (just saved by the submit → no draft).
    if (newlyCompleted.length > 0 || restamped) {
      setRestoredValues(values);
      setMountState('saved');
      setFormKey((k) => k + 1);
    }
    setResult(r);
    // Push edits to the live shared document if this calc is synced — except
    // the author's original: it changes only here until "Invia a Produzione".
    if (syncMeta && !isOriginal(syncMeta)) {
      pushToShared(
        syncMeta,
        buildPayload(r, values, allCompleted, computedOn),
        editingId,
        true,
      );
    }
  };

  // Record the Produzione version an original is compared against (and let
  // the banner recount).
  const noteProduction = (id: string, snapshot: ProductionSnapshot) => {
    updateProduction(id, snapshot, settings.savedRetentionDays);
    setProductionRev((r) => r + 1);
  };

  // Transient bottom notice (company publish / read-only feedback).
  const flashNotice = (msg: string, ms = 4000) => {
    setCompanyNotice(msg);
    window.setTimeout(() => setCompanyNotice(null), ms);
  };

  // Push a saved calc's new content to the live shared document it's bound to.
  // Best-effort (fire-and-forget); bumps the local version. `isCurrent` = the
  // calc is the one on screen (its live syncMeta state follows along).
  const pushToShared = (
    meta: SyncMeta,
    payload: SharedPayload,
    entryId: string | undefined,
    isCurrent: boolean,
  ) => {
    followPush(
      pushSavedToShared(meta, payload, entryId, settings.savedRetentionDays, {
        base: isCurrent ? syncBaseRef.current : null,
        schedule: currentSchedule(payload, company ? settings : null),
      }),
      isCurrent,
      !!entryId,
      payload,
    );
  };
  // …and what it changes on screen: the new version — or, the shared one
  // having moved on meanwhile, what was written (theirs carried over).
  const followPush = (
    push: SharedPush,
    isCurrent: boolean,
    saved: boolean,
    pushed?: SharedPayload,
  ) => {
    if (push !== 'detached') {
      if (isCurrent) {
        const id = editingIdRef.current;
        void push.then((done) => {
          if (!done || editingIdRef.current !== id) return;
          setSyncMeta(done.sync);
          const written = done.merged ?? pushed;
          if (written) syncBaseRef.current = asVersion(written);
          if (done.merged) showMerged(done.merged, done.sync);
        });
      }
      return;
    }
    // A view-only follower edited → detached into a local copy so their
    // changes aren't overwritten by the next pull. Say so: the company's
    // shared version is NOT updated (reopening it from Azienda keeps these
    // edits as a separate "(copia locale)" entry — see openCompanyCalc).
    if (isCurrent) {
      setSyncMeta(null);
      flashNotice(t('company.readOnlySaved'));
    }
    if (saved) setSavedRefreshKey((k) => k + 1);
  };

  // The *current* effective schedule to advance / recompute a saved calc on.
  const currentScheduleFor = (entry: SavedCalculation): ScheduleSnapshot =>
    currentSchedule(entry, company ? settings : null);

  // Before a "Calcola" of a tracked calc: the form holds the progress it was
  // given (opened / last computed) — open for long, production went on. What
  // wasn't changed by hand since takes where it stands now (an advance of the
  // same calc to now), so the recompute doesn't start that old progress again.
  const freshen = (values: FormValues): Restamped | null => {
    const stamp = stampRef.current;
    if (!stamp || !fromSaved || values.settings.frozen) return null;
    try {
      const { source } = stamp;
      // Its start moved to later by hand: it hasn't started — what the time
      // made since it was computed is undone.
      const now = Date.now();
      if (
        source.values &&
        source.result.startAt.getTime() < now &&
        startMovedLater(values.settings, stamp.got.settings, now)
      ) {
        return unstart(values, stamp.got, source.values, mode);
      }
      const adv = buildAdvancedCalc(source, new Date(), currentScheduleFor(source));
      if (!adv) return null;
      const before = new Set((source.completedRows ?? []).map((r) => r.order.id));
      return restamp(
        values,
        stamp.got,
        { values: adv.values, done: adv.completedRows.filter((r) => !before.has(r.order.id)) },
        mode,
      );
    } catch (err) {
      console.error('Failed to bring the progress up to now', err);
      return null;
    }
  };

  // A company calc published "view only", opened on a device that can't edit
  // it (no edit token, not editable by the company): read-only view.
  const readOnly = isViewOnly(syncMeta);

  // The original on screen, as stored — follows its saves and every
  // Produzione refresh.
  const originalEntry = useMemo(() => {
    void productionRev; // reread on a Produzione refresh
    void savedRefreshKey; // …and after the original is saved again
    if (!syncMeta || !isOriginal(syncMeta) || !editingId) return null;
    return (
      loadHistory(settings.savedRetentionDays).find((e) => e.id === editingId) ?? null
    );
  }, [syncMeta, editingId, productionRev, savedRefreshKey, settings.savedRetentionDays]);
  // …against Produzione (plan differences / no longer listed).
  const originalStatus = useMemo(
    () => (originalEntry ? productionStatus(originalEntry) : null),
    [originalEntry],
  );

  // "Aggiungi ai Salvati" (read-only company calc): copy it into Salvati as an
  // unbound, editable "(copia locale)" entry and open that copy. The calc on
  // screen isn't itself in Salvati (view-only calcs never are).
  const addToSaved = () => {
    const src = restoredEntry ?? undefined;
    if (!src?.values) return;
    let copy: SavedCalculation;
    try {
      copy = saveCalculation(
        src.result,
        src.values,
        src.snapshot,
        `${src.label} ${t('company.localCopySuffix')}`,
        settings.maxSavedResults,
        settings.savedRetentionDays,
        undefined,
        src.completedRows,
      );
    } catch {
      return;
    }
    setSavedRefreshKey((k) => k + 1);
    flashNotice(t('company.addedToSaved', { label: copy.label }), 5000);
    doRestore(copy, false, false);
  };

  // 🔄 in the Salvati list: flip a saved calc between fixed and tracking, in
  // place (the list doesn't reorder). Synced calcs push the change (not an
  // original — that waits for "Invia a Produzione"); the calc on screen is
  // reopened so the form/result reflect it.
  const onToggleTracking = async (entry: SavedCalculation) => {
    // ▶ with the line off / warming up on the schedule: now, or next shift?
    const startNow = await askStart(entry, company ? settings : null);
    if (startNow === null) return;
    const done = toggleSavedTracking(
      entry,
      company ? settings : null,
      settings.savedRetentionDays,
      startNow,
    );
    if (!done) return;
    setSavedRefreshKey((k) => k + 1);
    const isCurrent = editingId === entry.id;
    if (done.push) followPush(done.push, isCurrent, true, payloadOf(done.updated));
    if (isCurrent) doRestore(done.updated, false, false);
  };

  // Restore a saved calculation. If it's stale (real time has moved past its
  // start), auto-advance to "now": produced-so-far is filled from elapsed time
  // and the schedule is recomputed — shown with a banner + link to the
  // original. Either way the form is refilled so the user can tweak &
  // recalculate. Switch tab if the saved mode differs from the current one.
  const doRestore = (
    entry: SavedCalculation,
    showModal = false,
    scroll = true,
    /** A change applied on top of the reopened form values (after the advance). */
    patch?: (values: FormValues) => FormValues,
  ) => {
    if (entry.result.mode !== mode) setSelectedMode(entry.result.mode);
    // Opening a saved / company calc is just viewing what's already stored →
    // no draft (and any unfinished one is left behind with the old form).
    clearDraft();
    setMountState('saved');
    // Advancing a malformed saved entry must never leave its row un-openable:
    // on failure fall back to showing the saved result as-is (and note why),
    // so the click always does something instead of silently dying.
    let adv: AdvancedCalc | null = null;
    try {
      // Advance against the *current* effective schedule, not the one frozen at
      // save time (see currentScheduleFor).
      adv = buildAdvancedCalc(entry, new Date(), currentScheduleFor(entry));
      setRestoreAdvanceError(null);
    } catch (err) {
      console.error('Failed to advance saved calc', entry.id, err);
      adv = null;
      setRestoreAdvanceError(
        err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      );
    }
    setRestoredEntry(entry);
    setAdvancedCalc(adv);
    setShowOriginal(false);
    setFromSaved(true); // tracking a saved calc → enable "✓ Completa" buttons
    setSyncMeta(entry.sync ?? null); // re-attach to the shared doc, if any
    syncBaseRef.current =
      entry.sync && entry.values ? asVersion({ ...entry, values: entry.values }) : null;
    setEditingId(entry.id); // re-Calcola updates this saved entry in place
    const reopened = adv ? adv.values : entry.values;
    stampRef.current = reopened ? { got: reopened, source: entry } : null;
    setRestoredValues(patch && reopened ? patch(reopened) : reopened);
    if (adv) {
      setResult(adv.result);
      setCompletedRows(adv.completedRows);
    } else {
      setResult(entry.result);
      setCompletedRows([]);
    }
    const displayed = adv ? adv.result : entry.result;
    // A fixed calc ("Calcolo fisso") reopens as a plain static result: never
    // advanced (buildAdvancedCalc returns null), no active order → no modal,
    // no collapse, no blinking.
    const frozen = !!entry.values?.settings.frozen;
    setViewFrozen(frozen);
    const active = frozen
      ? null
      : computeActive(
          displayed,
          i18n.resolvedLanguage ?? 'it',
          adv ? adv.completedRows : (entry.completedRows ?? []),
        );
    setActiveLoc(
      active ? { orderIdx: active.orderIdx, sizeIdx: active.sizeIdx } : null,
    );
    if (showModal) setActiveModal(active);
    setFormKey((k) => k + 1);
    // Nothing left to make (every order done): its results, the completed
    // ones open — what it took, and Ripristina to bring orders back.
    const left = (reopened?.orders ?? []).length;
    if (left === 0 && (adv?.completedRows.length ?? 0) > 0) {
      setActiveModal(null);
      openResults();
      return;
    }
    if (scroll) scrollToTop();
  };

  // Written with what was changed in Produzione meanwhile: the calc on screen
  // becomes that (its copy in Salvati took it already).
  const showMerged = (p: SharedPayload, sync: SyncMeta) => {
    const id = editingIdRef.current;
    const stored = loadHistory(settings.savedRetentionDays).find((e) => e.id === id);
    if (stored) setSavedRefreshKey((k) => k + 1);
    doRestore(
      stored ?? {
        id: id ?? `shared-${sync.id}`,
        ts: Date.now(),
        label: p.label ?? deriveLabel(p.result),
        result: p.result,
        values: p.values,
        snapshot: p.snapshot,
        completedRows: p.completedRows,
        sync,
      },
      false,
      false,
    );
    flashNotice(t('company.mergedShared'), 5000);
  };

  // Pull the latest server version of a synced entry; if newer than the local
  // copy, persist the fresh payload into the same slot and return the updated
  // entry. Returns null when nothing changed / not synced / offline.
  const syncPull = async (
    entry: SavedCalculation,
  ): Promise<SavedCalculation | null> => {
    const sync = entry.sync;
    if (!sync) return null;
    // The author's original is never overwritten by the shared version — it's
    // only compared with it: refresh its Produzione snapshot (and whether it's
    // still listed there).
    if (isOriginal(sync)) {
      if (company && (await checkProduction(company.code, settings.savedRetentionDays))) {
        setProductionRev((r) => r + 1);
      }
      return null;
    }
    const res = await fetchSharedCalc(sync.id);
    if (!res || res.version <= sync.version) return null;
    const p = res.payload;
    const nextSync: SyncMeta = { ...sync, version: res.version };
    // A view-only company calc (or the live Produzione version opened from the
    // list) isn't kept in Salvati — just show the fresh one.
    if (!isViewOnly(sync) && !sync.live) {
      try {
        saveCalculation(
          p.result,
          p.values,
          p.snapshot,
          p.label ?? deriveLabel(p.result),
          settings.maxSavedResults,
          settings.savedRetentionDays,
          entry.id,
          p.completedRows,
        );
        updateSyncMeta(entry.id, nextSync, settings.savedRetentionDays);
        setSavedRefreshKey((k) => k + 1);
      } catch {
        /* storage unavailable — still return the fresh entry for display */
      }
    }
    return {
      ...entry,
      result: p.result,
      values: p.values,
      snapshot: p.snapshot,
      completedRows: p.completedRows,
      sync: nextSync,
    };
  };

  // Open a saved calc, then (if it's a synced document) pull the latest in the
  // background and re-open if a newer version exists.
  const onRestore = (
    entry: SavedCalculation,
    /** Its order in production shown in a window (not when opened on an
     *  order found with «Cerca»). */
    modal = true,
  ) => {
    // Piramide results waiting for orders of this calc (opened from them, then
    // "Calcola Distribuzione") land in those orders now, and the calc is
    // recomputed + saved at once — which also pushes it to the shared doc, so
    // no pull first.
    const pending = takePiramidePending(entry.id);
    if (pending.length > 0) {
      doRestore(entry, false, true, (values) => ({
        ...values,
        orders: values.orders.map((o) => {
          const p = pending.find((x) => x.orderId === o.id);
          return p ? applyPiramideToOrder(o, p.rows, p.schema) : o;
        }),
      }));
      setMountState('recompute');
      return;
    }
    doRestore(entry, modal);
    if (entry.sync) {
      void syncPull(entry).then((updated) => {
        if (updated) doRestore(updated, false, modal);
      });
    }
  };

  // A change the form made for the user ("Annulla Piramide"): remount it with
  // these values and recompute + save them at once, on the same saved calc.
  const remountAndRecompute = (values: FormValues) => {
    setRestoredValues(values);
    setMountState('recompute');
    setFormKey((k) => k + 1);
  };

  // From the modal to the active order's result: its card at the top, the
  // size in production lit up a moment (its own card: the sizes' white cards
  // cover the order's) — a one-size order's card itself.
  const goToActiveResult = () => {
    if (!activeModal) return;
    const { orderIdx, sizeIdx } = activeModal;
    const row = result?.rows?.[orderIdx];
    const id = row?.order?.id;
    const multi = (row?.sizeDetails?.length ?? 0) > 1;
    keepModalRef.current = false;
    setActiveModal(null);
    // (a frame later: the modal closes first)
    window.requestAnimationFrame(() => {
      const card = id
        ? document.querySelector<HTMLElement>(`[data-result-card="${CSS.escape(id)}"]`)
        : null;
      if (!card || card.getClientRects().length === 0) {
        openResults();
        return;
      }
      card.scrollIntoView({ block: 'start' });
      const size = multi
        ? card.querySelector<HTMLElement>(
            `[data-result-size="${CSS.escape(`${id}:${sizeIdx}`)}"]`,
          )
        : null;
      if (!size) {
        flashJump(card);
        return;
      }
      // (a long order: its size brought on screen)
      if (size.getBoundingClientRect().bottom > window.innerHeight) {
        size.scrollIntoView({ block: 'center' });
      }
      flashJump(size);
    });
  };

  // From the modal to the calc's «Grafico».
  const chartFromModal = () => {
    keepModalRef.current = false;
    setActiveModal(null);
    openChart();
  };

  const viewOriginal = () => {
    if (!restoredEntry) return;
    clearDraft();
    setShowOriginal(true);
    // The calc as saved, on purpose: a "Calcola" here takes it as it is.
    stampRef.current = null;
    setRestoredValues(restoredEntry.values);
    setMountState('saved');
    setResult(restoredEntry.result);
    setCompletedRows([]);
    setFormKey((k) => k + 1);
    scrollToTop();
  };

  const viewAdvanced = () => {
    if (!advancedCalc) return;
    clearDraft();
    setShowOriginal(false);
    stampRef.current = restoredEntry
      ? { got: advancedCalc.values, source: restoredEntry }
      : null;
    setRestoredValues(advancedCalc.values);
    setMountState('saved');
    setResult(advancedCalc.result);
    setCompletedRows(advancedCalc.completedRows);
    setFormKey((k) => k + 1);
    scrollToTop();
  };


  // Publish / unpublish a saved entry to the company shared list. Ensures the
  // entry is synced (creates the shared doc + token if needed), enforces the
  // per-company cap, then flips the flags. mode: 'view' | 'edit' | 'off'.
  const publishToCompany = async (
    entry: SavedCalculation,
    mode: 'view' | 'edit' | 'off',
  ) => {
    await publishEntry(entry, mode);
  };

  // Publish / unpublish (see publishSaved); true on success.
  const publishEntry = async (
    entry: SavedCalculation,
    mode: 'view' | 'edit' | 'off',
  ): Promise<boolean> => {
    if (!isSupabaseConfigured || !company) return false;
    const done = await publishSaved(
      entry,
      mode,
      company.code,
      settings.maxCompanyShared,
      settings.savedRetentionDays,
    );
    if (done.outcome === 'limit') {
      flashNotice(t('company.limitReached', { max: settings.maxCompanyShared }), 3000);
    }
    if (done.outcome !== 'ok') return false;
    setProductionRev((r) => r + 1); // a first Produzione version / listed again
    if (editingId === entry.id) setSyncMeta(done.sync);
    setSavedRefreshKey((k) => k + 1);
    return true;
  };

  // "Ripubblica": the original on screen is no longer in Produzione — put it
  // back, published as it was (view-only / editable).
  const republish = async () => {
    const sync = syncMeta;
    if (!sync || !isOriginal(sync) || !editingId) return;
    const entry = loadHistory(settings.savedRetentionDays).find(
      (e) => e.id === editingId,
    );
    if (!entry) return;
    const ok = await publishEntry(entry, sync.publishedEditable ? 'edit' : 'view');
    flashNotice(t(ok ? 'company.republished' : 'company.sendFailed'));
  };

  // Open a company-published result: save it locally (shared-<id> slot) bound as
  // a synced doc (editable without a token when the company published it so),
  // then open it like any restore (advance-to-now + modal).
  const openCompanyCalc = (c: CompanyCalc, modal = true) => {
    const p = c.payload;
    const label = p.label ?? deriveLabel(p.result);
    // If a local entry is already bound to this shared row (a member's copy of
    // an editable result), update THAT slot instead of creating a parallel
    // `shared-<id>` copy; just refresh the version + editable flag from the
    // list. The author's own entry is the original and is never overwritten.
    const history = loadHistory(settings.savedRetentionDays);
    const existing = history.find((e) => e.sync?.id === c.id);
    // The author's own: Salvati holds the original — this opens the live
    // Produzione version beside it (not stored), whose edits go straight to
    // the shared document. Seeing it updates what the original is compared to.
    if (existing?.sync && isOriginal(existing.sync)) {
      noteProduction(
        existing.id,
        { version: c.version, payload: p, seenAt: Date.now() },
      );
      onRestore(
        {
          id: `live-${c.id}`,
          ts: Date.now(),
          label,
          result: p.result,
          values: p.values,
          snapshot: p.snapshot,
          completedRows: p.completedRows,
          sync: {
            ...existing.sync,
            version: c.version,
            companyEditable: c.isEditable,
            live: true,
          },
        },
        modal,
      );
      return;
    }
    const savedId = existing?.id ?? `shared-${c.id}`;
    // A view-only calc edited on this device was detached (its `shared-<id>`
    // slot lost the sync binding) — those edits live only here. Keep them as
    // their own "(copia locale)" entry instead of overwriting them with the
    // company version below.
    const detached = existing
      ? undefined
      : history.find((e) => e.id === savedId && !e.sync && e.values);
    if (detached?.values) {
      try {
        const copy = saveCalculation(
          detached.result,
          detached.values,
          detached.snapshot,
          `${detached.label} ${t('company.localCopySuffix')}`,
          settings.maxSavedResults,
          settings.savedRetentionDays,
          undefined,
          detached.completedRows,
        );
        flashNotice(t('company.localCopyKept', { label: copy.label }), 5000);
      } catch {
        /* storage unavailable — nothing to preserve into */
      }
    }
    const sync: SyncMeta = existing?.sync
      ? { ...existing.sync, version: c.version, companyEditable: c.isEditable }
      : { id: c.id, version: c.version, companyEditable: c.isEditable };
    // View-only for this device: open it without putting it into Salvati —
    // Salvati holds only the user's own / editable calcs ("Aggiungi ai
    // Salvati" makes an editable copy). A copy cached there by older versions
    // (or a detached slot already preserved above) is dropped.
    if (isViewOnly(sync)) {
      if (history.some((e) => e.id === savedId)) {
        removeCalculation(savedId, settings.savedRetentionDays);
        setSavedRefreshKey((k) => k + 1);
      }
      onRestore(
        {
          id: savedId,
          ts: Date.now(),
          label,
          result: p.result,
          values: p.values,
          snapshot: p.snapshot,
          completedRows: p.completedRows,
          sync,
        },
        modal,
      );
      return;
    }
    let entry: SavedCalculation;
    try {
      entry = saveCalculation(
        p.result,
        p.values,
        p.snapshot,
        label,
        settings.maxSavedResults,
        settings.savedRetentionDays,
        savedId,
        p.completedRows,
      );
      updateSyncMeta(savedId, sync, settings.savedRetentionDays);
      entry = { ...entry, sync };
      setSavedRefreshKey((k) => k + 1);
    } catch {
      entry = {
        id: savedId,
        ts: Date.now(),
        label,
        result: p.result,
        values: p.values,
        snapshot: p.snapshot,
        completedRows: p.completedRows,
        sync,
      };
    }
    onRestore(entry, modal);
  };

  // ⏸ / ▶ in the Produzione list: pause a running process (frozen at its state
  // right now — nothing more is subtracted) or start it again (recomputed from
  // now) — the 🔄 toggle of Salvati, written to the shared document so everyone
  // sees it. Only where this device may edit it: its author (edit token) or an
  // "editable by anyone" result. Returns the updated row, or null on failure.
  const toggleCompanyRunning = async (
    c: CompanyCalc,
  ): Promise<CompanyCalc | null> => {
    const p = c.payload;
    // ▶ with the line off / warming up on the schedule: now, or next shift?
    const startNow = await askStart(p, company ? settings : null);
    if (startNow === null) return null;
    const saved = await toggleCompanyRunningIn(
      c,
      company ? settings : null,
      settings.savedRetentionDays,
      startNow,
    );
    if (!saved) return null;
    const patch = saved.calc.payload;
    // Follow it on screen: the list and banner of Salvati, the copy or the
    // live version being shown.
    setProductionRev((r) => r + 1);
    if (saved.copy) {
      setSavedRefreshKey((k) => k + 1);
      if (editingId === saved.copy.id) doRestore(saved.copy, false, false);
    }
    if (syncMeta?.live && syncMeta.id === c.id) {
      doRestore(
        {
          id: `live-${c.id}`,
          ts: Date.now(),
          label: p.label ?? deriveLabel(p.result),
          result: patch.result,
          values: patch.values,
          snapshot: patch.snapshot,
          completedRows: patch.completedRows,
          sync: { ...syncMeta, version: saved.calc.version },
        },
        false,
        false,
      );
    }
    return saved.calc;
  };

  // "Confronta": the original on screen against the version in Produzione.
  // Opening it fetches Produzione and counts it as seen (sync.version), so a
  // following "Invia" doesn't stop again for the same changes.
  const [compare, setCompare] = useState<{
    entryId: string;
    original: CalcVersion;
    production: { version: number; payload: SharedPayload };
    fromSend: boolean;
  } | null>(null);
  const versionOf = (x: {
    values?: FormValues;
    result: ScheduleResult;
    completedRows?: ScheduledOrder[];
    snapshot?: ScheduleSnapshot;
  }): CalcVersion => ({
    values: x.values!,
    result: x.result,
    completedRows: x.completedRows,
    snapshot: x.snapshot,
  });
  const openCompare = async (
    fromSend = false,
    fetched?: { version: number; payload: SharedPayload },
  ) => {
    const sync = syncMeta;
    if (!sync || !isOriginal(sync) || !editingId) return;
    const entry = loadHistory(settings.savedRetentionDays).find(
      (e) => e.id === editingId,
    );
    if (!entry?.values) return;
    const server = fetched ?? (await fetchSharedCalc(sync.id));
    if (!server) {
      flashNotice(t('compare.unavailable'));
      return;
    }
    noteProduction(
      entry.id,
      { version: server.version, payload: server.payload, seenAt: Date.now() },
    );
    const seen: SyncMeta = { ...sync, version: Math.max(sync.version, server.version) };
    updateSyncMeta(entry.id, seen, settings.savedRetentionDays);
    setSyncMeta(seen);
    setCompare({
      entryId: entry.id,
      original: versionOf(entry),
      production: { version: server.version, payload: server.payload },
      fromSend,
    });
  };

  // Settle differences from "Confronta": 'production' wins → the original is
  // updated (recomputed from now, saved, reopened) and its own version from
  // before is kept for "Torna alla Mia Versione"; 'original' wins →
  // Produzione is updated (recomputed from now and sent).
  const settleCompare = async (diffs: CalcDiff[], from: DiffSide) => {
    if (!compare) return;
    const entry = loadHistory(settings.savedRetentionDays).find(
      (e) => e.id === compare.entryId,
    );
    const sync = entry?.sync;
    if (!entry?.values || !sync?.token) return;
    const prodPayload = compare.production.payload;
    const production = versionOf(prodPayload);
    const now = new Date();
    if (from === 'production') {
      const merged = settleDiffs(
        versionOf(entry),
        production,
        diffs,
        'production',
        currentScheduleFor(entry),
        now,
      );
      const saved = saveCalculation(
        merged.result,
        merged.values,
        merged.snapshot,
        deriveLabel(merged.result),
        settings.maxSavedResults,
        settings.savedRetentionDays,
        entry.id,
        merged.completedRows,
      );
      // Several takes in a row: the version from before the first is the own one.
      const own = entry.beforeProduction ?? {
        label: entry.label,
        result: entry.result,
        values: entry.values,
        snapshot: entry.snapshot,
        completedRows: entry.completedRows,
      };
      updateBeforeProduction(entry.id, own, settings.savedRetentionDays);
      if (!entry.beforeProduction) flashNotice(t('company.ownVersionKept'), 5000);
      setSavedRefreshKey((k) => k + 1);
      setCompare({ ...compare, original: versionOf(saved) });
      if (editingId === entry.id) doRestore(saved, false, false);
      return;
    }
    const merged = settleDiffs(
      production,
      versionOf(entry),
      diffs,
      'original',
      currentScheduleFor({ ...entry, values: prodPayload.values, snapshot: prodPayload.snapshot }),
      now,
    );
    const payload: SharedPayload = {
      v: 1,
      mode: prodPayload.mode,
      values: merged.values,
      result: merged.result,
      completedRows: merged.completedRows?.length ? merged.completedRows : undefined,
      label: deriveLabel(merged.result),
      snapshot: merged.snapshot,
    };
    const version = await updateSharedCalc(sync.id, sync.token, payload);
    if (version == null) {
      flashNotice(t('company.sendFailed'));
      return;
    }
    noteProduction(entry.id, { version, payload, seenAt: Date.now() });
    const next: SyncMeta = { ...sync, version };
    updateSyncMeta(entry.id, next, settings.savedRetentionDays);
    if (editingId === entry.id) setSyncMeta(next);
    setCompare({ ...compare, production: { version, payload } });
  };

  // "Torna alla Mia Versione": undo taking changes from Produzione — the
  // original goes back to what it was before (Produzione isn't touched).
  const revertToOwnVersion = () => {
    if (!editingId) return;
    const entry = restoreBeforeProduction(editingId, settings.savedRetentionDays);
    if (!entry) return;
    setSavedRefreshKey((k) => k + 1);
    doRestore(entry, false, false);
    flashNotice(t('company.ownVersionBack'));
  };

  // "Invia a Produzione": send the original, as last saved, to the shared
  // version. `sync.version` is the Produzione version the author last sent or
  // saw; when Produzione moved on since — the factory changed it — "Confronta"
  // opens first instead of overwriting that unseen.
  const [sending, setSending] = useState(false);
  const sendToProduction = async () => {
    const sync = syncMeta;
    if (!sync?.token || !isOriginal(sync) || !editingId) return;
    const entry = loadHistory(settings.savedRetentionDays).find(
      (e) => e.id === editingId,
    );
    if (!entry?.values) return;
    setSending(true);
    try {
      const server = await fetchSharedCalc(sync.id);
      if (server && server.version > sync.version) {
        await openCompare(true, server);
        return;
      }
      const payload = payloadOf(entry);
      const version = await updateSharedCalc(sync.id, sync.token, payload);
      if (version == null) {
        flashNotice(t('company.sendFailed'));
        return;
      }
      const next: SyncMeta = { ...sync, version };
      updateSyncMeta(entry.id, next, settings.savedRetentionDays);
      noteProduction(entry.id, { version, payload, seenAt: Date.now() });
      setSyncMeta(next);
      flashNotice(t('company.sent'));
    } finally {
      setSending(false);
    }
  };

  // Remove a result from the company's shared list (unpublish). Only the author
  // can — the edit token lives on their local saved entry bound to this shared
  // row. Clears the published flags locally so the "Salvati" 🏭 state matches.
  const deleteCompanyCalc = async (c: CompanyCalc) => {
    if (!company) return;
    const done = await unpublishCompanyCalc(c, company.code, settings.savedRetentionDays);
    if (!done) return;
    if (done.sync && editingId === done.localId) setSyncMeta(done.sync);
    setSavedRefreshKey((k) => k + 1);
  };

  // While viewing a synced calc, pull the latest when the tab regains focus /
  // becomes visible, so a follower sees the author's updates without reopening
  // — and, staying on screen, once a minute when the company's list says it
  // changed (a count set on the Produzione page, another device). Not while
  // it's being worked on: unsaved changes in the form, a field being typed in,
  // a window open over it — reopening it would take that away (their next
  // write carries over what changed meanwhile instead).
  useEffect(() => {
    if (!syncMeta) return;
    const busy = () =>
      !!formHasEditsRef.current?.() ||
      isTyping(document.activeElement) ||
      !!document.querySelector('[role="dialog"]');
    const pull = () => {
      if (document.visibilityState === 'hidden') return;
      // A view-only company calc isn't in Salvati → use the one on screen.
      const entry =
        loadHistory(settings.savedRetentionDays).find(
          (e) => e.id === editingId,
        ) ?? (restoredEntry?.id === editingId ? restoredEntry : undefined);
      if (!entry?.sync) return;
      // (the author's original only compares itself with Produzione)
      const original = isOriginal(entry.sync);
      if (!original && busy()) return;
      void syncPull(entry).then((updated) => {
        if (updated && !busy()) doRestore(updated, false, false);
      });
    };
    const code = company?.code;
    const changed = async () => {
      if (document.visibilityState === 'hidden' || busy() || !code) return;
      // (only what changed comes with the list)
      const list = await loadCompanyCalcs(code);
      const row = list?.find((c) => c.id === syncMeta.id);
      if (row && row.version > syncMeta.version) pull();
    };
    const tick = isOriginal(syncMeta)
      ? undefined
      : window.setInterval(() => void changed(), PULL_MS);
    window.addEventListener('focus', pull);
    document.addEventListener('visibilitychange', pull);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener('focus', pull);
      document.removeEventListener('visibilitychange', pull);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncMeta, editingId]);

  // On first load, restore the crash-safety draft — but only on a genuine
  // relaunch. A deliberate reload (F5 / pull-to-refresh, reported as a "reload"
  // navigation) means the operator wants a clean form, so drop the draft
  // instead. A pending Piramide handoff takes precedence (handled below), and
  // so does coming back from Piramide after it updated an order: that calc
  // opens (with the update applied, see onRestore).
  useEffect(() => {
    // A calc picked on the Produzione page: open it as from the 🏭 list
    // (found with «Cerca» there: straight on its orders that matched).
    const fromProduction = takeCompanyOpen();
    if (fromProduction) {
      const { calc, reveal } = fromProduction;
      openCompanyCalc(calc, !reveal);
      if (reveal) revealAfterOpen(reveal);
      return;
    }
    const openId = popOpenSaved();
    try {
      // An explicit "Usa nel calcolatore" wins over reopening the origin calc
      // (its update still lands whenever that calc is opened).
      if (sessionStorage.getItem('calc.orderImport')) return;
    } catch {
      /* ignore */
    }
    const toOpen = openId
      ? loadHistory(settings.savedRetentionDays).find((e) => e.id === openId)
      : undefined;
    if (toOpen) {
      onRestore(toOpen);
      return;
    }
    const navType = (
      performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined
    )?.type;
    if (navType === 'reload') {
      clearDraft();
      return;
    }
    const draft = loadDraft();
    if (!draft) return;
    if (draft.mode !== mode) setSelectedMode(draft.mode);
    setEditingId(draft.editingId);
    setRestoredValues(draft.values);
    setMountState('unsaved'); // still unfinished until "Calcola"
    setFormKey((k) => k + 1);
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On first load, pick up a Piramide → calculator handoff (the "Usa nel
  // calcolatore" button): build a sheets order from the sheet rows and either
  // start a fresh calculation or append it to a chosen saved one (opened like a
  // restore). One-shot via sessionStorage, so StrictMode's double effect is safe.
  useEffect(() => {
    const imported = popOrderImport();
    if (!imported) return;
    const order = makeEmptyOrder('sheets');
    order.sizes = imported.rows.map((r) => ({
      sheets: r.qty,
      length: r.length,
      profilesPerPackage: undefined,
    })) as (typeof order)['sizes'];
    // Carry the Piramide layout schema (diagram + production order) onto the
    // order, so it shows its pallet arrangement in the form + results.
    (order as { piramideSchema?: unknown }).piramideSchema = imported.schema;

    if (imported.targetCalcId) {
      const entry = loadHistory(settings.savedRetentionDays).find(
        (e) => e.id === imported.targetCalcId,
      );
      if (entry) {
        const orders = entry.values?.orders ?? [];
        // Append the order (inherits speed from the queue) and open the calc.
        onRestore({
          ...entry,
          values: {
            ...entry.values,
            orders: [...orders, order],
          } as FormValues,
        });
        setMountState('unsaved'); // the import isn't saved until "Calcola"
        return;
      }
      // Target vanished (deleted/expired) → fall through to a new calculation.
    }

    // New calculation with just this order.
    const values = buildEmptyDefaults('sheets');
    values.orders = [order];
    setSelectedMode('sheets');
    setResult(null);
    setEditingId(undefined);
    setCompletedRows([]);
    setFromSaved(false);
    clearRestored();
    setRestoredValues(values);
    setMountState('unsaved');
    setFormKey((k) => k + 1);
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-full bg-surface-alt">
      <Header production="calculator" />

      {chartOpen &&
        (result ? (
          <ScheduleChart
            lanes={[{ key: 'calc', model: chartOfResult }]}
            label={result.productName?.trim() || deriveLabel(withCompleted(result, completedRows))}
            backLabel={t('chart.back')}
            hint={t('chart.hint')}
            shifts={company ? settings.shifts : undefined}
            onBack={() => closeChart()}
            onOpen={(_, target) => openFromChart(target)}
          />
        ) : (
          // (an address kept from before: nothing computed to show)
          <Navigate to={`/${location.search}`} replace />
        ))}

      <main
        className={`mx-auto max-w-6xl px-3 py-4 sm:px-4 sm:py-8 ${
          viewFrozen ? 'calc-frozen' : ''
        } ${chartOpen ? 'hidden' : ''}`}
      >
        <Tabs
          value={mode}
          onChange={onModeChange}
          modes={settings.modes}
          showPiramide={settings.showPiramide}
          piramideHref={piramideHref}
          showMarcatura={settings.showMarcatura}
          marcaturaHref={marcaturaHref}
          settingsOpen={settingsOpen}
          onToggleSettings={() => setSettingsOpen((v) => !v)}
        />

        {/* A tracked calc (Salvati / Produzione): the form shows when each
            size and order ends, from the result on screen. */}
        <ScheduleResultContext.Provider value={result}>
        <TrackedResultContext.Provider value={fromSaved ? result : null}>
          <CalculatorForm
            key={`${formKey}:${mode}`}
            mode={mode}
            settingsOpen={settingsOpen}
            onSettingsErrors={() => setSettingsOpen(true)}
            onResult={onFormResult}
            onRequestReset={onReset}
            hasResult={!!result}
            onOpenResults={openResults}
            onSaved={(id) => {
              setEditingId(id);
              setSavedRefreshKey((k) => k + 1);
            }}
            onRestore={onRestore}
            onToggleTracking={onToggleTracking}
            savedRefreshKey={savedRefreshKey}
            initialValues={restoredValues}
            // The live Produzione version isn't a saved entry of this device.
            editingId={syncMeta?.live ? undefined : editingId}
            completedRows={completedRows}
            hasCompleted={completedRows.length > 0}
            canComplete={fromSaved}
            activeLoc={activeLoc}
            onPublish={
              isSupabaseConfigured && company ? publishToCompany : undefined
            }
            onOpenCompany={
              isSupabaseConfigured && company ? openCompanyCalc : undefined
            }
            onDeleteCompany={
              isSupabaseConfigured && company ? deleteCompanyCalc : undefined
            }
            onOpenReport={
              isSupabaseConfigured && company ? () => setReportOpen(true) : undefined
            }
            onToggleCompanyRunning={
              isSupabaseConfigured && company ? toggleCompanyRunning : undefined
            }
            onProductionChecked={() => setProductionRev((r) => r + 1)}
            readOnly={readOnly}
            onAddToSaved={addToSaved}
            // The live Produzione version (opened from the list) isn't kept in
            // Salvati — its "Calcola" only goes to the shared document.
            persist={!syncMeta?.live}
            mountState={mountState}
            onRecompute={remountAndRecompute}
            registerComplete={(fn) => {
              completeRef.current = fn;
            }}
            registerSetProduced={(fn) => {
              setProducedRef.current = fn;
            }}
            registerGetValues={(fn) => {
              getFormValuesRef.current = fn;
            }}
            registerHasEdits={(fn) => {
              formHasEditsRef.current = fn;
            }}
            registerOrganize={(fn) => {
              organizeRef.current = fn;
            }}
            freshen={freshen}
            chartOpen={chartOpen}
            openResultFor={openResultFor}
            revealOrder={revealOrder}
            onRevealOrders={openOrdersInForm}
            onSearch={openSearch}
          />
        </TrackedResultContext.Provider>
        </ScheduleResultContext.Provider>

        {result && (
          <div id="results" className="mt-5 sm:mt-6">
            {syncMeta?.published && (
              <div className="no-print mb-3 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm text-brand-700">
                {/* Phones: the text on its own, the buttons full width under it;
                    sm+: the buttons beside the text. */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
                  <span className="flex min-w-0 basis-full items-start gap-2 font-medium sm:flex-1 sm:basis-0">
                    <ProductionIcon className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      {syncMeta.live
                        ? t('company.liveBanner')
                        : isOriginal(syncMeta)
                          ? originalStatus?.gone
                            ? t('company.gone')
                            : t('company.originalBanner')
                          : t('company.broadcasting')}
                    </span>
                  </span>
                  {isOriginal(syncMeta) && originalStatus?.gone && (
                    <button
                      type="button"
                      onClick={() => void republish()}
                      className="w-full shrink-0 rounded-md border border-brand-300 bg-white px-3 py-2 text-sm font-semibold text-brand-700 shadow-sm transition hover:border-brand-600 hover:bg-brand-50 sm:w-auto sm:py-1.5"
                    >
                      {t('company.republish')}
                    </button>
                  )}
                  {isOriginal(syncMeta) && !originalStatus?.gone && (
                    <span className="grid w-full shrink-0 grid-cols-2 gap-2 sm:flex sm:w-auto">
                      <button
                        type="button"
                        onClick={() => void openCompare()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-md border border-brand-300 bg-white px-3 py-2 text-sm font-semibold text-brand-700 shadow-sm transition hover:border-brand-600 hover:bg-brand-50 sm:py-1.5"
                      >
                        {t('company.compare')}
                        {originalStatus && originalStatus.diffs > 0 && (
                          <span
                            className="rounded bg-amber-100 px-1 text-[11px] font-semibold text-amber-800"
                            title={t('company.diffBadge', { count: originalStatus.diffs })}
                          >
                            ⚠ {originalStatus.diffs}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void sendToProduction()}
                        disabled={sending}
                        className="rounded-md border border-brand-300 bg-white px-3 py-2 text-sm font-semibold text-brand-700 shadow-sm transition hover:border-brand-600 hover:bg-brand-50 disabled:cursor-wait disabled:opacity-60 sm:py-1.5"
                      >
                        {t('company.send')}
                      </button>
                    </span>
                  )}
                  {isOriginal(syncMeta) && originalEntry?.beforeProduction && (
                    <button
                      type="button"
                      onClick={revertToOwnVersion}
                      title={t('company.ownVersionHint')}
                      className="w-full shrink-0 rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600 sm:w-auto sm:py-1.5"
                    >
                      ↺ {t('company.ownVersion')}
                    </button>
                  )}
                </div>
              </div>
            )}
            {/* Opened from Azienda, published view-only, and this device can't
                edit it → read-only; editing happens on a copy in Salvati. */}
            {readOnly && (
              <div className="no-print mb-3 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-800">
                <span aria-hidden>👁</span>
                <span>{t('company.readOnlyBanner')}</span>
              </div>
            )}
            {restoredEntry && advancedCalc && (
              <AdvanceBanner
                showOriginal={showOriginal}
                ts={restoredEntry.ts}
                onViewOriginal={viewOriginal}
                onViewAdvanced={viewAdvanced}
              />
            )}
            {completedRows.length > 0 && !readOnly && (
              <RestoreCompletedButton
                count={completedRows.length}
                onOpen={() => organizeRef.current?.()}
              />
            )}
            {restoreAdvanceError && (
              <div className="no-print mb-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
                {t('results.advanceFailed')}
              </div>
            )}
            <ErrorBoundary
              key={formKey}
              fallback={(error) => (
                <div className="rounded-xl border border-danger/40 bg-red-50 p-4 text-sm text-danger sm:p-5">
                  <p className="font-semibold">{t('results.renderError')}</p>
                  <p className="mt-1 break-words font-mono text-xs opacity-80">
                    {error.message}
                  </p>
                  <button
                    type="button"
                    onClick={onReset}
                    className="mt-3 rounded-md bg-ink-soft px-3 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-ink"
                  >
                    ↺ {t('actions.reset')}
                  </button>
                </div>
              )}
            >
              <ResultsPanel
                result={withCompleted(result, completedRows)}
                mode={mode}
                onComplete={
                  fromSaved && !readOnly
                    ? (orderId, sizeIdx) =>
                        completeRef.current?.(orderId, sizeIdx)
                    : undefined
                }
                onOpenOrder={openOrderInForm}
                onOpenChart={openChart}
                reveal={revealResult}
                // The size in production (a tracked calc): the only one that
                // shows what's made of it. (activeLoc counts in result.rows —
                // the completed ones aren't there.)
                active={(() => {
                  const id =
                    activeLoc && result.rows?.[activeLoc.orderIdx]?.order?.id;
                  return id && activeLoc
                    ? { orderId: id, sizeIdx: activeLoc.sizeIdx }
                    : null;
                })()}
              />
            </ErrorBoundary>
          </div>
        )}
      </main>

      {search && (
        <SearchDialog
          onClose={() => setSearch(null)}
          current={search}
          companyCode={isSupabaseConfigured && company ? company.code : null}
          onOpenOrder={(id, completed) => {
            setSearch(null);
            if (completed) openResultCard(id);
            else openOrderInForm(id);
          }}
          onOpenCompany={(calc, ids) => {
            setSearch(null);
            openCompanyCalc(calc, false);
            revealAfterOpen(ids);
          }}
        />
      )}

      {activeModal && (
        <ActiveOrderModal
          info={activeModal.info}
          onClose={() => {
            keepModalRef.current = false; // e.g. a recompute that didn't validate
            setActiveModal(null);
          }}
          onGoToResult={goToActiveResult}
          onOpenChart={result ? chartFromModal : undefined}
          // Editable produced count — not on a read-only company calc, nor on
          // a total-meters order (no per-size count there).
          onSaveProduced={
            !readOnly &&
            !result?.rows?.[activeModal.orderIdx]?.order?.useTotalLength
              ? (produced) => {
                  const { orderIdx, sizeIdx } = activeModal;
                  // Recompute in place; the modal stays open and shows the
                  // new state (see onFormResult).
                  keepModalRef.current = true;
                  setProducedRef.current?.(orderIdx, sizeIdx, produced);
                }
              : undefined
          }
          t={t}
        />
      )}

      {startChoiceModal}

      {compare && (
        <CompareModal
          label={
            loadHistory(settings.savedRetentionDays).find((e) => e.id === compare.entryId)
              ?.label ?? ''
          }
          mode={compare.original.result.mode}
          original={compare.original}
          production={versionOf(compare.production.payload)}
          fromSend={compare.fromSend}
          onSettle={settleCompare}
          onClose={() => setCompare(null)}
        />
      )}

      {reportOpen && (
        <CompanyReportModal
          onClose={() => setReportOpen(false)}
          onOpen={openCompanyCalc}
        />
      )}

      {companyNotice && (
        <div
          role="alert"
          className="no-print fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md bg-ink px-4 py-2.5 text-sm font-medium text-white shadow-lg"
        >
          {companyNotice}
        </div>
      )}

      <footer
        className={`no-print mx-auto max-w-6xl px-4 py-6 text-center text-xs text-ink-soft ${
          chartOpen ? 'hidden' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          {settings.showPiramide && (
            <Link
              to={piramideHref}
              className="font-medium text-brand-700 transition hover:text-brand-800"
            >
              {t('piramide.openLink')}
            </Link>
          )}
          {settings.showMarcatura && (
            <Link
              to={marcaturaHref}
              className="font-medium text-brand-700 transition hover:text-brand-800"
            >
              {t('marking.openLink')}
            </Link>
          )}
          <a
            href={
              company
                ? `/installa.html?company=${encodeURIComponent(company.slug)}`
                : '/installa.html'
            }
            target="_blank"
            rel="noopener"
            className="font-medium text-brand-700 transition hover:text-brand-800"
          >
            {t('footer.installApp')}
          </a>
        </div>
        <div className="mt-2">
          © {new Date().getFullYear()} {t('footer.madeBy')}
        </div>
      </footer>
      {/* Room under the page for a card scrolled to the top (a new order). */}
      <TailRoom />
    </div>
  );
}

// Guard: a company can hide Piramide. Redirect to the calculator once settings
// have loaded and the page is disabled (default-visible while loading / no
// company link).
function PiramideRoute() {
  const { settings, loading } = useCatalog();
  if (!loading && !settings.showPiramide) return <Navigate to="/" replace />;
  return <PiramidePage />;
}

// Likewise Marcatura QR (off unless the company turns it on).
function MarcaturaRoute() {
  const { settings, loading } = useCatalog();
  if (!loading && !settings.showMarcatura) return <Navigate to="/" replace />;
  return <MarcaturaPage />;
}

// The Produzione page as the start page (its switch on): the app launching on
// the calculator's address shows the page first.
// (The results had a page of their own, /risultati: an old address, a tab left
// open there, lands on the calculator — the results are under its form now.)
function CalculatorRoute() {
  const { pathname, search } = useLocation();
  if (pathname === '/risultati') return <Navigate to={`/${search}`} replace />;
  if (launchOnProduction()) return <Navigate to={`/produzione${search}`} replace />;
  return <CalculatorApp />;
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CatalogProvider>
          <Routes>
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route path={RESET_PATH} element={<AdminResetPage />} />
            <Route path={REGISTER_PATH} element={<AdminRegisterPage />} />
            <Route path={CONFIRM_PATH} element={<AdminConfirmPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/piramide" element={<PiramideRoute />} />
            <Route path="/marcatura" element={<MarcaturaRoute />} />
            <Route path="/produzione" element={<ProduzionePage />} />
            <Route path="/produzione/grafico" element={<ProduzionePage />} />
            <Route path="/completati" element={<CompletatiPage />} />
            <Route path="*" element={<CalculatorRoute />} />
          </Routes>
        </CatalogProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
