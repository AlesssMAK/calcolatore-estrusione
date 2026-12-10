import { useEffect, useRef, useState } from 'react';
import { useFitsInRow } from '../hooks/useFitsInRow';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import GlobalSettingsPanel from './GlobalSettingsPanel';
import WeekendBanner from './WeekendBanner';
import OrdersList from './OrdersList';
import CompanyResultsButton from './CompanyResultsButton';
import type { CompanyCalc } from '../lib/sharedCalc';
import SavedCalculationsButton from './SavedCalculationsButton';
import FloatingActions from './FloatingActions';
import { TextModeContext } from '../contexts/textMode';
import { SaveIcon, SearchIcon } from './ActionIcons';

const FORM_ID = 'calc-form';
import { calculateSchedule } from '../utils/calculator';
import { useCatalog } from '../contexts/CatalogContext';
import { buildFormSchema } from '../formSchema';
import type { FormValues } from '../formSchema';
import type {
  CalculatorMode,
  FormMountState,
  Order,
  ProducedEntry,
  ScheduledOrder,
  ScheduleResult,
  ScheduleSnapshot,
} from '../types';
import { SIZE_ENTRY_GROUPS, type SizeEntryField } from '../utils/sizeEntries';
import { revertPiramide } from '../utils/piramideApply';
import { buildEmptyDefaults, genId } from '../utils/defaults';
import QueueBanner from './QueueBanner';
import StopPicker from './StopPicker';
import HaltModal from './HaltModal';
import HoldBanner from './HoldBanner';
import { HaltContext } from '../contexts/halt';
import type { PauseReasonSnapshot } from '../types';
import { liveSchedule } from '../utils/liveSchedule';
import {
  differsFromNatural,
  interruptWith,
  isPerSize,
  naturalSequence,
  prioritizeStep,
  queueStatus,
  resolveSequence,
  toQueue,
  type SeqStep,
} from '../utils/queue';
import { clearDraft, draftKey, saveDraft } from '../lib/formDraft';
import { splitCompleted } from '../utils/advance';
import type { Restamped } from '../utils/restamp';
import {
  deriveLabel,
  saveCalculation,
  type SavedCalculation,
} from '../lib/calcHistory';
import type { FieldErrors } from 'react-hook-form';

interface Props {
  mode: CalculatorMode;
  settingsOpen: boolean;
  onSettingsErrors: () => void;
  /** `keepCompleted` = the "Ricalcola" button was used (keep completed orders
   *  in the result); false/omitted = plain "Calcola" (fresh, drop completed).
   *  `values` are the submitted inputs, carried up so the parent can persist a
   *  consistent {values, result} pair for the share-link feature. */
  onResult: (
    result: ScheduleResult,
    values: FormValues,
    keepCompleted?: boolean,
    /** Orders that were fully produced this submit — split out of the form and
     *  shown as completed rows in the results. */
    newlyCompleted?: ScheduledOrder[],
    /** The working schedule + buffers the result was computed on. */
    computedOn?: ScheduleSnapshot,
    /** The progress was brought up to now (`freshen`). */
    restamped?: boolean,
    /** Completed orders back in the form (`freshen`: the start moved to later). */
    undone?: ReadonlySet<string>,
  ) => void;
  onRequestReset: () => void;
  /** Called after a successful submit with the saved entry's id, so the parent
   *  can refresh the dropdown and keep editing the same slot. */
  onSaved?: (savedId: string) => void;
  /** Called when the user picks an entry from the "Salvati" dropdown — the
   *  parent refills the form with the saved inputs and shows the result below.
   *  Switches tab if the saved mode differs from the current one. */
  onRestore?: (entry: SavedCalculation) => void;
  /** 🔄 in the saved list: flip an entry between fixed and tracking. */
  onToggleTracking?: (entry: SavedCalculation) => void;
  /** Bump from parent to force the saved-list to re-read history when reopened. */
  savedRefreshKey?: number;
  /** When restoring a saved calculation, the form mounts pre-filled with these
   *  inputs so the user can tweak and recalculate. Undefined → empty defaults. */
  initialValues?: FormValues;
  /** Id of the saved entry the form is currently bound to (from a restore or a
   *  previous save). When set, submitting updates that entry in place instead
   *  of creating a duplicate. */
  editingId?: string;
  /** Completed (done) orders carried alongside the advanced view; kept on the
   *  entry when recomputing a tracked calc (there are completed rows). */
  completedRows?: ScheduledOrder[];
  /** True when the tracked calc has completed orders → "Calcola" keeps them. */
  hasCompleted?: boolean;
  /** Show per-order / per-size "✓ Completa" buttons (only meaningful when
   *  tracking a saved/shared calc). */
  canComplete?: boolean;
  /** Register the "mark fully produced" action so the results panel (a sibling
   *  of the form) can trigger it too. Called with the current handler on mount
   *  and null on unmount. */
  registerComplete?: (
    fn: ((orderId: string, sizeIdx?: number) => void) | null,
  ) => void;
  /** Register "set this size's produced count" for the active-order modal
   *  (a sibling of the form). Called with the handler on mount, null on unmount. */
  registerSetProduced?: (
    fn: ((orderIdx: number, sizeIdx: number, produced: number) => void) | null,
  ) => void;
  /** Register a read of the form's values as they are (the search, a sibling
   *  of the form, looks through its orders). Null on unmount. */
  registerGetValues?: (fn: (() => FormValues) | null) => void;
  /** Whether the form holds changes not saved yet (a pull waits for them). */
  registerHasEdits?: (fn: (() => boolean) | null) => void;
  /** Register opening «Organizza» on the completed orders (the results'
   *  «↩ Ripristina»). Null when there's no «Organizza» here. */
  registerOrganize?: (fn: (() => void) | null) => void;
  /** Before a submit of a tracked calc: what wasn't changed by hand brought
   *  to where production stands now (null: nothing to change). */
  freshen?: (values: FormValues) => Restamped | null;
  /** The order+size in production while viewing a saved calc — collapses the
   *  other orders/sizes in the form. Null → no collapse. */
  activeLoc?: { orderIdx: number; sizeIdx: number } | null;
  /** Publish / unpublish a saved entry to the company shared list. */
  onPublish?: (
    entry: SavedCalculation,
    mode: 'view' | 'edit' | 'off',
  ) => void | Promise<void>;
  /** Open a company-published result (restored as a synced doc). */
  onOpenCompany?: (calc: CompanyCalc) => void;
  /** Remove a result from the company list (unpublish; author only). */
  onDeleteCompany?: (calc: CompanyCalc) => void | Promise<void>;
  /** "Report" at the bottom of the company list. */
  onOpenReport?: () => void;
  /** ⏸ / ▶ of a result in the company list. */
  onToggleCompanyRunning?: (calc: CompanyCalc) => Promise<CompanyCalc | null>;
  /** Opening Salvati refreshed the originals' Produzione status. */
  onProductionChecked?: () => void;
  /** «Cerca» (with the form's buttons): this calc and the company's
   *  Produzione. */
  onSearch?: () => void;
  /** «Grafico» over the form (hidden under it): no pinned buttons. */
  chartOpen?: boolean;
  /** A company calc published "view only" that this device can't edit: no
   *  modification controls, inputs locked, and "Calcola" becomes "Aggiungi ai
   *  Salvati" (an editable copy). */
  readOnly?: boolean;
  /** Copy the read-only calc into Salvati as an editable entry and open it. */
  onAddToSaved?: () => void;
  /** What the form mounts with. 'unsaved' — work not saved yet (a restored
   *  draft, a Piramide import, completed orders brought back): kept as a draft
   *  until "Calcola". 'recompute' — a change applied for the user (a Piramide
   *  result for its order, "Annulla Piramide"): recomputed + saved right away.
   *  'saved' (default) — the saved state; only changes on top make a draft. */
  mountState?: FormMountState;
  /** Remount the form with these values and recompute + save them at once. */
  onRecompute?: (values: FormValues) => void;
  /** There's a result to look at → the pinned "Risultati" is active. */
  hasResult: boolean;
  /** Down to the results, under the form (the pinned "Risultati"). */
  onOpenResults: () => void;
  /** "Calcola" saves to Salvati (default). False for a calc kept elsewhere —
   *  the live Produzione version — which is never stored on this device. */
  persist?: boolean;
  /** The jump to an order's result (a tap on its open card), when it has one. */
  openResultFor?: (orderId: string) => (() => void) | undefined;
  /** Orders to open, coming from their result or brought back. */
  revealOrder?: { ids: string[]; n: number } | null;
  /** Opens these orders in the form, and brings them on screen. */
  onRevealOrders?: (ids: string[]) => void;
}

function CalculatorForm({
  mode,
  settingsOpen,
  onSettingsErrors,
  onResult,
  onRequestReset,
  onSaved,
  onRestore,
  onToggleTracking,
  savedRefreshKey,
  initialValues,
  editingId,
  completedRows,
  hasCompleted,
  canComplete,
  registerComplete,
  registerSetProduced,
  registerGetValues,
  registerHasEdits,
  registerOrganize,
  freshen,
  chartOpen,
  activeLoc,
  openResultFor,
  revealOrder,
  onRevealOrders,
  onPublish,
  onOpenCompany,
  onDeleteCompany,
  onOpenReport,
  onToggleCompanyRunning,
  onProductionChecked,
  onSearch,
  readOnly = false,
  onAddToSaved,
  mountState = 'saved',
  onRecompute,
  persist = true,
  hasResult,
  onOpenResults,
}: Props) {
  'use no memo';
  const { t } = useTranslation();
  const { company, settings: catalogSettings } = useCatalog();

  const methods = useForm<FormValues>({
    resolver: zodResolver(buildFormSchema(mode)),
    defaultValues: initialValues ?? buildEmptyDefaults(mode),
    mode: 'onBlur',
    reValidateMode: 'onChange',
  });

  // react-hook-form fills an input whose value is undefined with the *default*
  // value at the same path — the orders as they were when the form mounted.
  // After a size / order is inserted, removed or moved, that path holds another
  // item, so a new empty size showed (and took) the data of the size that used
  // to sit there. Every initial value already lives in the form values, so the
  // orders' defaults are dropped once mounted: an empty field stays empty.
  // (Field arrays read the defaults only before mount; isDirty isn't used.)
  useEffect(() => {
    (methods.control._defaultValues as Partial<FormValues>).orders = [];
  }, [methods]);

  // No orders left (e.g. a reopened calc whose orders are all completed) →
  // nothing to compute: "Calcola" stays visible but inactive until one is added.
  const orders = useWatch({ control: methods.control, name: 'orders' });
  const noOrders = (orders?.length ?? 0) === 0;
  // ▶ / ⏹ only make sense with 2+ production steps (sizes / orders).
  const canPrioritize = naturalSequence(orders ?? []).length > 1;

  const [submitError, setSubmitError] = useState<string | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  // Which submit button was pressed: "Ricalcola" keeps completed orders in the
  // saved result, plain "Calcola" drops them. Read in onSubmit, reset after.
  const keepCompletedRef = useRef(false);
  // Set by "✓ Completa": skip the scroll-to-results after the recompute.
  const stayInPlaceRef = useRef(false);
  // Completed orders brought back in «Organizza»: out of the completed ones
  // with the recompute. Read in onSubmit, reset after.
  const backRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  // A single "Calcola": keeps already-completed orders whenever the tracked calc
  // has them (recompute of a saved calc), starts clean for a fresh calc (none
  // to keep). Shared by the inline and the pinned floating button.
  const armCalculate = () => {
    keepCompletedRef.current = !!hasCompleted;
  };

  // Pin an icon-only copy of the action buttons while the real ones are out of
  // view (above or below the viewport).
  const actionsRef = useRef<HTMLDivElement>(null);
  const [showFloating, setShowFloating] = useState(false);
  useEffect(() => {
    const node = actionsRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(([entry]) =>
      setShowFloating(!entry.isIntersecting),
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);
  // The results under the form fill the upper half of the screen: the pinned
  // "Risultati" (the only way down to them) has nothing to do there.
  const [onResults, setOnResults] = useState(false);
  useEffect(() => {
    const node = hasResult ? document.getElementById('results') : null;
    if (!node) return;
    const obs = new IntersectionObserver(
      ([entry]) => setOnResults(entry.isIntersecting),
      { rootMargin: '0px 0px -50% 0px' },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [hasResult]);
  // The buttons stand in a row only while they all fit at their own width
  // (gap-3); otherwise a full-width column, as on a phone — never squeezed.
  const actionsInRow = useFitsInRow(actionsRef, 12);

  // Autosave a crash-safety draft as the form changes (debounced) — only for
  // unfinished work: while the form differs from its saved state (what it was
  // opened with, or the last "Calcola"). Back to that state → the draft goes.
  // It's restored on a genuine relaunch and cleared on a deliberate reload /
  // reset / opening a saved calc elsewhere. Null baseline = nothing saved yet.
  const draftTimerRef = useRef<number | null>(null);
  const savedKeyRef = useRef<string | null>(null);
  const mountedRef = useRef(false);
  useEffect(() => {
    if (mountedRef.current) return; // once (StrictMode re-runs effects)
    mountedRef.current = true;
    if (mountState === 'saved') {
      savedKeyRef.current = draftKey(methods.getValues());
      return;
    }
    // Not saved yet → a draft until "Calcola" (or until the recompute below
    // saves it; an invalid form simply stays a draft).
    saveDraft({ values: methods.getValues(), mode, editingId });
    if (mountState === 'recompute') recomputeInPlace();
    // Once, for the values the form mounted with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const sub = methods.watch((values) => {
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current);
      }
      draftTimerRef.current = window.setTimeout(() => {
        // A view-only company calc can't be changed — nothing to keep; the
        // live Produzione version isn't kept on this device at all.
        if (readOnly || !persist) return;
        if (draftKey(values) === savedKeyRef.current) clearDraft();
        else saveDraft({ values: values as FormValues, mode, editingId });
      }, 500);
    });
    return () => {
      sub.unsubscribe();
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current);
      }
    };
  }, [methods, mode, editingId, readOnly, persist]);

  const showError = (msg: string) => {
    setSubmitError(msg);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setSubmitError(null);
      hideTimerRef.current = null;
    }, 4000);
  };

  const onSubmit = (entered: FormValues) => {
    setSubmitError(null);
    // Open for long: the progress as it stands now where it wasn't changed.
    const fresh = freshen?.(entered) ?? null;
    const submitted = fresh ? fresh.values : entered;
    const keepCompleted = keepCompletedRef.current;
    keepCompletedRef.current = false;
    const stayInPlace = stayInPlaceRef.current;
    stayInPlaceRef.current = false;
    // A company's settings (schedule + buffers) are the source of truth when a
    // company link is active; otherwise fall back to the local settings.
    const scheduleOf = (orders: FormValues['orders']) =>
      calculateSchedule(submitted.settings, orders, {
        mode,
        schedule: company ? catalogSettings.schedule : undefined,
        warmupMinutes: company ? catalogSettings.warmupMinutes : undefined,
        shutdownMinutes: company ? catalogSettings.shutdownMinutes : undefined,
      });
    const schedule = scheduleOf(submitted.orders);
    // A custom queue whose re-arranged sizes are all produced no longer changes
    // anything (what's left runs in form order) → it switches itself off.
    let values = submitted;
    const queue = submitted.settings.queue;
    if (queue && !queueStatus(queue, submitted.orders, schedule).active) {
      values = {
        ...submitted,
        settings: { ...submitted.settings, queue: undefined },
      };
      methods.setValue('settings.queue', undefined);
    }
    // Split fully-produced orders out of the editable queue: they become
    // completed rows (shown done in the results, at their last-working-moment
    // time) and leave the form; a block's pause stays with its last order left.
    const split = splitCompleted(
      values.orders,
      schedule,
      values.settings.gapMode,
      scheduleOf,
    );
    // Made by now as planned → the times it ran, not a moment of this submit.
    const newlyCompleted = fresh
      ? split.completed.map((r) => {
          const ran = fresh.done.get(r.order.id);
          return ran ? { ...ran, blockOrderIds: r.blockOrderIds } : r;
        })
      : split.completed;
    const outValues: FormValues =
      newlyCompleted.length > 0 ? { ...values, orders: split.orders } : values;
    const outSchedule: ScheduleResult = split.result;
    // Snapshot the *effective* schedule + buffers so the saved calc can be
    // advanced to "now" / recalculated later without depending on (possibly
    // changed) company settings. Mirrors what calculateSchedule just used.
    const snapshot: ScheduleSnapshot = {
      weekend: values.settings.weekend,
      schedule: (company ? catalogSettings.schedule : undefined) ?? null,
      warmupMinutes:
        (company ? catalogSettings.warmupMinutes : values.settings.warmupMinutes) ??
        0,
      shutdownMinutes:
        (company
          ? catalogSettings.shutdownMinutes
          : values.settings.shutdownMinutes) ?? 0,
      noLimits: !!values.settings.noLimits,
      lineOnAt: values.settings.lineOnAt,
    };
    const back = backRef.current;
    backRef.current = [];
    const undone =
      back.length > 0 ? new Set([...(fresh?.undone ?? []), ...back]) : fresh?.undone;
    onResult(outSchedule, outValues, keepCompleted, newlyCompleted, snapshot, !!fresh, undone);
    // Persist the computed result so the user can re-open it from the
    // "Salvati" dropdown without recalculating. Best-effort: storage errors
    // are swallowed inside `saveCalculation`. Not for a calc kept elsewhere
    // (the live Produzione version).
    if (persist) {
      try {
        // Persist the active queue + the accumulated completed rows (prior
        // ones kept only on "Ricalcola", plus any split off this submit).
        const combinedCompleted = [
          ...(keepCompleted ? (completedRows ?? []).filter((r) => !undone?.has(r.order.id)) : []),
          ...newlyCompleted,
        ];
        const saved = saveCalculation(
          outSchedule,
          outValues,
          snapshot,
          deriveLabel(schedule),
          catalogSettings.maxSavedResults,
          catalogSettings.savedRetentionDays,
          editingId,
          combinedCompleted.length ? combinedCompleted : undefined,
        );
        onSaved?.(saved.id);
      } catch {
        /* never block submit on storage failure */
      }
    }
    // Saved → no unfinished work left; later edits compare against this.
    savedKeyRef.current = draftKey(methods.getValues());
    clearDraft();
    // "✓ Completa" recomputes in place — the user stays where they tapped.
    if (!stayInPlace) onOpenResults();
  };

  const onInvalid = (errors: FieldErrors<FormValues>) => {
    if (errors.settings) {
      onSettingsErrors();
    }
    showError(t('validation.fillRequired'));
    const scrollToError = () => {
      const firstError = document.querySelector(
        '[aria-invalid="true"], [data-form-error]',
      );
      if (firstError instanceof HTMLElement) {
        firstError.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(scrollToError),
    );
  };

  // Mark an order (or a single size of it) as fully produced, then recompute
  // keeping already-completed rows (like "Ricalcola"). Used by the per-order /
  // per-size "✓ Completa" buttons in both the form and the results panel.
  const completeItem = (orderId: string, sizeIdx?: number) => {
    const orders = methods.getValues('orders');
    const idx = orders.findIndex((o) => o?.id === orderId);
    if (idx < 0) return;
    const o = orders[idx];
    if (o.useTotalLength) {
      // No per-size split — mark all meters produced (1 m-unit batch).
      const meters = Math.round(o.totalLengthM ?? 0);
      if (mode === 'profiles') {
        methods.setValue(`orders.${idx}.producedProfiles`, [{ value: meters }], {
          shouldDirty: true,
        });
      } else {
        methods.setValue(`orders.${idx}.producedSheets`, [{ value: meters }], {
          shouldDirty: true,
        });
      }
      methods.setValue(`orders.${idx}.producedItemLength`, [{ value: 1000 }], {
        shouldDirty: true,
      });
    } else {
      const sizes = o.sizes ?? [];
      const field =
        mode === 'profiles'
          ? (`orders.${idx}.producedProfiles` as const)
          : (`orders.${idx}.producedSheets` as const);
      const cur =
        (methods.getValues(field) as
          | { sizeIndex?: number; value?: number }[]
          | undefined) ?? [];
      // Fill the targeted size (or all, when sizeIdx is undefined) to its total;
      // keep whatever was already entered for the other sizes.
      const next = sizes.map((s, i) =>
        sizeIdx === undefined || sizeIdx === i
          ? { sizeIndex: i, value: s?.sheets ?? 0 }
          : (cur[i] ?? { sizeIndex: i, value: undefined }),
      );
      methods.setValue(field, next, { shouldDirty: true });
    }
    keepCompletedRef.current = true;
    stayInPlaceRef.current = true;
    void methods.handleSubmit(onSubmit, (errs) => {
      stayInPlaceRef.current = false;
      onInvalid(errs);
    })();
  };

  // Recompute in place (no scroll) — after a queue change from the editor / ▶.
  // `reveal`: orders then shown in the form (just made in «Organizza»; what
  // they lack, if anything, shown too).
  const recomputeInPlace = (reveal: string[] = []) => {
    keepCompletedRef.current = !!hasCompleted;
    stayInPlaceRef.current = true;
    const show = () => {
      if (reveal.length) onRevealOrders?.(reveal);
    };
    void methods.handleSubmit(
      (values) => {
        onSubmit(values);
        show();
      },
      (errs) => {
        stayInPlaceRef.current = false;
        show();
        onInvalid(errs);
      },
    )();
  };

  // A custom queue points at sizes by a stable uid — give one to any size that
  // came without (older calcs, scanner / Piramide imports).
  const ensureSizeUids = () => {
    methods.getValues('orders').forEach((o, oi) =>
      o?.sizes?.forEach((s, si) => {
        if (!s?.uid) methods.setValue(`orders.${oi}.sizes.${si}.uid`, genId());
      }),
    );
  };

  // After «Organizza»: recompute when the form can be computed — or, with
  // orders made / brought back there, anyway, those then shown.
  const recomputeOrganized = (made: string[], back: string[]) => {
    if (made.length || back.length || liveSchedule(methods.getValues(), mode)) {
      backRef.current = back;
      recomputeInPlace([...made, ...back]);
    }
  };

  // Store a production sequence as the custom queue (or drop it when it's just
  // the form order), then recompute (see recomputeOrganized; `back`:
  // completed orders brought back there).
  const applyQueue = (seq: SeqStep[], made: string[] = [], back: string[] = []) => {
    ensureSizeUids();
    const values = methods.getValues();
    methods.setValue(
      'settings.queue',
      differsFromNatural(seq, values.orders)
        ? toQueue(seq, values.orders)
        : undefined,
      { shouldDirty: true },
    );
    recomputeOrganized(made, back);
  };

  // «Organizza › Disposizione» applied: the same, without the queue.
  const applyLayout = (made: string[], back: string[] = []) =>
    recomputeOrganized(made, back);

  // ▶ "Senza coda": produce this size next — right after the one in production
  // (that one finishes first), or first when nothing has started yet.
  const prioritizeSize = (orderIdx: number, sizeIdx: number) => {
    const values = methods.getValues();
    const order = values.orders[orderIdx];
    if (!order) return;
    const step: SeqStep = {
      orderIdx,
      sizeIdx: isPerSize(order) ? sizeIdx : null,
    };
    const live = liveSchedule(values, mode);
    const seq = live
      ? prioritizeStep(values.settings.queue, values.orders, live, step)
      : [
          step,
          ...resolveSequence(values.settings.queue, values.orders).filter(
            (s) => s.orderIdx !== step.orderIdx || s.sizeIdx !== step.sizeIdx,
          ),
        ];
    applyQueue(seq);
  };

  // ⏹ "Ferma produzione" on the size in production: pick what's really running
  // now — it becomes the active size, the stopped one resumes right after it.
  const [stopOpen, setStopOpen] = useState(false);
  const activeStep: SeqStep | null =
    activeLoc && orders?.[activeLoc.orderIdx]
      ? {
          orderIdx: activeLoc.orderIdx,
          sizeIdx: isPerSize(orders[activeLoc.orderIdx])
            ? activeLoc.sizeIdx
            : null,
        }
      : null;
  // "Ferma fino a…" on the size in production (a tracked calc in step with
  // production): the line stops now — what's made stays — and the rest waits
  // until the moment picked. Changed / resumed from the banner over the orders.
  const [haltOpen, setHaltOpen] = useState(false);
  const frozen = useWatch({ control: methods.control, name: 'settings.frozen' });
  const hold = useWatch({ control: methods.control, name: 'settings.hold' });
  const holdRunning = !!hold && new Date(hold.until).getTime() > Date.now();
  const canHalt = !!canComplete && !readOnly && !frozen;
  const applyHold = (until: Date, reason?: PauseReasonSnapshot) => {
    methods.setValue(
      'settings.hold',
      {
        from: holdRunning ? hold.from : new Date().toISOString(),
        until: until.toISOString(),
        reason,
      },
      { shouldDirty: true },
    );
    recomputeInPlace();
  };
  const resumeNow = () => {
    methods.setValue('settings.hold', undefined, { shouldDirty: true });
    methods.setValue('settings.resumeAt', undefined, { shouldDirty: true });
    recomputeInPlace();
  };

  const switchActiveTo = (target: SeqStep) => {
    if (!activeStep) return;
    const values = methods.getValues();
    const live = liveSchedule(values, mode);
    if (!live) return;
    // Something runs now → no pause is holding the work any more.
    methods.setValue('settings.resumeAt', undefined, { shouldDirty: true });
    applyQueue(
      interruptWith(values.settings.queue, values.orders, live, activeStep, target),
    );
  };

  // Active-order modal: set the produced count of one size to exactly what was
  // typed, then recompute in place. The total goes on the size's first produced
  // row; its other rows and its pallets/packages count are cleared, so nothing
  // else adds to it. Sizes-mode orders only (total-meters has no per-size count).
  const setProducedForSize = (
    orderIdx: number,
    sizeIdx: number,
    produced: number,
  ) => {
    const order = methods.getValues(`orders.${orderIdx}`);
    if (!order || order.useTotalLength) return;
    const group: readonly SizeEntryField[] =
      mode === 'profiles' ? SIZE_ENTRY_GROUPS[1] : SIZE_ENTRY_GROUPS[0];
    const path = (name: SizeEntryField) =>
      `orders.${orderIdx}.${name}` as `orders.${number}.${SizeEntryField}`;
    const arrays = group.map((name) => [
      ...((methods.getValues(path(name)) ?? []) as (ProducedEntry | undefined)[]),
    ]);
    // Align the parallel arrays (fill holes), then find this size's rows.
    const len = Math.max(...arrays.map((a) => a.length));
    const tagAt = (p: number) =>
      arrays.find((a) => a[p]?.sizeIndex != null)?.[p]?.sizeIndex ?? p;
    for (let p = 0; p < len; p++) {
      const tag = tagAt(p);
      arrays.forEach((a) => {
        if (!a[p]) a[p] = { value: undefined, sizeIndex: tag };
      });
    }
    const rows = arrays[0].flatMap((_, p) => (tagAt(p) === sizeIdx ? [p] : []));
    if (rows.length === 0) {
      arrays.forEach((a) => a.push({ value: undefined, sizeIndex: sizeIdx }));
      rows.push(arrays[0].length - 1);
    }
    const count = arrays[0];
    const total = arrays[arrays.length - 1]; // pallets / packages produced
    rows.forEach((p, k) => {
      count[p] = { ...count[p], sizeIndex: sizeIdx, value: k === 0 ? produced : undefined };
      total[p] = { ...total[p], sizeIndex: sizeIdx, value: undefined };
    });
    group.forEach((name, i) =>
      methods.setValue(path(name), arrays[i] as ProducedEntry[], {
        shouldDirty: true,
      }),
    );
    // Setting the whole array doesn't refresh inputs already on screen (the
    // size's Calcolo Avanzato rows) — set their leaf values too so the form
    // shows what was saved.
    const countName = group[0];
    const totalName = group[group.length - 1];
    rows.forEach((p) => {
      methods.setValue(
        `${path(countName)}.${p}.value` as `orders.${number}.${SizeEntryField}.${number}.value`,
        count[p]?.value,
      );
      methods.setValue(
        `${path(totalName)}.${p}.value` as `orders.${number}.${SizeEntryField}.${number}.value`,
        undefined,
      );
    });
    recomputeInPlace();
  };

  // "Annulla Piramide": the order goes back to its sizes from before Piramide
  // (what's produced since stays, by length) and the calc is recomputed + saved.
  // Through a remount, so the size rows on screen are rebuilt from scratch.
  const revertOrderPiramide = (orderIdx: number) => {
    const values = methods.getValues();
    const order = values.orders[orderIdx];
    if (!order || !onRecompute) return;
    onRecompute({
      ...values,
      orders: values.orders.map((o, i) =>
        i === orderIdx ? (revertPiramide(o as Order) as typeof o) : o,
      ),
    });
  };

  // Keep the registered handler pointing at the latest closure (so it uses the
  // current editingId / settings) while exposing a stable function reference.
  const completeRef = useRef(completeItem);
  completeRef.current = completeItem;
  useEffect(() => {
    if (!registerComplete) return;
    const fn = (orderId: string, sizeIdx?: number) =>
      completeRef.current(orderId, sizeIdx);
    registerComplete(fn);
    return () => registerComplete(null);
  }, [registerComplete]);
  const setProducedRef = useRef(setProducedForSize);
  setProducedRef.current = setProducedForSize;
  useEffect(() => {
    if (!registerSetProduced) return;
    registerSetProduced((o, s, n) => setProducedRef.current(o, s, n));
    return () => registerSetProduced(null);
  }, [registerSetProduced]);
  useEffect(() => {
    if (!registerGetValues) return;
    registerGetValues(() => methods.getValues());
    return () => registerGetValues(null);
  }, [registerGetValues, methods]);
  useEffect(() => {
    if (!registerHasEdits) return;
    registerHasEdits(
      () =>
        savedKeyRef.current === null ||
        draftKey(methods.getValues()) !== savedKeyRef.current,
    );
    return () => registerHasEdits(null);
  }, [registerHasEdits, methods]);

  return (
    <FormProvider {...methods}>
      <form
        id={FORM_ID}
        onSubmit={(e) => {
          void methods.handleSubmit(onSubmit, onInvalid)(e);
        }}
        className="space-y-4 sm:space-y-5"
        noValidate
      >
        <WeekendBanner />
        <QueueBanner mode={mode} />
        <HoldBanner
          onChange={canHalt ? () => setHaltOpen(true) : undefined}
          onResume={canHalt ? resumeNow : undefined}
        />
        {settingsOpen && !readOnly && (
          <GlobalSettingsPanel />
        )}
        {/* Read-only (view-only company calc): modification controls hidden
            via .calc-readonly (index.css); typing / pasting / dropping into
            the inputs is blocked too (Tab still moves focus). */}
        <div
          className={readOnly ? 'calc-readonly' : undefined}
          onKeyDownCapture={
            readOnly
              ? (e) => {
                  const tag = (e.target as HTMLElement).tagName;
                  if (
                    (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') &&
                    e.key !== 'Tab'
                  ) {
                    e.preventDefault();
                  }
                }
              : undefined
          }
          onPasteCapture={readOnly ? (e) => e.preventDefault() : undefined}
          onDropCapture={readOnly ? (e) => e.preventDefault() : undefined}
        >
          {/* A tracked calc (Salvati / Produzione): values as text, a field
              on a tap. */}
          <TextModeContext.Provider value={!!canComplete}>
          <HaltContext.Provider
            value={canHalt && activeStep ? () => setHaltOpen(true) : undefined}
          >
          <OrdersList
            mode={mode}
            onComplete={canComplete && !readOnly ? completeItem : undefined}
            // ▶ belongs to production tracking — only on a calc reopened from
            // Salvati / Azienda, not while filling a fresh form.
            onPrioritize={
              canComplete && canPrioritize && !readOnly
                ? prioritizeSize
                : undefined
            }
            onStopActive={
              activeStep && canPrioritize && !readOnly
                ? () => setStopOpen(true)
                : undefined
            }
            activeLoc={activeLoc}
            editingId={editingId}
            onRevertPiramide={
              onRecompute && !readOnly ? revertOrderPiramide : undefined
            }
            openResultFor={openResultFor}
            revealOrder={revealOrder}
            onApplyQueue={readOnly ? undefined : applyQueue}
            onLayoutApplied={readOnly ? undefined : applyLayout}
            completed={completedRows}
            registerOrganize={registerOrganize}
          />
          </HaltContext.Provider>
          </TextModeContext.Provider>
        </div>

        <div
          ref={actionsRef}
          data-row={actionsInRow || undefined}
          className="group/actions no-print flex flex-col gap-2 data-row:flex-row data-row:items-center data-row:justify-end data-row:gap-3"
        >
          {onRestore && (
            <SavedCalculationsButton
              onRestore={onRestore}
              onToggleTracking={onToggleTracking}
              refreshKey={savedRefreshKey}
              onPublish={onPublish}
              onProductionChecked={onProductionChecked}
            />
          )}
          {onOpenCompany && (
            <CompanyResultsButton
              onOpen={onOpenCompany}
              onDelete={onDeleteCompany}
              refreshKey={savedRefreshKey}
              onOpenReport={onOpenReport}
              onToggleRunning={onToggleCompanyRunning}
            />
          )}
          {onSearch && (
            // (a column: last, under Salvati / Azienda — their `order-3`)
            <button
              type="button"
              onClick={onSearch}
              className="order-4 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600 group-data-row/actions:order-0 group-data-row/actions:w-auto"
            >
              <SearchIcon className="h-4 w-4" />
              {t('search.open')}
            </button>
          )}
          {readOnly ? (
            // Nothing to recompute on a read-only company calc — instead copy
            // it into Salvati, where it can be edited.
            <button
              type="button"
              onClick={onAddToSaved}
              className="order-1 inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 focus:ring-2 focus:ring-brand-200 focus:outline-none group-data-row/actions:order-3 group-data-row/actions:w-auto group-data-row/actions:py-2.5"
            >
              <SaveIcon className="h-4 w-4" />
              {t('company.addToSaved')}
            </button>
          ) : (
            <button
              type="submit"
              onClick={armCalculate}
              disabled={noOrders}
              className="order-1 w-full rounded-md bg-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 focus:ring-2 focus:ring-brand-200 focus:outline-none disabled:cursor-not-allowed disabled:bg-neutral-300 disabled:text-white group-data-row/actions:order-3 group-data-row/actions:w-auto group-data-row/actions:py-2.5"
            >
              {t('actions.calculate')} →
            </button>
          )}
          <button
            type="button"
            onClick={onRequestReset}
            className="order-2 w-full rounded-md border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600 group-data-row/actions:order-1 group-data-row/actions:w-auto"
          >
            ↺ {t('actions.reset')}
          </button>
        </div>
      </form>

      {haltOpen && (
        <HaltModal
          hold={holdRunning ? hold : undefined}
          onApply={applyHold}
          onClose={() => setHaltOpen(false)}
        />
      )}

      {stopOpen && activeStep && (
        <StopPicker
          mode={mode}
          stopped={activeStep}
          onClose={() => setStopOpen(false)}
          onPick={switchActiveTo}
        />
      )}

      <FloatingActions
        visible={showFloating && !chartOpen}
        formId={FORM_ID}
        onCalculate={armCalculate}
        calcDisabled={noOrders}
        onAddToSaved={readOnly ? onAddToSaved : undefined}
        onReset={onRequestReset}
        onOpenResults={hasResult && onResults ? undefined : onOpenResults}
        resultsDisabled={!hasResult}
        onRestore={onRestore}
        onToggleTracking={onToggleTracking}
        savedRefreshKey={savedRefreshKey}
        onPublish={onPublish}
        onProductionChecked={onProductionChecked}
        onOpenCompany={onOpenCompany}
        onDeleteCompany={onDeleteCompany}
        onOpenReport={onOpenReport}
        onToggleCompanyRunning={onToggleCompanyRunning}
        onSearch={onSearch}
      />
      {/* Room under the page so the pinned phone bar never covers the end. */}
      {showFloating && <div aria-hidden className="h-16 sm:hidden" />}

      {submitError && (
        <div
          role="alert"
          className={`no-print fixed left-1/2 z-50 -translate-x-1/2 rounded-md bg-danger px-4 py-2.5 text-sm font-medium text-white shadow-lg ${
            showFloating ? 'bottom-20 sm:bottom-4' : 'bottom-4'
          }`}
        >
          ⚠ {submitError}
        </div>
      )}
    </FormProvider>
  );
}

export default CalculatorForm;
