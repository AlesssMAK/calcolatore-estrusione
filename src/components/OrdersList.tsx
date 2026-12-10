import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  useFieldArray,
  useFormContext,
  useWatch,
  type FieldErrors,
  type UseFormGetValues,
  type UseFormSetValue,
} from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import OrderNumberTag from './OrderNumberTag';
import SortableItem, { type SortableRenderArgs } from './SortableItem';
import type { TFunction } from 'i18next';
import type { FormValues } from '../formSchema';
import type { CalculatorMode, Order, ScheduledOrder } from '../types';
import { restoreIntoBlocks } from '../utils/advance';
import { completeIn, uncompleteIn, unrestoreIn } from '../utils/organizeStage';
import { genId, makeEmptyOrder, makeEmptySize } from '../utils/defaults';
import {
  SIZE_ENTRY_GROUPS,
  insertMap,
  moveMap,
  remapSizeGroup,
  removeMap,
  type SizeEntryField,
} from '../utils/sizeEntries';
import {
  blockEndInsert,
  blockIndexes,
  isGapEnabled,
  layoutBlocks,
  leaveBlock,
  moveBlock,
  moveInBlock,
  moveToBlock,
  NO_PAUSE,
  placedCount,
  samePause,
  type Rearrangement,
} from '../utils/blocks';
import MoveToBlockModal, { type BlockParams } from './MoveToBlockModal';
import OrganizeDialog from './OrganizeDialog';
import type { Layout } from './LayoutEditor';
import {
  differsFromNatural,
  resolveSequence,
  type SeqStep,
} from '../utils/queue';
import BlockProductModal from './BlockProductModal';
import type { CatalogProduct } from '../lib/catalog';
import { placeMenu } from '../hooks/useMenuPlacement';
import { useMediaQuery } from '../hooks/useMediaQuery';
import {
  ArrangeIcon,
  CheckIcon,
  CloseIcon,
  HaltIcon,
  MergeGroupIcon,
  MinusIcon,
  PauseIcon,
  PalletIcon,
  PlayIcon,
  PlusIcon,
  SigmaIcon,
  SplitGroupIcon,
  StopIcon,
  TrashIcon,
} from './ActionIcons';
import MarqueeText from './MarqueeText';
import SheetScanner from './SheetScanner';
import { numericSetValueAs } from '../utils/numeric';
import { errorAttrs } from '../utils/errorBubble';
import { isJumpTap, notePress } from '../utils/tapToJump';
import { scrollToTopWithRoom } from '../utils/tailRoom';
import { isTouchScreen } from '../utils/liftOnFocus';
import TapToEdit from './TapToEdit';
import EditNum from './EditNum';
import { TextModeContext } from '../contexts/textMode';
import { HaltContext } from '../contexts/halt';
import { spanTotal, type SpanTotal } from '../utils/spanTotals';
import {
  afterMove,
  groupOf,
  groupRuns,
  mergeAfter,
  splitAfter,
} from '../utils/sizeGroups';
import { useCatalog } from '../contexts/CatalogContext';
import { stashPiramideImport } from '../lib/piramideImport';
import {
  bareEmoji,
  bareIconSize,
  bareNeutral,
  bareOn,
  inputBase,
  labelBase,
} from './formStyles';
import BareButton from './BareButton';
import PauseCard from './PauseCard';
import PalletModal, { type PalletSetupValue } from './PalletModal';
import { useLongPress } from '../hooks/useLongPress';
import { evenPlan, palletPlan, planLabel } from '../utils/palletPlan';
import {
  ProductChangeModal,
  ProductChangeStrip,
  type ProductChangeSides,
} from './ProductChange';
import {
  isProductChange,
  planRename,
  productChangesWithoutPause,
  sameProduct,
  type RenamePlan,
} from '../utils/productChange';
import { CollapsibleSchema } from './piramide/PiramideSchemaView';
import type { OcrRow } from '../lib/ocr';
import { useScheduleResult, useTrackedResult } from '../contexts/trackedResult';
import {
  rowForOrder,
  orderBegun,
  activeStep,
  orderStart,
  resultNow,
  sizeSplitFor,
  sizeTiming,
  totalSplitFor,
} from '../utils/formTiming';
import type { SizePart } from '../utils/splitParts';
import {
  effectiveValue,
  followersToReset,
  type InheritedKey,
} from '../utils/inherit';
import {
  formatDateParts,
  formatDayParts,
  formatDuration,
  formatLength,
  formatShortDateTime,
} from '../utils/format';

// Size-row inputs sit next to the +/−/✓ action buttons. Fixed height so they
// line up with the buttons — 36px on sm+ (= button height), a smaller 32px on
// mobile (with the buttons also shrunk) so the buttons take less room and the
// number fields get more width. Height controls the size, so no vertical pad.
// The field's name is its grey hint: 11px on a phone, so "Lunghezza (mm)" fits
// from 375px; narrower, it ends in "…". Every hint has this size (inputBase,
// the product name / order number fields).
const sizeInputBase =
  'h-8 w-full min-w-0 rounded-md border border-neutral-300 bg-white px-2 text-xs text-ellipsis text-ink shadow-sm transition max-sm:placeholder:text-[11px] focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:h-9 sm:px-3 sm:text-sm';

/** A Calcolo Avanzato count / rate / total in a tracked calc: its value as
 *  text, the field on a tap (TapToEdit). `label`: its name, before it (the
 *  text has no line of names above it). */
const advText = (
  name: string,
  label: string | undefined,
  disabled: boolean,
  field: ReactNode,
) => (
  <TapToEdit
    names={[name]}
    disabled={disabled}
    compact
    render={([v], fmt) => (
      <>
        {label && (
          <span className="min-w-0 truncate text-[11px] text-ink-soft">{label}</span>
        )}
        {/* The produced count stands out (blinking red, as its field). */}
        <EditNum
          name={name}
          className={PRODUCED_COUNT.test(name) ? 'num-blink' : undefined}
        >
          {fmt(v)}
        </EditNum>
      </>
    )}
  >
    {field}
  </TapToEdit>
);
/** A produced count's field (lastre / profili prodotti). */
const PRODUCED_COUNT = /\.produced(Sheets|Profiles)\.\d+\.value$/;

/** The size groups' frames, stepped by a tap (strength) / a hold (fill). */
const GROUP_BORDERS = [
  'border-dashed border-neutral-300',
  'border-dashed border-neutral-500',
  'border-solid border-neutral-500',
];
const GROUP_FILLS = ['', 'bg-brand-50/70', 'bg-amber-50', 'bg-success/5'];

/** A button beside a field: a square of the field's height. */
const squareBtnBase =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-md border text-sm font-medium shadow-sm transition disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:w-9 sm:text-base';

/** A tracked calc's − / + of a row (a size, a Calcolo Avanzato entry): bare
 *  icons, as its other buttons. Two cells of a grid. */
/** An order just made at the end of a block, and how to take it back. */
interface NewInBlock {
  id: string;
  undo: () => void;
}

function BareRowButtons({
  onRemove,
  onAdd,
  removeDisabled,
  removeClassName,
  t,
}: {
  onRemove: () => void;
  onAdd: () => void;
  removeDisabled?: boolean;
  /** The − button's place (a grid column). */
  removeClassName?: string;
  t: TFunction;
}) {
  return (
    <>
      <BareButton
        title={t('orders.removeSize')}
        onClick={onRemove}
        disabled={removeDisabled}
        iconCls="text-ink-soft group-hover/ib:text-danger group-focus-visible/ib:text-danger"
        className={removeClassName}
      >
        <MinusIcon className={bareIconSize} />
      </BareButton>
      <BareButton title={t('orders.addSize')} onClick={onAdd} iconCls={bareOn}>
        <PlusIcon className={bareIconSize} />
      </BareButton>
    </>
  );
}

type OrderError = NonNullable<FieldErrors<FormValues>['orders']>[number];

interface Props {
  mode: CalculatorMode;
  /** When set (tracking a saved/shared calc), renders per-order and per-size
   *  "✓ Completa" buttons that mark that order / size fully produced. */
  onComplete?: (orderId: string, sizeIdx?: number) => void;
  /** ▶ per size: produce it next, out of the queue (custom production order). */
  onPrioritize?: (orderIdx: number, sizeIdx: number) => void;
  /** ⏹ in the active size's Calcolo Avanzato: stop it, pick what really runs. */
  onStopActive?: () => void;
  /** The order+size in production (saved calc). When set, orders other than the
   *  active one collapse to a summary card (click to expand). Null → no collapse. */
  activeLoc?: { orderIdx: number; sizeIdx: number } | null;
  /** Id of the saved calc being edited, if any — passed to Piramide so its
   *  result can round-trip back into the same order. */
  editingId?: string;
  /** "Annulla Piramide" on an order whose sizes came back from Piramide. */
  onRevertPiramide?: (orderIdx: number) => void;
  /** The jump to an order's result (a tap on its open card), when it has one. */
  openResultFor?: (orderId: string) => (() => void) | undefined;
  /** Orders to open, coming from their result or brought back (`n`: each
   *  time anew). */
  revealOrder?: { ids: string[]; n: number } | null;
  /** 🔀 «Ordine Coda» in the header: save a custom production order of the
   *  sizes (and recompute). None: no button (a read-only calc). `made`: the
   *  orders made in «Organizza» meanwhile (then shown in the form). */
  onApplyQueue?: (seq: SeqStep[], made?: string[], back?: string[]) => void;
  /** «Organizza › Disposizione» applied — `made`: the orders made there
   *  (computed with them, then shown in the form); `back`: completed ones
   *  brought back (out of the completed list). */
  onLayoutApplied?: (made: string[], back?: string[]) => void;
  /** The completed orders of a tracked calc: in «Organizza», to bring back. */
  completed?: ScheduledOrder[];
  /** Hands up a way to open «Organizza» on them (null: none here). */
  registerOrganize?: (open: (() => void) | null) => void;
}

/** A product picked / typed for an order: a catalog one carries its parameters. */
interface NewProduct {
  name: string;
  product?: CatalogProduct;
}
/** New values for an order; a listed key set to undefined clears it. */
type OrderPatch = { productName?: string } & Partial<Record<InheritedKey, number | undefined>>;

function OrdersList({
  mode,
  onComplete,
  onPrioritize,
  onStopActive,
  activeLoc,
  editingId,
  onRevertPiramide,
  openResultFor,
  revealOrder,
  onApplyQueue,
  onLayoutApplied,
  completed = [],
  registerOrganize,
}: Props) {
  'use no memo';
  // Orders the user manually expanded from their collapsed summary.
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(
    () => new Set(),
  );
  // The active order moved → fold the manually-expanded ones again.
  const activeOrderIdx = activeLoc?.orderIdx ?? null;
  const [prevActiveOrderIdx, setPrevActiveOrderIdx] = useState(activeOrderIdx);
  if (prevActiveOrderIdx !== activeOrderIdx) {
    setPrevActiveOrderIdx(activeOrderIdx);
    setExpandedOrders(new Set());
  }
  const { t } = useTranslation();
  const {
    formState: { errors },
    control,
    setValue,
    getValues,
    register,
  } = useFormContext<FormValues>();
  // A tracked calc: the order's buttons are bare icons, by its number.
  const textMode = useContext(TextModeContext);

  const { fields, append, insert, remove, move, replace } = useFieldArray({
    control,
    name: 'orders',
  });

  // Coming from their result (or brought back by Ripristina): those orders
  // are open, whatever the collapse — read straight from the prop, as the form
  // remounts on a Ripristina.
  const revealIds = new Set(revealOrder?.ids ?? []);

  // Global product-name field, toggled from the "Ordini in Coda" header (moved
  // here from the settings panel). Open when explicitly shown or already filled.
  const productName = useWatch({ control, name: 'settings.productName' });
  const [showProductName, setShowProductName] = useState(false);
  const productNameHasValue =
    typeof productName === 'string' && productName.length > 0;
  const productNameOpen = showProductName || productNameHasValue;
  const toggleProductName = () => {
    if (productNameOpen) {
      setShowProductName(false);
      setValue('settings.productName', '', { shouldValidate: true });
    } else {
      setShowProductName(true);
    }
  };

  const gapMode = useWatch({ control, name: 'settings.gapMode' });
  const watchedOrders = useWatch({ control, name: 'orders' });
  // «Organizza», next to ✏ in the header: where the orders stand, and the
  // order the sizes are made in — lit while that one is custom.
  const queue = useWatch({ control, name: 'settings.queue' });
  const queueSet =
    !!queue?.length &&
    !!watchedOrders?.length &&
    differsFromNatural(resolveSequence(queue, watchedOrders), watchedOrders);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  // Only for a calc that's open (from Salvati / Produzione): a new one is put
  // together in the order wanted. Kept while a custom order is set, to undo it.
  const showOrganize = !!onApplyQueue && (textMode || queueSet);
  // A tracked calc: each block's end and what's left of it (at its end).
  const tracked = useTrackedResult();

  // Blocks: the orders between two pauses (see utils/blocks). A block's id is
  // its first order's field key, so it stays stable while it moves. New orders
  // not placed in a block yet (always the last ones) wait in a zone under the
  // blocks — unless nothing is placed, then they simply are the queue.
  const allOrders = fields.map((_, i) => watchedOrders?.[i] ?? {});
  const placedN = placedCount(allOrders) || fields.length;
  const blockOf = blockIndexes(allOrders.slice(0, placedN), gapMode);
  const blocks: number[][] = [];
  blockOf.forEach((b, i) => (blocks[b] ??= []).push(i));
  const freeIdx = fields.map((_, i) => i).slice(placedN);
  const multiBlock = blocks.length > 1;
  // A pause closing the last placed order opens a block still empty: a new
  // order goes straight into it, and a new one waiting below can be dropped
  // on that pause card to start it.
  const openBlock =
    placedN > 0 && isGapEnabled(watchedOrders?.[placedN - 1], { gapMode });
  const blockKey = (list: number[]) => `block:${fields[list[0]].id}`;
  // Different products next to each other with no pause (always inside a
  // block): a reminder strip between them.
  const changeAt = new Set(
    productChangesWithoutPause(
      fields.map((_, i) => watchedOrders?.[i] ?? {}),
      gapMode,
    ),
  );
  const sidesAt = (i: number): ProductChangeSides => ({
    idx: i,
    from: watchedOrders?.[i]?.productName ?? '',
    to: watchedOrders?.[i + 1]?.productName ?? '',
  });

  // The pause between two different products can't be removed (every product
  // change stops the line) — its card says so instead.
  const [pauseKept, setPauseKept] = useState<number | null>(null);
  const removePause = (i: number) => {
    if (isProductChange(watchedOrders ?? [], i)) {
      setPauseKept(i);
      return;
    }
    setPauseKept(null);
    setValue(`orders.${i}.gapEnabled`, false, {
      shouldValidate: true,
      shouldDirty: true,
    });
  };
  const indexOfField = (id: unknown) => fields.findIndex((f) => f.id === String(id));
  const isFree = (id: unknown) => indexOfField(id) >= placedN;

  // A dragged block lands among blocks only; a dragged order among the orders
  // — of any block (it then takes that block's parameters), but among the new
  // ones only when it's new itself.
  const sameGroup = (activeId: unknown, id: unknown) => {
    const a = String(activeId);
    const b = String(id);
    // The open block's pause: for a new order only.
    if (b.startsWith('pause:')) return !a.startsWith('block:') && isFree(a);
    if (a.startsWith('block:')) return b.startsWith('block:');
    return !b.startsWith('block:') && (!isFree(b) || isFree(a));
  };
  const collision: CollisionDetection = (args) =>
    closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) =>
        sameGroup(args.active.id, c.id),
      ),
    });

  // Reorder: drag a press-hold handle (mobile / mouse) or the keyboard (focus
  // the handle, Space, arrows, Space). The arrows only step through the same
  // group too — otherwise they'd land on the enclosing block.
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: (event, args) => {
        const all = args.context.droppableContainers;
        const activeId = args.context.active?.id;
        const scoped = {
          getEnabled: () => all.getEnabled().filter((c) => sameGroup(activeId, c.id)),
          get: (id: Parameters<typeof all.get>[0]) => all.get(id),
        } as unknown as typeof all;
        return sortableKeyboardCoordinates(event, {
          ...args,
          context: { ...args.context, droppableContainers: scoped },
        });
      },
    }),
  );

  // Apply a re-arrangement with field-array moves (keeps each order's field
  // key → its expanded / registered state), then re-seat the pauses on the
  // blocks' new last orders. An order moved into a block (`moved`) takes that
  // block's parameters; every other order keeps the speed / cavity it ran at
  // (written in where it inherited them from an order that moved).
  const applyArrangement = (
    r: Rearrangement,
    live: FormValues['orders'],
    moved: { id: string; params: BlockParams }[] = [],
  ) => {
    // A copy: setValue writes into the very order objects the form holds.
    const before = live.map((o) => ({ ...o }));
    const cur = before.map((_, i) => i);
    r.order.forEach((oldIdx, i) => {
      const pos = cur.indexOf(oldIdx);
      if (pos !== i) {
        move(pos, i);
        cur.splice(i, 0, ...cur.splice(pos, 1));
      }
    });
    const opts = { shouldDirty: true, shouldValidate: true };
    r.pauses.forEach((pause, i) => {
      if (samePause(before[r.order[i]], pause, gapMode)) return;
      const next = pause ?? NO_PAUSE;
      setValue(`orders.${i}.gapEnabled`, next.gapEnabled, opts);
      setValue(`orders.${i}.gapAfterMin`, next.gapAfterMin, opts);
      setValue(`orders.${i}.gapUntil`, next.gapUntil, opts);
      setValue(`orders.${i}.gapReason`, next.gapReason, opts);
    });
    const now = getValues('orders').map((o) => ({ ...o }));
    for (const m of moved) {
      const at = now.findIndex((o) => o.id === m.id);
      if (at === -1) continue;
      const { productName, speedMPerMin, cavity } = m.params;
      setValue(`orders.${at}.unplaced`, undefined, opts);
      if (productName?.trim()) setValue(`orders.${at}.productName`, productName, opts);
      if (speedMPerMin !== undefined) {
        setValue(`orders.${at}.speedMPerMin`, speedMPerMin, opts);
        now[at].speedMPerMin = speedMPerMin;
      }
      if (cavity !== undefined) {
        setValue(`orders.${at}.cavity`, cavity, opts);
        now[at].cavity = cavity;
      }
    }
    const movedIds = new Set(moved.map((m) => m.id));
    for (const key of ['speedMPerMin', 'cavity'] as const) {
      const was = new Map(before.map((o, i) => [o.id, effectiveValue(before, i, key)]));
      now.forEach((o, i) => {
        const v = was.get(o.id);
        if (movedIds.has(o.id) || v === undefined) return;
        if (effectiveValue(now, i, key) === v) return;
        setValue(`orders.${i}.${key}`, v, opts);
        now[i][key] = v;
      });
    }
  };

  // Into a block (from another one, or a new order), next to `to`: it takes
  // the block's parameters from its neighbour there — the order above it, or
  // below when it goes first.
  const planMove = (from: number, to: number, after: boolean) => {
    const before = getValues('orders');
    const r = moveToBlock(before, from, to, after, gapMode);
    if (!r) return null;
    const at = r.order.indexOf(from);
    const nb = at > 0 && !r.pauses[at - 1] ? r.order[at - 1] : r.order[at + 1];
    const params: BlockParams = {
      productName: before[nb]?.productName,
      speedMPerMin: effectiveValue(before, nb, 'speedMPerMin'),
      cavity: effectiveValue(before, nb, 'cavity'),
    };
    return { r, before, params };
  };
  // «Organizza › Disposizione»: the blocks laid out anew (the pauses stay on
  // the boundaries, a block left empty goes with its pause), the new orders
  // waiting under them; an order now in another block takes its parameters.
  const applyLayout = (
    layout: number[][],
    freeOrder: number[],
    moved: Map<number, BlockParams>,
  ) => {
    const before = getValues('orders');
    const r = layoutBlocks(before, layout, freeOrder, gapMode);
    if (!r) return;
    applyArrangement(
      r,
      before,
      [...moved].map(([i, params]) => ({ id: before[i].id, params })),
    );
  };
  const placeInBlock = (from: number, to: number, after: boolean) => {
    const plan = planMove(from, to, after);
    if (!plan) return;
    applyArrangement(plan.r, plan.before, [
      { id: plan.before[from].id, params: plan.params },
    ]);
  };

  // Moving an order into another block waits for a confirmation (it takes
  // that block's parameters). Kept by field ids — the form can't change meanwhile.
  const [pendingMove, setPendingMove] = useState<{
    fromId: string;
    toId: string;
    after: boolean;
  } | null>(null);
  const pending = (() => {
    if (!pendingMove) return null;
    const from = indexOfField(pendingMove.fromId);
    const to = indexOfField(pendingMove.toId);
    const plan = from >= 0 && to >= 0 ? planMove(from, to, pendingMove.after) : null;
    if (!plan) return null;
    const name = watchedOrders?.[from]?.productName?.trim();
    const src = blocks[blockOf[from]];
    return {
      from,
      to,
      order: `#${from + 1}${name ? ` ${name}` : ''}`,
      block: blockOf[to] + 1,
      params: plan.params,
      emptied:
        src?.length === 1
          ? {
              n: blockOf[from] + 1,
              withPause: isGapEnabled(watchedOrders?.[from], { gapMode }),
            }
          : null,
      after: pendingMove.after,
    };
  })();

  // A new product for an order (its name field) — see planRename: the first
  // order of a block shared with others asks whether the whole block changes;
  // any other one leaves its block. Every product change stops the line, so
  // "Cambio Prodotto" then asks for the stop where there's none yet.
  const [change, setChange] = useState<ProductChangeSides | null>(null);
  const askStop = (at: number[]) => {
    const orders = getValues('orders') ?? [];
    const open = productChangesWithoutPause(orders, getValues('settings.gapMode'));
    const i = at.find((k) => open.includes(k));
    if (i !== undefined) {
      setChange({
        idx: i,
        from: orders[i].productName ?? '',
        to: orders[i + 1].productName ?? '',
      });
    }
  };
  // A catalog product's speed, and its cavity (profiles, when it has one).
  const catalogParams = ({ product }: NewProduct): OrderPatch => ({
    ...(product ? { speedMPerMin: product.speed_m_per_min } : {}),
    ...(mode === 'profiles' && product?.cavity != null && product.cavity > 0
      ? { cavity: product.cavity }
      : {}),
  });
  // Write new values on some orders; every other order keeps the speed /
  // cavity it ran at (written in where it inherited a changed one).
  const writeOrders = (live: FormValues['orders'], patch: Map<number, OrderPatch>) => {
    const opts = { shouldDirty: true, shouldValidate: true };
    // Copies: setValue writes into the very order objects the form holds.
    const before = live.map((o) => ({ ...o }));
    const now = live.map((o) => ({ ...o }));
    const keys = ['speedMPerMin', 'cavity'] as const;
    patch.forEach((p, i) => {
      if (p.productName !== undefined) setValue(`orders.${i}.productName`, p.productName, opts);
      for (const key of keys) {
        if (!(key in p)) continue;
        setValue(`orders.${i}.${key}`, p[key], opts);
        now[i][key] = p[key];
      }
    });
    for (const key of keys) {
      now.forEach((_, i) => {
        if (key in (patch.get(i) ?? {})) return;
        const v = effectiveValue(before, i, key);
        if (v === undefined || effectiveValue(now, i, key) === v) return;
        setValue(`orders.${i}.${key}`, v, opts);
        now[i][key] = v;
      });
    }
  };
  // An order that moved away: bring it into view.
  const reveal = (id: string) => {
    window.requestAnimationFrame(() => {
      const i = (getValues('orders') ?? []).findIndex((o) => o.id === id);
      document
        .querySelector(`[name="orders.${i}.productName"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };
  // Just this order changes; the speed / cavity it changes carry down to the
  // orders that follow it (a typed name that isn't in the catalog: the name).
  const renamePlain = (idx: number, np: NewProduct) => {
    const before = getValues('orders') ?? [];
    const changed = !sameProduct(before[idx]?.productName, np.name);
    const prevSpeed = effectiveValue(before, idx, 'speedMPerMin');
    const prevCavity = effectiveValue(before, idx, 'cavity');
    const opts = { shouldDirty: true, shouldValidate: true };
    setValue(`orders.${idx}.productName`, np.name, opts);
    if (!np.product) return;
    const { speedMPerMin, cavity } = catalogParams(np);
    setValue(`orders.${idx}.speedMPerMin`, speedMPerMin, opts);
    // A product without a cavity keeps the order's (inherited) one.
    if (cavity !== undefined) setValue(`orders.${idx}.cavity`, cavity, opts);
    carryDown(getValues, setValue, idx, 'speedMPerMin', prevSpeed);
    carryDown(getValues, setValue, idx, 'cavity', prevCavity);
    if (changed) askStop([idx - 1, idx]);
  };
  // The whole block: the new product on every order, its speed / cavity on
  // the first one and inherited by the others.
  const renameBlock = (members: number[], np: NewProduct) => {
    const params = catalogParams(np);
    const patch = new Map<number, OrderPatch>();
    members.forEach((i, k) => {
      const p: OrderPatch = { productName: np.name };
      for (const key of ['speedMPerMin', 'cavity'] as const) {
        if (key in params) p[key] = k === 0 ? params[key] : undefined;
      }
      patch.set(i, p);
    });
    writeOrders(getValues('orders'), patch);
    askStop([members[0] - 1, members[members.length - 1]]);
  };
  // Into the block ending at `to` (same product), last — with its parameters.
  const joinBlock = (idx: number, np: NewProduct, to: number) => {
    const before = getValues('orders');
    const r = moveToBlock(before, idx, to, true, gapMode);
    if (!r) return;
    applyArrangement(r, before, [
      {
        id: before[idx].id,
        params: {
          productName: np.name,
          speedMPerMin: effectiveValue(before, to, 'speedMPerMin'),
          cavity: effectiveValue(before, to, 'cavity'),
        },
      },
    ]);
    reveal(before[idx].id);
  };
  // A block of its own: the first order of a block stays where it is, any
  // other one goes right after its block.
  const renameOut = (idx: number, np: NewProduct, stay: boolean) => {
    let before = getValues('orders');
    let at = idx;
    if (!stay) {
      const r = leaveBlock(before, idx, gapMode);
      if (!r) return renamePlain(idx, np);
      applyArrangement(r, before);
      at = r.order.indexOf(idx);
      before = getValues('orders');
    }
    writeOrders(before, new Map([[at, { productName: np.name, ...catalogParams(np) }]]));
    askStop([at - 1, at]);
    if (!stay) reveal(before[at].id);
  };
  const [pendingRename, setPendingRename] = useState<{
    idx: number;
    np: NewProduct;
    plan: Extract<RenamePlan, { kind: 'ask' }>;
  } | null>(null);
  const renameOrder = (idx: number, np: NewProduct) => {
    const plan = planRename(getValues('orders') ?? [], idx, np.name, gapMode);
    if (plan.kind === 'ask') setPendingRename({ idx, np, plan });
    else if (plan.kind === 'join') joinBlock(idx, np, plan.to);
    else if (plan.kind === 'leave') renameOut(idx, np, false);
    else renamePlain(idx, np);
  };

  // Where a dragged order would land in another block: a line above / below
  // the order it's over.
  const [dropHint, setDropHint] = useState<{ id: string; after: boolean } | null>(null);
  const isBelow = (e: DragMoveEvent | DragEndEvent) => {
    const r = e.active.rect.current.translated;
    const o = e.over?.rect;
    return !!r && !!o && r.top + r.height / 2 > o.top + o.height / 2;
  };
  const crossBlock = (from: number, to: number) =>
    to >= 0 && to < placedN && (from >= placedN || blockOf[from] !== blockOf[to]);
  const handleDragMove = (e: DragMoveEvent) => {
    const a = String(e.active.id);
    const o = e.over ? String(e.over.id) : null;
    const hint =
      o && !a.startsWith('block:') && crossBlock(indexOfField(a), indexOfField(o))
        ? { id: o, after: isBelow(e) }
        : null;
    setDropHint((h) => (h?.id === hint?.id && h?.after === hint?.after ? h : hint));
  };

  const handleDragEnd = (e: DragEndEvent) => {
    setDropHint(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const a = String(active.id);
    const o = String(over.id);
    const before = getValues('orders');
    if (a.startsWith('block:')) {
      const keys = blocks.map(blockKey);
      const r = moveBlock(before.slice(0, placedN), keys.indexOf(a), keys.indexOf(o), gapMode);
      if (r) applyArrangement(r, before);
      return;
    }
    if (o.startsWith('pause:')) {
      // A new order on the open block's pause: it starts that block.
      const from = indexOfField(a);
      if (from >= placedN) {
        move(from, placedN);
        setValue(`orders.${placedN}.unplaced`, undefined, {
          shouldDirty: true,
          shouldValidate: true,
        });
      }
      return;
    }
    const from = indexOfField(a);
    const to = indexOfField(o);
    if (from >= placedN && to >= placedN) {
      move(from, to); // among the new orders
      return;
    }
    if (to >= placedN) return;
    if (!crossBlock(from, to)) {
      const r = moveInBlock(before.slice(0, placedN), from, to, gapMode);
      if (r) applyArrangement(r, before);
      return;
    }
    // A new order just goes in; one from another block asks first.
    if (from >= placedN) placeInBlock(from, to, isBelow(e));
    else setPendingMove({ fromId: a, toId: o, after: isBelow(e) });
  };

  const rootError =
    typeof errors.orders?.message === 'string' ? errors.orders.message : null;

  // After a new order mounts, move focus to its quantity input (Lastre/Profili
  // pz, or the total-length field) instead of the product-name combobox — the
  // name is inherited and stays filled, but the operator's next action is
  // almost always entering the quantity. While the queue carries order numbers
  // the next action is typing this one's, so its number field opens instead.
  const pendingFocusIdx = useRef<number | null>(null);
  const [numberFocusIdx, setNumberFocusIdx] = useState<number | null>(null);

  const appendOrder = () => {
    // A calc being put together: it joins the last block (the open one after
    // a closing pause), each new one until the next pause. A saved calc
    // (opened from Salvati / Produzione) split into blocks, or with one open:
    // it waits under them, in no block, to be dragged into one (the user's
    // choice).
    const waits =
      textMode && (multiBlock || openBlock || freeIdx.length > 0);
    const at = waits ? fields.length : placedN;
    const last = watchedOrders?.[at - 1];
    pendingFocusIdx.current = at; // index the new order will take
    setNumberFocusIdx(
      watchedOrders?.some((o) => o?.orderNumber?.trim()) ? at : null,
    );
    const order = {
      ...makeEmptyOrder(
        mode,
        Boolean(last?.useTotalLength),
        last?.productName ?? '',
      ),
      ...(waits ? { unplaced: true } : {}),
    };
    // Not RHF's own focus: it lands on the order's first field — the
    // (inherited) product name — and pops its suggestion list open.
    if (at === fields.length) append(order, { shouldFocus: false });
    else insert(at, order, { shouldFocus: false });
  };

  // «+» at the end of a block: a new order right after its last one, with
  // its product; the block's closing pause moves onto it (still the boundary).
  // Speed / cavity: inherited from the order above — the block's.
  // (Read live: «Organizza» may have just rearranged the form.) Returns the
  // new order's id, and how to take it back (its pause back on the block).
  const addToBlock = (block: number): NewInBlock | undefined => {
    const live = getValues('orders') ?? [];
    const placed = placedCount(live) || live.length;
    const plan = blockEndInsert(live.slice(0, placed), block, gapMode);
    if (!plan) return;
    const last = live[plan.closer];
    pendingFocusIdx.current = plan.at;
    setNumberFocusIdx(live.some((o) => o?.orderNumber?.trim()) ? plan.at : null);
    const order = {
      ...makeEmptyOrder(mode, Boolean(last?.useTotalLength), last?.productName ?? ''),
      ...(plan.pause ?? {}),
    };
    insert(plan.at, order, { shouldFocus: false });
    if (plan.pause) {
      const opts = { shouldDirty: true, shouldValidate: true };
      setValue(`orders.${plan.closer}.gapEnabled`, NO_PAUSE.gapEnabled, opts);
      setValue(`orders.${plan.closer}.gapAfterMin`, NO_PAUSE.gapAfterMin, opts);
      setValue(`orders.${plan.closer}.gapUntil`, NO_PAUSE.gapUntil, opts);
      setValue(`orders.${plan.closer}.gapReason`, NO_PAUSE.gapReason, opts);
    }
    const undo = () => {
      const now = getValues('orders') ?? [];
      const i = now.findIndex((o) => o?.id === order.id);
      if (i < 0) return;
      remove(i);
      // The block's pause back on its last order (unless it has one again).
      const closer = i - 1;
      if (plan.pause && closer >= 0 && !isGapEnabled(now[closer], { gapMode })) {
        const opts = { shouldDirty: true, shouldValidate: true };
        setValue(`orders.${closer}.gapEnabled`, plan.pause.gapEnabled, opts);
        setValue(`orders.${closer}.gapAfterMin`, plan.pause.gapAfterMin, opts);
        setValue(`orders.${closer}.gapUntil`, plan.pause.gapUntil, opts);
        setValue(`orders.${closer}.gapReason`, plan.pause.gapReason, opts);
      }
    };
    return { id: order.id, undo };
  };

  // «Organizza › Disposizione» «+»: the new order is made in its own card,
  // shown in the dialog (`organizeNew`) — folded here meanwhile, its fields
  // once at a time. Back in the list it's marked (`organizeMade`), in a
  // fresh dialog (`organizeRev`: the form as it now is). The orders as they
  // were before (`organizeBase`) come back when it's closed without
  // «Applica»; with it, the calc is computed with the new ones.
  const [organizeNew, setOrganizeNew] = useState<NewInBlock | null>(null);
  const [organizeMade, setOrganizeMade] = useState<string[]>([]);
  const [organizeBase, setOrganizeBase] = useState<
    FormValues['orders'] | null
  >(null);
  const [organizeRev, setOrganizeRev] = useState(0);
  // Completed orders brought back there (`organizeBack`) and orders marked
  // made (`organizeDone`): done to the form at once, kept with «Applica».
  const [organizeBack, setOrganizeBack] = useState<string[]>([]);
  const [organizeDone, setOrganizeDone] = useState<string[]>([]);
  const [completedOpen, setCompletedOpen] = useState(false);
  const openOrganize = useCallback((showCompleted = false) => {
    setOrganizeNew(null);
    setOrganizeMade([]);
    setOrganizeBase(null);
    setOrganizeBack([]);
    setOrganizeDone([]);
    setCompletedOpen(showCompleted);
    setOrganizeOpen(true);
  }, []);
  const closeOrganize = () => {
    setOrganizeNew(null);
    setOrganizeMade([]);
    setOrganizeBase(null);
    setOrganizeBack([]);
    setOrganizeDone([]);
    setOrganizeOpen(false);
  };
  // Something done to the form from «Organizza»: what's moved there first,
  // the orders as they were kept (to come back without «Applica»), then a
  // fresh dialog on the form as it now is.
  const stageInOrganize = (
    layout: Layout | null,
    change: (orders: FormValues['orders']) => FormValues['orders'],
  ) => {
    if (!organizeBase) setOrganizeBase(structuredClone(getValues('orders')));
    if (layout) applyLayout(...layout);
    replace(change(getValues('orders')));
    setOrganizeRev((r) => r + 1);
  };
  // ↩ completed ones back, each into its block.
  const backInOrganize = (ids: string[], layout: Layout | null) => {
    const rows = completed.filter(
      (r) => ids.includes(r.order.id) && !organizeBack.includes(r.order.id),
    );
    if (rows.length === 0) return;
    stageInOrganize(
      layout,
      (orders) =>
        restoreIntoBlocks(orders as Order[], rows, completed, gapMode) as FormValues['orders'],
    );
    setOrganizeBack((b) => [...b, ...rows.map((r) => r.order.id)]);
  };
  // ✓ an order made all; on one so marked / brought back: taken back.
  const doneInOrganize = (id: string, layout: Layout | null) => {
    if (organizeBack.includes(id)) {
      stageInOrganize(layout, (orders) => unrestoreIn(orders, id, gapMode));
      setOrganizeBack((b) => b.filter((x) => x !== id));
    } else if (organizeDone.includes(id)) {
      const base = organizeBase ?? [];
      stageInOrganize(layout, (orders) => uncompleteIn(orders, id, base, mode));
      setOrganizeDone((d) => d.filter((x) => x !== id));
    } else {
      stageInOrganize(layout, (orders) => completeIn(orders, id, mode));
      setOrganizeDone((d) => [...d, id]);
      setCompletedOpen(true);
    }
  };
  // From the results' «↩ Ripristina»: open on the completed ones.
  useEffect(() => {
    if (!registerOrganize || !showOrganize) return;
    registerOrganize(() => openOrganize(true));
    return () => registerOrganize(null);
  }, [registerOrganize, showOrganize, openOrganize]);
  const discardOrganize = () => {
    if (organizeBase) replace(organizeBase);
    closeOrganize();
  };
  const addInOrganize = (block: number, layout: Layout | null) => {
    // (a copy: setValue writes into the very order objects the form holds)
    if (!organizeBase) setOrganizeBase(structuredClone(getValues('orders')));
    if (layout) applyLayout(...layout);
    setOrganizeNew(addToBlock(block) ?? null);
  };
  const backToOrganize = (made: string | null) => {
    setOrganizeNew(null);
    if (made) setOrganizeMade((m) => [...m, made]);
    setOrganizeRev((r) => r + 1);
  };

  // Removing the last order placed in a block: the new ones simply become the
  // queue.
  const removeOrder = (idx: number) => {
    remove(idx);
    const left = getValues('orders') ?? [];
    if (placedCount(left) > 0) return;
    left.forEach((o, i) => {
      if (o.unplaced) setValue(`orders.${i}.unplaced`, undefined);
    });
  };

  // Focus the new order's first field once it's on screen. A just-added order
  // must render expanded, not collapsed to a summary (the default for non-active
  // orders once a saved calc is open) — then that field only exists from the
  // next render, so this waits for it.
  useEffect(() => {
    const idx = pendingFocusIdx.current;
    if (idx === null) return;
    const target = document.getElementById(
      numberFocusIdx === idx ? `order-number-${idx}` : `qty-${idx}`,
    );
    if (target) {
      pendingFocusIdx.current = null;
      setNumberFocusIdx(null);
      target.focus({ preventScroll: true });
      // The new card first on screen: its top at the top (once laid out).
      // (with room under the page when it ends too soon for that) On a touch
      // screen the field just focused goes to the middle of what the keyboard
      // leaves instead (utils/liftOnFocus) — one move, not two.
      const card = target.closest<HTMLElement>('[data-order-slot]');
      if (card && !isTouchScreen()) scrollToTopWithRoom(card);
      return;
    }
    const id = fields[idx]?.id;
    if (id && !expandedOrders.has(id)) {
      setExpandedOrders((s) => new Set(s).add(id));
    } else {
      pendingFocusIdx.current = null; // expanded, yet no field — give up
      setNumberFocusIdx(null);
    }
  }, [fields, expandedOrders, numberFocusIdx]);

  const topButtonRef = useRef<HTMLButtonElement>(null);
  const [showBottomButton, setShowBottomButton] = useState(false);

  useEffect(() => {
    const node = topButtonRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        setShowBottomButton(!entry.isIntersecting);
      },
      { threshold: 0 },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);

  const renderOrder = (
    field: (typeof fields)[number],
    idx: number,
    canDrag: boolean,
    /** The order being made in «Organizza»: its card there. */
    inDialog = false,
  ) => {
    const rowErr = errors.orders?.[idx];
    const wo = watchedOrders?.[idx];
    // Pause after this order only. Always editable — on the last
    // order it's simply ignored by the scheduler (nothing follows).
    const gapOn = isGapEnabled(wo, { gapMode });
    const oName = wo?.productName?.trim();
    const oSizes = wo?.sizes ?? [];
    // Compact list of the order's sizes ("qty × length mm"), so a
    // collapsed order shows what's inside it at a glance.
    const sizesSummary = wo?.useTotalLength
      ? `${Number(wo?.totalLengthM) || 0} m`
      : oSizes
          .map(
            (z) =>
              `${Number(z?.sheets) || 0} × ${Number(z?.length) || 0} mm`,
          )
          .join(' · ');
    // The cavities on the collapsed card too (not the speed: the user wants
    // the card short) — live from the watched form values.
    const oCavity = Number(wo?.cavity) || 0;
    const paramsSummary = oCavity > 1 ? `× ${oCavity}` : '';
    // Collapse inactive orders (not the one in production, not manually
    // expanded) to a summary while viewing a saved calc.
    const collapsed =
      !!activeLoc &&
      idx !== activeLoc.orderIdx &&
      !expandedOrders.has(field.id) &&
      !revealIds.has(wo?.id ?? '');
    const jumpToResult =
      wo?.id && !inDialog ? openResultFor?.(wo.id) : undefined;
    // Being made in «Organizza»: folded here.
    const madeInDialog = !inDialog && !!wo?.id && organizeNew?.id === wo.id;

    // Order-level actions — rendered in the speed row (OrderFields `actions`),
    // so the header holds only the order name.
    const headActions = (
      <>
        {onComplete && !inDialog && (
          <button
            type="button"
            onClick={() => {
              const id = watchedOrders?.[idx]?.id;
              if (id) onComplete(id);
            }}
            title={t('orders.completeOrder')}
            aria-label={t('orders.completeOrder')}
            className={`${squareBtnBase} border-success/40 bg-success/10 font-semibold text-success hover:bg-success/20`}
          >
            ✓
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            setValue(
              `orders.${idx}.useTotalLength`,
              !watchedOrders?.[idx]?.useTotalLength,
              { shouldValidate: true },
            )
          }
          aria-pressed={Boolean(watchedOrders?.[idx]?.useTotalLength)}
          title={t('orders.toggleTotalLength')}
          aria-label={t('orders.toggleTotalLength')}
          className={
            watchedOrders?.[idx]?.useTotalLength
              ? `${squareBtnBase} border-brand-600 bg-brand-600 font-semibold text-white`
              : `${squareBtnBase} border-neutral-300 bg-white text-ink-soft hover:border-brand-400 hover:text-ink`
          }
        >
          Σ
        </button>
        <button
          type="button"
          onClick={() =>
            gapOn
              ? removePause(idx)
              : setValue(`orders.${idx}.gapEnabled`, true, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
          }
          aria-pressed={gapOn}
          title={t('orders.togglePause')}
          aria-label={t('orders.togglePause')}
          className={
            gapOn
              ? `${squareBtnBase} border-brand-600 bg-brand-600 font-semibold text-white`
              : `${squareBtnBase} border-neutral-300 bg-white text-ink-soft hover:border-brand-400 hover:text-ink`
          }
        >
          ⏸
        </button>
        {!inDialog && (
          <button
            type="button"
            onClick={() => removeOrder(idx)}
            disabled={fields.length <= 1}
            className={`${squareBtnBase} border-neutral-300 bg-white text-ink-soft hover:border-danger hover:text-danger`}
            title={t('orders.remove')}
            aria-label={t('orders.remove')}
          >
            🗑
          </button>
        )}
      </>
    );
    // A tracked calc: the same, bare icons in the order's number line.
    const useTotal = Boolean(watchedOrders?.[idx]?.useTotalLength);
    const headIcons = (
      <div className="order-1 ml-auto flex shrink-0 items-center">
        {onComplete && !inDialog && (
          <BareButton
            title={t('orders.completeOrder')}
            onClick={() => {
              const id = watchedOrders?.[idx]?.id;
              if (id) onComplete(id);
            }}
            iconCls="text-success group-hover/ib:brightness-75 group-focus-visible/ib:brightness-75"
          >
            <CheckIcon className={bareIconSize} />
          </BareButton>
        )}
        <BareButton
          title={t('orders.toggleTotalLength')}
          pressed={useTotal}
          onClick={() =>
            setValue(`orders.${idx}.useTotalLength`, !useTotal, {
              shouldValidate: true,
            })
          }
          iconCls={useTotal ? bareOn : bareNeutral}
        >
          <SigmaIcon className={bareIconSize} />
        </BareButton>
        <BareButton
          title={t('orders.togglePause')}
          pressed={gapOn}
          onClick={() =>
            gapOn
              ? removePause(idx)
              : setValue(`orders.${idx}.gapEnabled`, true, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
          }
          iconCls={gapOn ? bareOn : bareNeutral}
        >
          <PauseIcon className={bareIconSize} />
        </BareButton>
        {!inDialog && (
          <BareButton
            title={t('orders.remove')}
            onClick={() => removeOrder(idx)}
            disabled={fields.length <= 1}
            iconCls="text-ink-soft group-hover/ib:text-danger group-focus-visible/ib:text-danger"
          >
            <TrashIcon className={bareIconSize} />
          </BareButton>
        )}
      </div>
    );

    // The open card (in «Organizza»: no dragging, no jump to its result).
    const openCard = ({
      setNodeRef,
      style,
      handleProps,
      isDragging,
    }: Partial<SortableRenderArgs> = {}) => (
            <div
              ref={setNodeRef}
              style={style}
              data-order-card={wo?.id}
              // (always there — the id above comes a render later; not in
              // «Organizza»: the page isn't scrolled to it)
              data-order-slot={inDialog ? undefined : ''}
              // A tap on the card itself (not a field or a button): its result.
              onPointerDownCapture={jumpToResult ? notePress : undefined}
              onClick={
                jumpToResult
                  ? (e) => {
                      if (isJumpTap(e)) jumpToResult();
                    }
                  : undefined
              }
              title={jumpToResult ? t('orders.openResult') : undefined}
              className={`rounded-lg border border-neutral-200 bg-surface-alt p-3 sm:p-4 ${
                isDragging ? 'shadow-lg' : ''
              } ${jumpToResult ? 'cursor-pointer' : ''}`}
            >
            {/* ⠿ at the top, beside the number (the product name may take a
                second line). A tracked calc: one wrapping line — ⠿, the
                number, the order's buttons (bare icons) at its end, and the
                product name beside the number or, with an order number, on a
                line of its own across the whole card. */}
            <div
              className={
                textMode
                  ? 'mb-1.5 flex flex-wrap items-center gap-x-1.5'
                  : 'mb-2 flex items-start gap-2'
              }
            >
              <div
                className={
                  textMode ? 'contents' : 'flex min-w-0 flex-1 items-start gap-1.5'
                }
              >
                {canDrag && (
                  <button
                    type="button"
                    {...handleProps}
                    aria-label={t('orders.reorder')}
                    title={t('orders.reorder')}
                    className={`flex w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-base text-neutral-400 transition hover:text-ink-soft active:cursor-grabbing ${
                      textMode ? 'h-7 sm:h-8' : 'h-8 sm:h-9'
                    }`}
                  >
                    ⠿
                  </button>
                )}
                <OrderNameField
                  idx={idx}
                  mode={mode}
                  t={t}
                  onRename={renameOrder}
                  openNumber={numberFocusIdx === idx}
                />
              </div>
              {textMode && headIcons}
            </div>

            <OrderFields
              actions={textMode ? undefined : headActions}
              idx={idx}
              rowErr={rowErr}
              mode={mode}
              t={t}
              onCompleteSize={
                onComplete && !inDialog
                  ? (sizeIdx) => {
                      const id = watchedOrders?.[idx]?.id;
                      if (id) onComplete(id, sizeIdx);
                    }
                  : undefined
              }
              onPrioritizeSize={
                // ▶ only within the block in production: another block is
                // past a pause and can't jump ahead of it.
                onPrioritize &&
                !inDialog &&
                (!activeLoc || blockOf[idx] === blockOf[activeLoc.orderIdx])
                  ? (sizeIdx) => onPrioritize(idx, sizeIdx)
                  : undefined
              }
              onStopActive={
                activeLoc && idx === activeLoc.orderIdx
                  ? onStopActive
                  : undefined
              }
              activeSizeIdx={
                activeLoc && idx === activeLoc.orderIdx
                  ? activeLoc.sizeIdx
                  : null
              }
              editingId={editingId}
              onRevertPiramide={
                onRevertPiramide
                  ? () => onRevertPiramide(idx)
                  : undefined
              }
            />
          </div>
    );
    if (inDialog) return openCard();

    return (
      <SortableItem key={field.id} id={field.id}>
        {({ setNodeRef, style, handleProps, isDragging }) =>
          collapsed || madeInDialog ? (
            <div
              ref={setNodeRef}
              style={style}
              // The whole card opens it, the end note under the button too.
              onClick={() =>
                setExpandedOrders((s) => new Set(s).add(field.id))
              }
              className="cursor-pointer rounded-lg border border-neutral-200 bg-surface-alt p-3 sm:p-4"
            >
              <button
                type="button"
                // Viewing control — kept in the read-only view.
                data-view
                title={t('orders.expandOrder')}
                className="flex w-full flex-col items-start gap-1 text-left"
              >
                <span className="flex w-full items-center gap-2">
                  {/* (as on the open card: just "#N" in red) */}
                  <span className="shrink-0 text-sm font-bold text-brand-600 sm:text-base">
                    #{idx + 1}
                  </span>
                  <OrderNumberTag value={wo?.orderNumber} />
                  <MarqueeText
                    text={oName || t('orders.order', { n: idx + 1 })}
                    className="text-sm font-medium text-ink"
                  />
                  <span
                    aria-hidden
                    className="shrink-0 text-ink-soft"
                  >
                    ▸
                  </span>
                </span>
                <span className="text-xs text-ink-soft">
                  {sizesSummary}
                </span>
                {paramsSummary && (
                  <span className="text-xs text-ink-soft">
                    {paramsSummary}
                  </span>
                )}
              </button>
              <OrderEndNote idx={idx} t={t} withDuration />
            </div>
          ) : (
            openCard({ setNodeRef, style, handleProps, isDragging })
          )
        }
      </SortableItem>
    );
  };

  // The order being made in «Organizza»: its card there, and its block.
  const newIdx = organizeNew
    ? (watchedOrders ?? []).findIndex((o) => o?.id === organizeNew.id)
    : -1;
  const newOrderCard =
    newIdx >= 0 && fields[newIdx]
      ? {
          block: multiBlock ? blockOf[newIdx] + 1 : undefined,
          card: renderOrder(fields[newIdx], newIdx, false, true),
        }
      : null;

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-3 shadow-sm sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2 sm:mb-4">
        <h2 className="text-base font-semibold text-ink sm:text-lg">
          {t('orders.title')}
        </h2>
        <div className="flex items-center gap-2">
          {showOrganize && (
            <button
              type="button"
              onClick={() => openOrganize()}
              disabled={!watchedOrders?.length}
              aria-pressed={queueSet}
              title={t('organize.title')}
              // As ✏ next to it.
              className={`flex h-8 min-w-8 items-center justify-center rounded-md border text-xs font-medium shadow-sm transition disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:px-2.5 sm:text-sm ${
                queueSet
                  ? 'border-brand-600 bg-brand-600 text-white'
                  : 'border-neutral-300 bg-white text-ink-soft hover:border-brand-400 hover:text-ink'
              }`}
            >
              <ArrangeIcon className="h-4 w-4" />
              <span className="hidden sm:ml-1 sm:inline">
                {t('organize.title')}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleProductName}
            aria-pressed={productNameOpen}
            title={t('settings.toggle.productName')}
            // 32px square on mobile (icon only), 36px tall on sm+ — same as the
            // "+" button next to it.
            className={`flex h-8 min-w-8 items-center justify-center rounded-md border text-xs font-medium shadow-sm transition sm:h-9 sm:px-2.5 sm:text-sm ${
              productNameOpen
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-neutral-300 bg-white text-ink-soft hover:border-brand-400 hover:text-ink'
            }`}
          >
            <span aria-hidden>✏</span>
            <span className="hidden sm:ml-1 sm:inline">
              {t('settings.toggle.productName')}
            </span>
          </button>
          <button
            ref={topButtonRef}
            type="button"
            onClick={appendOrder}
            title={t('orders.add')}
            className="flex h-8 min-w-8 items-center justify-center rounded-md border border-brand-600 bg-brand-600 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 sm:h-9 sm:px-3 sm:text-sm"
          >
            <span className="sm:hidden">+</span>
            <span className="hidden sm:inline">{t('orders.add')}</span>
          </button>
        </div>
      </div>

      {organizeOpen && showOrganize && onApplyQueue && (
        <OrganizeDialog
          // fresh once one is made / dropped: the form as it now is
          key={organizeRev}
          mode={mode}
          queueSet={queueSet}
          onClose={discardOrganize}
          onApplyLayout={(layout) => {
            if (layout) applyLayout(...layout);
            closeOrganize();
            onLayoutApplied?.(organizeMade, organizeBack);
          }}
          onAddOrder={addInOrganize}
          newOrder={newOrderCard}
          onNewDone={() => backToOrganize(organizeNew?.id ?? null)}
          onNewCancel={() => {
            organizeNew?.undo();
            backToOrganize(null);
          }}
          made={organizeMade}
          pending={!!organizeBase}
          onApplyQueue={(seq) => {
            closeOrganize();
            onApplyQueue(seq, organizeMade, organizeBack);
          }}
          completed={completed.filter((r) => !organizeBack.includes(r.order.id))}
          completedOpen={completedOpen}
          onToggleCompleted={() => setCompletedOpen((v) => !v)}
          onRestore={backInOrganize}
          onComplete={onComplete ? doneInOrganize : undefined}
          restored={organizeBack}
          done={organizeDone}
        />
      )}

      {productNameOpen && (
        <div className="mb-3 sm:mb-4">
          <label className={labelBase} htmlFor="global-product-name">
            {t('settings.productName')}
          </label>
          <input
            id="global-product-name"
            type="text"
            autoFocus={showProductName && !productNameHasValue}
            placeholder={t(`settings.productNamePlaceholder.${mode}`)}
            className={`${inputBase} mt-1 sm:max-w-md`}
            {...register('settings.productName')}
          />
        </div>
      )}

      {rootError && (
        <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-danger">
          {t(`orders.${rootError}`, { defaultValue: rootError })}
        </p>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setDropHint(null)}
      >
        {/* Blocks (orders between two pauses) are sortable as a whole; their
            orders only within the block. The pause cards sit between blocks
            and stay there (they belong to the boundary). */}
        <SortableContext
          items={multiBlock ? blocks.map(blockKey) : []}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-3">
            {blocks.map((list, b) => {
              const closer = list[list.length - 1];
              const pauseOn = isGapEnabled(watchedOrders?.[closer], { gapMode });
              const inner = (
                <SortableContext
                  items={list.map((i) => fields[i].id)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="space-y-3">
                    {list.map((i) => (
                      <Fragment key={fields[i].id}>
                        {dropHint?.id === fields[i].id && !dropHint.after && <DropLine />}
                        {renderOrder(
                          fields[i],
                          i,
                          list.length > 1 || multiBlock || freeIdx.length > 0,
                        )}
                        {dropHint?.id === fields[i].id && dropHint.after && <DropLine />}
                        {changeAt.has(i) && <ProductChangeStrip {...sidesAt(i)} />}
                      </Fragment>
                    ))}
                  </div>
                </SortableContext>
              );
              return (
                <Fragment key={blockKey(list)}>
                  {multiBlock ? (
                    <SortableItem id={blockKey(list)}>
                      {({ setNodeRef, style, handleProps, isDragging }) => (
                        <div
                          ref={setNodeRef}
                          style={style}
                          className={`space-y-2 rounded-xl border border-dashed border-neutral-300 p-2 sm:space-y-3 sm:p-3 ${
                            isDragging ? 'bg-white shadow-lg' : ''
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              {...handleProps}
                              aria-label={t('orders.moveBlock')}
                              title={t('orders.moveBlock')}
                              className="flex h-7 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-base text-neutral-400 transition hover:text-ink-soft active:cursor-grabbing"
                            >
                              ⠿
                            </button>
                            <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
                              {t('orders.block', { n: b + 1 })}
                            </span>
                            <span className="text-xs text-ink-soft">
                              · {t('orders.blockOrders', { count: list.length })}
                            </span>
                          </div>
                          {inner}
                          <button
                            type="button"
                            onClick={() => addToBlock(b)}
                            title={t('orders.addToBlock', { n: b + 1 })}
                            className="flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-dashed border-brand-300 text-xs font-semibold text-brand-700 transition hover:border-brand-600 hover:bg-brand-50 sm:h-9 sm:text-sm"
                          >
                            <span aria-hidden className="text-base leading-none">
                              +
                            </span>
                            {t('orders.addToBlock', { n: b + 1 })}
                          </button>
                          {(() => {
                            const rows = list.map((i) =>
                              rowForOrder(tracked, watchedOrders?.[i]?.id),
                            );
                            // (a one-order block: its order's end says it)
                            const total =
                              list.length > 1 && rows.every(Boolean)
                              ? spanTotal(rows as NonNullable<(typeof rows)[number]>[])
                              : null;
                            return total ? (
                              <SpanEndNote
                                label={t('orders.blockEnds')}
                                total={total}
                                t={t}
                              />
                            ) : null;
                          })()}
                        </div>
                      )}
                    </SortableItem>
                  ) : (
                    inner
                  )}
                  {pauseOn &&
                    (() => {
                      const card = (
                        <PauseCard
                          idx={closer}
                          isLast={closer === fields.length - 1}
                          onRemove={() => removePause(closer)}
                          kept={pauseKept === closer ? sidesAt(closer) : null}
                          clearKept={setPauseKept}
                        />
                      );
                      // The open block's pause, with new orders waiting: one
                      // dropped on it starts the block.
                      return b === blocks.length - 1 && freeIdx.length > 0 ? (
                        <PauseDropZone id={`pause:${fields[closer].id}`}>
                          {card}
                        </PauseDropZone>
                      ) : (
                        card
                      );
                    })()}
                </Fragment>
              );
            })}
            {/* New orders not placed in a block yet: dragged into one, they
                take its parameters; left here, they run at the end. */}
            {freeIdx.length > 0 && (
              <SortableContext
                items={freeIdx.map((i) => fields[i].id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="space-y-2 rounded-xl border border-dashed border-brand-300 bg-brand-50/40 p-2 sm:space-y-3 sm:p-3">
                  <p className="flex flex-wrap items-baseline gap-x-1.5 text-xs">
                    <span className="font-semibold tracking-wide text-ink-soft uppercase">
                      {t('orders.freeZone')}
                    </span>
                    <span className="text-ink-soft">· {t('orders.freeZoneHint')}</span>
                  </p>
                  {freeIdx.map((i) => (
                    <Fragment key={fields[i].id}>
                      {renderOrder(fields[i], i, true)}
                      {changeAt.has(i) && <ProductChangeStrip {...sidesAt(i)} />}
                      {isGapEnabled(watchedOrders?.[i], { gapMode }) && (
                        <PauseCard
                          idx={i}
                          isLast={i === fields.length - 1}
                          onRemove={() => removePause(i)}
                          kept={pauseKept === i ? sidesAt(i) : null}
                          clearKept={setPauseKept}
                        />
                      )}
                    </Fragment>
                  ))}
                </div>
              </SortableContext>
            )}
          </div>
        </SortableContext>
      </DndContext>

      {pending && (
        <MoveToBlockModal
          order={pending.order}
          block={pending.block}
          params={pending.params}
          emptied={pending.emptied}
          onConfirm={() => placeInBlock(pending.from, pending.to, pending.after)}
          onClose={() => setPendingMove(null)}
        />
      )}

      {pendingRename && (
        <BlockProductModal
          block={pendingRename.plan.block + 1}
          order={`#${pendingRename.idx + 1}`}
          from={watchedOrders?.[pendingRename.idx]?.productName ?? ''}
          to={pendingRename.np.name}
          members={`#${pendingRename.plan.members[0] + 1}–#${
            pendingRename.plan.members[pendingRename.plan.members.length - 1] + 1
          }`}
          params={catalogParams(pendingRename.np)}
          join={pendingRename.plan.join !== null ? blockOf[pendingRename.plan.join] + 1 : null}
          onAll={() => renameBlock(pendingRename.plan.members, pendingRename.np)}
          onOne={() => {
            const { idx, np, plan } = pendingRename;
            if (plan.join !== null) joinBlock(idx, np, plan.join);
            else renameOut(idx, np, true);
          }}
          onClose={() => setPendingRename(null)}
        />
      )}
      {change && <ProductChangeModal change={change} onClose={() => setChange(null)} />}

      {showBottomButton && (
        <div className="mt-3 flex justify-end sm:mt-4">
          <button
            type="button"
            onClick={appendOrder}
            title={t('orders.add')}
            className="rounded-md bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 sm:text-sm"
          >
            <span className="sm:hidden">+</span>
            <span className="hidden sm:inline">{t('orders.add')}</span>
          </button>
        </div>
      )}
    </section>
  );
}

interface FieldsProps {
  idx: number;
  rowErr: OrderError | undefined;
  mode: CalculatorMode;
  t: TFunction;
  /** Mark a single size fully produced (bound to this order's id). */
  onCompleteSize?: (sizeIdx: number) => void;
  /** ▶ produce this size next, out of the queue (bound to this order). */
  onPrioritizeSize?: (sizeIdx: number) => void;
  /** ⏹ stop the size in production (set only on the active order). */
  onStopActive?: () => void;
  /** For the active order (saved view): the size in production — the others
   *  collapse to a summary and only this one's advanced block is shown. */
  activeSizeIdx?: number | null;
  /** Saved-calc id (for Piramide round-trip back into this order). */
  editingId?: string;
  /** "Annulla Piramide": back to the sizes from before Piramide. */
  onRevertPiramide?: () => void;
  /** Order-level action buttons (✓ Σ ⏸ 🗑) rendered at the end of the speed
   *  row, so the header keeps only the order name. */
  actions?: ReactNode;
}

function OrderFields({
  idx,
  rowErr,
  mode,
  t,
  onCompleteSize,
  onPrioritizeSize,
  onStopActive,
  activeSizeIdx,
  editingId,
  onRevertPiramide,
  actions,
}: FieldsProps) {
  'use no memo';
  const { register, control } = useFormContext<FormValues>();
  const textMode = useContext(TextModeContext);
  // Where the speed row's collapsed 📦 / 🔢 go: in with the order's actions, so
  // all the buttons move as one.
  const [packSlot, setPackSlot] = useState<HTMLElement | null>(null);
  const [cavitySlot, setCavitySlot] = useState<HTMLElement | null>(null);
  // Piramide layout schema carried on this order (from a round-trip / import).
  const piramideSchema = useWatch({
    control,
    name: `orders.${idx}.piramideSchema`,
  });
  // Sizes from before Piramide replaced them → "Annulla Piramide" is offered.
  const piramideOriginal = useWatch({
    control,
    name: `orders.${idx}.piramideOriginal`,
  });
  const useTotalLength = useWatch({
    control,
    name: `orders.${idx}.useTotalLength`,
  });
  const sizesWatched = useWatch({ control, name: `orders.${idx}.sizes` });
  const sizesCount = sizesWatched?.length ?? 0;
  const isProfiles = mode === 'profiles';
  // A phone names a field by its grey hint; wider, a label above it.
  const isPhone = useMediaQuery('(max-width: 639px)');
  const showInlinePerPackage =
    isProfiles && !useTotalLength && sizesCount <= 1;
  const isFirst = idx === 0;
  // A changed speed / cavity carries down to the orders that follow it.
  const speedChain = useInheritChain(idx, 'speedMPerMin');
  const cavityChain = useInheritChain(idx, 'cavity');
  // What an empty speed / cavity inherits — shown greyed in the field.
  const { i18n } = useTranslation();
  const allOrders = useWatch({ control, name: 'orders' });
  const inheritedHint = (key: InheritedKey) => {
    const v = idx > 0 ? effectiveValue(allOrders ?? [], idx - 1, key) : undefined;
    return v === undefined ? undefined : v.toLocaleString(i18n.resolvedLanguage);
  };
  const speedReg = register(`orders.${idx}.speedMPerMin`, {
    setValueAs: numericSetValueAs,
  });

  return (
    <div className={textMode ? 'space-y-1.5' : 'space-y-2'}>
      {/* The fields give way down to min-w-16; only then all the buttons wrap,
          on a row above the speed (reversed: "start" here is the row's bottom).
          Alone on that row they're centered (justify-around); beside the
          speed they're at the right: a field (flex-1) leaves no free space,
          the collapsed ⚡ takes it with mr-auto. */}
      <div className="flex flex-wrap-reverse items-start justify-around gap-2 sm:gap-3">
        {isFirst ? (
          <div className="min-w-16 flex-1">
            {/* Phone: no label above — the name is the field's grey hint (and
                its tooltip), as for the product name. Wider: the label. A
                tracked calc: "⚡ 2,1 m/min", the field on a tap. */}
            <TapToEdit
              names={[`orders.${idx}.speedMPerMin`]}
              title={t('orders.speed')}
              render={([v], fmt) => (
                <>
                  <span aria-hidden>⚡</span>
                  <EditNum name={`orders.${idx}.speedMPerMin`}>{fmt(v)}</EditNum>
                  <span className="text-ink-soft">m/min</span>
                </>
              )}
            >
            {!isPhone && (
              <label className={labelBase}>{t('orders.speed')}</label>
            )}
            <input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              placeholder={isPhone ? t('orders.speed') : undefined}
              data-name-hint={isPhone || undefined}
              title={t('orders.speed')}
              aria-label={t('orders.speed')}
              className={isPhone ? inputBase : `${inputBase} mt-1`}
              {...errorAttrs(
                rowErr?.speedMPerMin?.message
                  ? t(`validation.${rowErr.speedMPerMin.message}`)
                  : undefined,
              )}
              {...speedReg}
              {...chainHandlers(speedChain)}
              onBlur={(e) => {
                void speedReg.onBlur(e);
                speedChain.commit();
              }}
            />
            </TapToEdit>
          </div>
        ) : (
          <CollapsibleInheritField
            fieldPath={`orders.${idx}.speedMPerMin`}
            icon="⚡"
            label={t('orders.speed')}
            unit="m/min"
            buttonClassName="mr-auto"
            inheritLabel={t('orders.optionalInherit')}
            chain={speedChain}
            placeholder={inheritedHint('speedMPerMin')}
            inputProps={{
              min: '0',
              step: '0.1',
              inputMode: 'decimal',
            }}
            errorMessage={
              rowErr?.speedMPerMin?.message
                ? t(`validation.${rowErr.speedMPerMin.message}`)
                : undefined
            }
          />
        )}

        {showInlinePerPackage && (
          // Collapsed to a 📦 button on every order. Per-pacco is per order —
          // it never inherits from the previous order, so no "(eredita)" hint.
          <CollapsibleInheritField
            fieldPath={`orders.${idx}.sizes.0.profilesPerPackage`}
            icon="📦"
            label={t('orders.profilesPerPackage')}
            slot={packSlot}
            inputProps={{ min: '1', step: '1', inputMode: 'numeric' }}
            errorMessage={
              rowErr?.sizes?.[0]?.profilesPerPackage?.message
                ? t(
                    `validation.${rowErr.sizes[0].profilesPerPackage.message}`,
                  )
                : undefined
            }
          />
        )}

        {isProfiles && (
          <CollapsibleInheritField
            fieldPath={`orders.${idx}.cavity`}
            icon="🔢"
            label={t('orders.cavity')}
            slot={cavitySlot}
            // Like the speed: from the 2nd order on it inherits when empty.
            inheritLabel={isFirst ? undefined : t('orders.optionalInherit')}
            inputProps={{ min: '1', step: '1', inputMode: 'numeric' }}
            chain={cavityChain}
            placeholder={inheritedHint('cavity')}
            errorMessage={
              rowErr?.cavity?.message
                ? t(`validation.${rowErr.cavity.message}`)
                : undefined
            }
          />
        )}
        {(actions || textMode) && (
          // (a tracked calc: no order buttons here — they're by its number —
          // just the folded 📦 / 🔢)
          <div
            className={`flex max-w-full shrink-0 flex-wrap items-center justify-center self-start ${
              textMode ? 'gap-1' : 'gap-2'
            }`}
          >
            <span ref={setPackSlot} className="contents" />
            <span ref={setCavitySlot} className="contents" />
            {actions}
          </div>
        )}
      </div>

      {useTotalLength ? (
        <>
          <div>
            {!isPhone && (
              <label className={labelBase}>{t('orders.totalLength')}</label>
            )}
            <input
              id={`qty-${idx}`}
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              placeholder={isPhone ? t('orders.totalLength') : undefined}
              data-name-hint={isPhone || undefined}
              title={t('orders.totalLength')}
              aria-label={t('orders.totalLength')}
              className={`${inputBase} ${isPhone ? '' : 'mt-1'} sm:max-w-xs`}
              {...errorAttrs(
                rowErr?.totalLengthM?.message
                  ? t(`validation.${rowErr.totalLengthM.message}`)
                  : undefined,
              )}
              {...register(`orders.${idx}.totalLengthM`, {
                setValueAs: numericSetValueAs,
              })}
            />
            <TotalSplitNote idx={idx} mode={mode} t={t} />
          </div>
          {/* Advanced section sits above the (nonexistent) scanner here too,
              matching the sizes layout order. */}
          <AdvancedSection
            idx={idx}
            mode={mode}
            t={t}
            activeSizeIdx={activeSizeIdx}
            onPrioritizeSize={onPrioritizeSize}
            onStop={onStopActive}
          />
        </>
      ) : (
        // Each size's Calcolo Avanzato sits under its own row.
        <SizesFieldArray
          orderIdx={idx}
          mode={mode}
          t={t}
          activeSizeIdx={activeSizeIdx}
          editingId={editingId}
          sizeAdvanced={(sIdx, totalSizes, aside) => (
            <SizeAdvancedPanel
              orderIdx={idx}
              sizeIdx={sIdx}
              totalSizes={totalSizes}
              aside={aside}
              mode={mode}
              t={t}
              activeSizeIdx={activeSizeIdx}
              onCompleteSize={onCompleteSize}
              onPrioritizeSize={onPrioritizeSize}
              onStop={onStopActive}
            />
          )}
        />
      )}
      <CollapsibleSchema
        schema={piramideSchema}
        action={
          piramideOriginal && onRevertPiramide ? (
            <button
              type="button"
              onClick={onRevertPiramide}
              aria-label={t('orders.revertPiramide')}
              title={t('orders.revertPiramideHint')}
              className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-ink-soft transition hover:border-brand-500 hover:text-brand-600 sm:px-3 sm:py-1.5 sm:text-sm"
            >
              ↺{' '}
              <span className="hidden sm:inline">
                {t('orders.revertPiramide')}
              </span>
            </button>
          ) : undefined
        }
      />
      <OrderEndNote idx={idx} t={t} />
    </div>
  );
}

// Collapsible field for optional, inheritance-backed numbers (speed,
// profilesPerPackage, cavity). Shows a square icon button when value is empty;
// clicking it expands an input. On blur, if still empty, collapses back.
// Speed uses it only for idx > 0 (the first order's speed is required) so that
// creating a new order doesn't auto-focus it — mobile users were getting
// trapped editing speed on each new order. Per-pacco / cavity use it on every
// order, and per-pacco also in multi-size rows (`compact`).
// A changed speed / cavity carries down the queue: the orders after `idx` that
// repeated its old value (`previous`) go back to inheriting — so they follow —
// up to the first order with a different value of its own.
function carryDown(
  getValues: UseFormGetValues<FormValues>,
  setValue: UseFormSetValue<FormValues>,
  idx: number,
  key: InheritedKey,
  previous: number | undefined,
) {
  if (previous === undefined) return;
  const orders = getValues('orders') ?? [];
  if (effectiveValue(orders, idx, key) === previous) return;
  for (const j of followersToReset(orders, idx, key, previous)) {
    setValue(`orders.${j}.${key}`, undefined, { shouldDirty: true });
  }
}

// carryDown for an input: the value at the start of the edit (focus) against
// the one when it's done (blur / Enter) — not per keystroke, as typing "1.8"
// passes through "1", which must not catch an order that really runs at 1.
function useInheritChain(idx: number, key: InheritedKey): InheritChain {
  const { getValues, setValue } = useFormContext<FormValues>();
  const startRef = useRef<number | undefined>(undefined);
  return {
    begin: () => {
      startRef.current = effectiveValue(getValues('orders') ?? [], idx, key);
    },
    commit: () => {
      carryDown(getValues, setValue, idx, key, startRef.current);
      startRef.current = undefined;
    },
  };
}

interface InheritChain {
  begin: () => void;
  commit: () => void;
}

// Wires an inherited-value input to its chain: focus starts the edit, blur
// ends it, Enter (which submits the form) ends it first and starts anew.
const chainHandlers = (chain: InheritChain | undefined) =>
  chain
    ? {
        onFocus: chain.begin,
        onKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => {
          if (e.key === 'Enter') {
            chain.commit();
            chain.begin();
          }
        },
      }
    : {};

function CollapsibleInheritField({
  fieldPath,
  icon,
  label,
  unit,
  inheritLabel,
  inputProps,
  errorMessage,
  placeholder,
  compact,
  expandedClassName = 'min-w-16 flex-1',
  chain,
  slot,
  buttonClassName = '',
}: {
  fieldPath:
    | `orders.${number}.speedMPerMin`
    | `orders.${number}.sizes.${number}.profilesPerPackage`
    | `orders.${number}.cavity`;
  icon: string;
  label: string;
  /** After its value in a tracked calc's text ("m/min"). */
  unit?: string;
  /** Optional hint in parentheses after the label, in the tooltip of the
   *  collapsed button and of the field. Omit for just the bare label (e.g. a
   *  value that doesn't inherit, like per pacco or the first order's cavità). */
  inheritLabel?: string;
  inputProps: {
    min: string;
    step: string;
    inputMode: 'decimal' | 'numeric';
  };
  /** Its error, if any: the field framed red, the message in its bubble. */
  errorMessage?: string;
  /** Greyed value shown in the empty input — the one it would inherit, so it
   *  can be seen and overridden. */
  placeholder?: string;
  /** Size-row variant: the row's button/input sizes (h-8 phone / h-9 sm+). */
  compact?: boolean;
  /** Wrapper classes of the expanded field (grid/flex placement). */
  expandedClassName?: string;
  /** An inherited value (speed / cavity): a change carries down the queue. */
  chain?: InheritChain;
  /** Where the collapsed button goes, when not in the field's own place. */
  slot?: HTMLElement | null;
  /** Extra classes of the collapsed button (its place in the row). */
  buttonClassName?: string;
}) {
  'use no memo';
  const { register, control } = useFormContext<FormValues>();
  const value = useWatch({ control, name: fieldPath });
  const hasValue = value !== undefined && value !== null;
  const [open, setOpen] = useState(false);
  const showInput = open || hasValue;
  // A phone names the field by its grey hint; wider, a label above it.
  const isPhone = useMediaQuery('(max-width: 639px)');
  const textMode = useContext(TextModeContext);

  const titleText = inheritLabel
    ? `${label} (${inheritLabel}${placeholder ? `: ${placeholder}` : ''})`
    : label;

  if (!showInput && textMode) {
    // A tracked calc: what it inherits as grey text ("⚡ 2,1 m/min" — the
    // field on a tap, in the same tap so the keyboard comes up), or with
    // nothing to inherit (or no room: a size row's 📦) just the bare icon.
    const openField = () => {
      flushSync(() => setOpen(true));
      document.getElementsByName(fieldPath)[0]?.focus();
    };
    const el = placeholder && !compact ? (
      <button
        type="button"
        onClick={openField}
        title={titleText}
        aria-label={titleText}
        className={`group/ib flex h-7 min-w-0 shrink-0 items-center gap-1 text-xs text-ink-soft focus:outline-none sm:h-8 sm:text-sm ${buttonClassName}`}
      >
        <span aria-hidden>{icon}</span>
        <span className="rounded-sm underline decoration-neutral-300 decoration-dotted underline-offset-4 transition group-hover/ib:text-ink group-focus-visible/ib:ring-2 group-focus-visible/ib:ring-brand-300">
          {placeholder}
        </span>
        {unit && <span>{unit}</span>}
      </button>
    ) : (
      <BareButton
        title={titleText}
        onClick={openField}
        iconCls={bareEmoji}
        className={`${compact ? 'self-end' : 'self-start'} ${buttonClassName}`}
      >
        {icon}
      </BareButton>
    );
    return slot ? createPortal(el, slot) : el;
  }

  if (!showInput) {
    const button = (
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={titleText}
        aria-label={titleText}
        // (the speed row wraps upward: its bottom is "start")
        className={`${squareBtnBase} border-neutral-300 bg-white text-ink-soft hover:border-brand-400 hover:text-ink ${
          compact ? 'self-end' : 'self-start'
        } ${buttonClassName}`}
      >
        {/* leading-none + block strip the emoji line-height so it sits dead
            centre instead of riding the text baseline. */}
        <span aria-hidden className="block text-base leading-none">
          {icon}
        </span>
      </button>
    );
    return slot ? createPortal(button, slot) : button;
  }

  const reg = register(fieldPath, { setValueAs: numericSetValueAs });
  return (
    <div className={expandedClassName}>
      {/* Phone: no label above — the grey hint is the value it would
          inherit, else the field's name, its name too while a value of its
          own is retyped (data-name-hint); the full description is the
          tooltip. Wider: the label (and what it inherits) above, the hint
          just the inherited value. A tracked calc: "⚡ 2,1 m/min" as text,
          the field on a tap. */}
      <TapToEdit
        names={[fieldPath]}
        title={titleText}
        render={([v], fmt) => (
          <>
            <span aria-hidden>{icon}</span>
            <EditNum name={fieldPath}>{fmt(v)}</EditNum>
            {unit && <span className="text-ink-soft">{unit}</span>}
          </>
        )}
      >
      {!isPhone && (
        <label className={labelBase}>
          {label}
          {inheritLabel && (
            <span className="ml-1 normal-case text-ink-soft">
              ({inheritLabel})
            </span>
          )}
        </label>
      )}
      <input
        type="number"
        min={inputProps.min}
        step={inputProps.step}
        inputMode={inputProps.inputMode}
        autoFocus={open && !hasValue}
        placeholder={
          isPhone ? (hasValue ? label : (placeholder ?? label)) : placeholder
        }
        data-name-hint={isPhone || undefined}
        title={titleText}
        aria-label={titleText}
        className={`${compact ? sizeInputBase : inputBase} ${isPhone ? '' : 'mt-1'}`}
        {...errorAttrs(errorMessage)}
        {...reg}
        {...chainHandlers(chain)}
        onBlur={(e) => {
          // RHF blur first (validation, dirty/touched flags), then collapse
          // only if the input was actually left empty. Reading the DOM value
          // directly avoids stale useWatch state and intermediate values
          // (typing "1." briefly parses to 1 — we shouldn't collapse on that).
          reg.onBlur(e);
          chain?.commit();
          if (e.target.value === '') setOpen(false);
        }}
      />
      </TapToEdit>
    </div>
  );
}

/**
 * What an order's Calcolo Avanzato fields share — the produced counts of all
 * its sizes together decide which way of counting is open:
 * The 'rate × count' path (perPallet × pallets, perPackage × packages) is
 * *fully active* only when both rate AND count are filled. The direct path
 * (sheets / profiles) is blocked just in that combined state — knowing the
 * rate alone is fine: the user often types in produced sheets/profiles and
 * reads pallets/pacchi as a derived value. Conversely, a stale count after the
 * rate is cleared keeps its own input disabled (gated by !rateEntered) and
 * stops contributing, so it must not keep the direct path locked either.
 * NB: the *rate* input (sheetsPerPallet / profilesPerPackage) is never
 * disabled — it also drives the total pallet/package count, so the user must
 * be able to type it alongside a direct produced-sheets/profiles value.
 */
function useAdvancedFlags(idx: number) {
  const { control } = useFormContext<FormValues>();
  const sumOf = (arr: { value?: number }[] | undefined) =>
    (arr ?? []).reduce((sum, e) => sum + (e?.value ?? 0), 0);

  // Watch the produced arrays directly — useWatch reacts to every change
  // (RHF mode='onBlur' on the form doesn't suppress watch updates), so the
  // mutually-exclusive disabled flags flip back the moment a field is
  // cleared.
  const watchedProfiles = useWatch({
    control,
    name: `orders.${idx}.producedProfiles`,
  });
  const watchedPackages = useWatch({
    control,
    name: `orders.${idx}.producedPackages`,
  });
  const watchedSheets = useWatch({
    control,
    name: `orders.${idx}.producedSheets`,
  });
  const watchedPerPallet = useWatch({
    control,
    name: `orders.${idx}.sheetsPerPallet`,
  });
  const watchedPallets = useWatch({
    control,
    name: `orders.${idx}.producedPallets`,
  });
  const watchedSizes = useWatch({ control, name: `orders.${idx}.sizes` });
  const watchedProfilesPerPackage = useWatch({
    control,
    name: `orders.${idx}.profilesPerPackage`,
  });
  const perPackageEntered =
    (watchedSizes ?? []).some((s) => (s?.profilesPerPackage ?? 0) > 0) ||
    sumOf(watchedProfilesPerPackage) > 0;

  const profilesEntered = sumOf(watchedProfiles) > 0;
  const packagesEntered = sumOf(watchedPackages) > 0;
  const sheetsEntered = sumOf(watchedSheets) > 0;
  const perPalletEntered = sumOf(watchedPerPallet) > 0;
  const palletsEntered = sumOf(watchedPallets) > 0;

  // Lastre per bancale per size: own (first filled entry of the size), else
  // the previous size's of this order (never across orders) — shown greyed in
  // an empty rate field so the inherited value can be seen and overridden.
  const ratePerSize: (number | undefined)[] = [];
  (watchedSizes ?? []).forEach((_, i) => {
    const own = (watchedPerPallet ?? []).find(
      (e, p) => (e?.sizeIndex ?? p) === i && (e?.value ?? 0) > 0,
    )?.value;
    ratePerSize[i] = own ?? ratePerSize[i - 1];
  });
  // Profili per pacco per size, the same way (from the size rows).
  const perPaccoPerSize: (number | undefined)[] = [];
  (watchedSizes ?? []).forEach((s, i) => {
    const own = Number(s?.profilesPerPackage);
    perPaccoPerSize[i] = own > 0 ? own : perPaccoPerSize[i - 1];
  });

  return {
    perPackageEntered,
    perPalletEntered,
    sheetsBlockedByPalletPath: perPalletEntered && palletsEntered,
    palletPathBlockedBySheets: sheetsEntered,
    profilesBlockedByPackagePath: perPackageEntered && packagesEntered,
    packagePathBlockedByProfiles: profilesEntered,
    ratePerSize,
    perPaccoPerSize,
  };
}

/** Did this size (null: the whole order) have produced counts when the form
 *  mounted — a tracked calc filled them from the time gone by. */
function producedAtMount(
  order: FormValues['orders'][number] | undefined,
  sizeIdx: number | null,
): boolean {
  const sum = (a?: { value?: number; sizeIndex?: number }[]) =>
    (a ?? []).reduce(
      (s, e, p) =>
        sizeIdx === null || (e?.sizeIndex ?? p) === sizeIdx
          ? s + (e?.value ?? 0)
          : s,
      0,
    );
  return (
    sum(order?.producedProfiles) > 0 ||
    sum(order?.producedPackages) > 0 ||
    sum(order?.producedSheets) > 0 ||
    sum(order?.producedPallets) > 0
  );
}

/** A size's buttons in its Calcolo Avanzato: ✓ only for multi-size orders
 *  (single-size: "Completa Ordine" in the order header), ▶ not on the size in
 *  production (it runs already), ⏹ only there. Undefined: nothing to show. */
function sizeActionsFor({
  sizeIdx,
  totalSizes,
  activeSizeIdx,
  onCompleteSize,
  onPrioritizeSize,
  onStop,
  onHalt,
  t,
}: {
  sizeIdx: number;
  totalSizes: number;
  activeSizeIdx?: number | null;
  onCompleteSize?: (sizeIdx: number) => void;
  onPrioritizeSize?: (sizeIdx: number) => void;
  onStop?: () => void;
  /** "Ferma fino a…" (HaltContext) — on the size in production. */
  onHalt?: () => void;
  t: TFunction;
}): ReactNode {
  const complete =
    onCompleteSize && totalSizes > 1 ? () => onCompleteSize(sizeIdx) : undefined;
  const prioritize =
    onPrioritizeSize && sizeIdx !== activeSizeIdx
      ? () => onPrioritizeSize(sizeIdx)
      : undefined;
  const stop = onStop && sizeIdx === activeSizeIdx ? onStop : undefined;
  const halt = onHalt && sizeIdx === activeSizeIdx ? onHalt : undefined;
  if (!complete && !prioritize && !stop && !halt) return undefined;
  return (
    <SizeActions
      onComplete={complete}
      onPrioritize={prioritize}
      onStop={stop}
      onHalt={halt}
      t={t}
    />
  );
}

/** The amber note over Calcolo Avanzato counts a tracked calc filled in. */
function AutoFilledNote({ t, action }: { t: TFunction; action?: ReactNode }) {
  // (a tracked calc: close to its values)
  const textMode = useContext(TextModeContext);
  return (
    <div
      className={`${textMode ? 'mb-0.5 items-center' : 'mb-2 items-start'} flex justify-between gap-2`}
    >
      <p className="text-[11px] font-medium text-amber-700">
        ↳ {t('orders.advanced.autoFilledNote')}
      </p>
      {action}
    </div>
  );
}

/** Calcolo Avanzato of a total-meters order (Σ): no sizes, so one section for
 *  the order, under its Metri Totali. */
function AdvancedSection({
  idx,
  mode,
  t,
  activeSizeIdx,
  onPrioritizeSize,
  onStop,
}: {
  idx: number;
  mode: CalculatorMode;
  t: TFunction;
  /** The order's step in production (0) — gets the ⏹ button. */
  activeSizeIdx?: number | null;
  /** ▶ produce it next, out of the queue. */
  onPrioritizeSize?: (sizeIdx: number) => void;
  /** ⏹ "Ferma produzione" — set on the order in production (saved view):
   *  stop it and pick what's really running now. */
  onStop?: () => void;
}) {
  'use no memo';
  const { getValues } = useFormContext<FormValues>();
  const f = useAdvancedFlags(idx);
  const textMode = useContext(TextModeContext);
  const isProfiles = mode === 'profiles';
  // Produced values at mount → a tracked calc: opens by itself, framed amber
  // so the time-based fill is obvious.
  const [hadProducedAtMount] = useState(() =>
    producedAtMount(getValues(`orders.${idx}`), null),
  );
  const halt = useContext(HaltContext);
  const [expanded, setExpanded] = useState(hadProducedAtMount);
  // A single production step: its buttons up top.
  const orderActions = sizeActionsFor({
    sizeIdx: 0,
    totalSizes: 1,
    activeSizeIdx,
    onPrioritizeSize,
    onStop,
    onHalt: halt,
    t,
  });

  return (
    <div className="pt-2">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
        data-view
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 transition hover:text-brand-800 sm:text-sm"
      >
        {expanded ? '▾' : '▸'} {t('orders.advancedToggle')}
      </button>

      {expanded && (
        <div
          className={`rounded-md border bg-brand-50/40 ${
            textMode ? 'mt-1 px-2 py-1 sm:px-3 sm:py-1.5' : 'mt-2 p-2 sm:p-3'
          } ${
            hadProducedAtMount ? 'amber-blink border-amber-300' : 'border-brand-100'
          }`}
        >
          {hadProducedAtMount ? (
            <AutoFilledNote t={t} action={orderActions} />
          ) : (
            orderActions && (
              <div className="mb-2 flex justify-end">{orderActions}</div>
            )
          )}
          {isProfiles ? (
            <BatchRowsArray
              orderIdx={idx}
              countFieldName="producedProfiles"
              rateFieldName="profilesPerPackage"
              totalFieldName="producedPackages"
              countLabel={t('orders.advanced.profilesProduced')}
              lengthLabel={t('orders.profileLength')}
              rateLabel={t('orders.profilesPerPackage')}
              totalLabel={t('orders.advanced.packagesProduced')}
              countDisabled={f.profilesBlockedByPackagePath}
              rateDisabled={false}
              totalDisabled={
                f.packagePathBlockedByProfiles || !f.perPackageEntered
              }
              t={t}
            />
          ) : (
            <BatchRowsArray
              orderIdx={idx}
              countFieldName="producedSheets"
              rateFieldName="sheetsPerPallet"
              totalFieldName="producedPallets"
              countLabel={t('orders.advanced.sheetsProduced')}
              lengthLabel={t('orders.sheetLength')}
              rateLabel={t('orders.advanced.sheetsPerPallet')}
              totalLabel={t('orders.advanced.palletsProduced')}
              countDisabled={f.sheetsBlockedByPalletPath}
              rateDisabled={false}
              totalDisabled={f.palletPathBlockedBySheets || !f.perPalletEntered}
              t={t}
            />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A size's Calcolo Avanzato, under its own row: a small grey toggle (not
 * like the order's red links — "Leggi Misure da Foto"), the size's produced
 * counts and buttons in its panel. Opens by itself on the size in production and on one
 * a tracked calc filled in (amber, with its note).
 */
function SizeAdvancedPanel({
  orderIdx,
  sizeIdx,
  totalSizes,
  aside,
  mode,
  t,
  activeSizeIdx,
  onCompleteSize,
  onPrioritizeSize,
  onStop,
}: {
  orderIdx: number;
  sizeIdx: number;
  totalSizes: number;
  /** On the toggle's line, at the right (the size groups' split / merge). */
  aside?: ReactNode;
  mode: CalculatorMode;
  t: TFunction;
  /** The size in production on this (active) order — gets the ⏹ button. */
  activeSizeIdx?: number | null;
  /** ✓ mark one size fully produced (multi-size orders). */
  onCompleteSize?: (sizeIdx: number) => void;
  /** ▶ produce this size next, out of the queue. */
  onPrioritizeSize?: (sizeIdx: number) => void;
  /** ⏹ "Ferma produzione" (the order in production). */
  onStop?: () => void;
}) {
  'use no memo';
  const { getValues } = useFormContext<FormValues>();
  const f = useAdvancedFlags(orderIdx);
  const textMode = useContext(TextModeContext);
  const [hadProducedAtMount] = useState(() =>
    producedAtMount(getValues(`orders.${orderIdx}`), sizeIdx),
  );
  const [open, setOpen] = useState(
    hadProducedAtMount || sizeIdx === activeSizeIdx,
  );
  const halt = useContext(HaltContext);
  const actions = sizeActionsFor({
    sizeIdx,
    totalSizes,
    activeSizeIdx,
    onCompleteSize,
    onPrioritizeSize,
    onStop,
    onHalt: halt,
    t,
  });
  const uid = getValues(`orders.${orderIdx}.sizes.${sizeIdx}.uid`);

  return (
    <div className={textMode ? 'mt-1' : 'mt-1.5'}>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          data-view
          className="inline-flex items-center gap-1 text-[10px] leading-tight font-medium text-ink-soft transition hover:text-brand-700 sm:text-[11px]"
        >
          <span aria-hidden>{open ? '▾' : '▸'}</span>
          {t('orders.advancedToggle')}
        </button>
        {aside}
      </div>
      {open && (
        <div
          className={`rounded-md border bg-brand-50/40 ${
            textMode ? 'mt-1 px-2 py-1 sm:px-3 sm:py-1.5' : 'mt-1.5 p-2 sm:p-3'
          } ${
            hadProducedAtMount ? 'amber-blink border-amber-300' : 'border-brand-100'
          }`}
        >
          {/* Filled in: the size's buttons beside the note, not on a line
              of their own. */}
          {hadProducedAtMount && <AutoFilledNote t={t} action={actions} />}
          {mode === 'profiles' ? (
            <SizeAdvancedBlockProfili
              // Keyed by the size's stable uid: a block (and its seeded row)
              // follows its size through insert / remove / reorder.
              key={uid ?? sizeIdx}
              orderIdx={orderIdx}
              sizeIdx={sizeIdx}
              actions={hadProducedAtMount ? undefined : actions}
              countDisabled={f.profilesBlockedByPackagePath}
              totalDisabled={
                f.packagePathBlockedByProfiles || !f.perPackageEntered
              }
              showTotal={(f.perPaccoPerSize[sizeIdx] ?? 0) > 0}
              countLabel={t('orders.advanced.profilesProduced')}
              totalLabel={t('orders.advanced.packagesProduced')}
              t={t}
            />
          ) : (
            <SizeAdvancedBlockListi
              key={uid ?? sizeIdx}
              orderIdx={orderIdx}
              sizeIdx={sizeIdx}
              actions={hadProducedAtMount ? undefined : actions}
              inheritedRate={f.ratePerSize[sizeIdx]}
              countDisabled={f.sheetsBlockedByPalletPath}
              rateDisabled={false}
              totalDisabled={f.palletPathBlockedBySheets || !f.perPalletEntered}
              countLabel={t('orders.advanced.sheetsProduced')}
              rateLabel={t('orders.advanced.sheetsPerPallet')}
              totalLabel={t('orders.advanced.palletsProduced')}
              t={t}
            />
          )}
        </div>
      )}
    </div>
  );
}

function OrderNameField({
  idx,
  mode,
  t,
  onRename,
  openNumber,
}: {
  idx: number;
  mode: CalculatorMode;
  t: TFunction;
  /** A new product for the order (what it does to its block: the list). */
  onRename: (idx: number, np: NewProduct) => void;
  /** Mount with the order-number field open (a new order in a numbered queue). */
  openNumber: boolean;
}) {
  'use no memo';
  const { control, register } = useFormContext<FormValues>();
  const textMode = useContext(TextModeContext);
  const value = useWatch({
    control,
    name: `orders.${idx}.productName`,
    defaultValue: '',
  });
  const hasValue = typeof value === 'string' && value.length > 0;
  const orderNumber = useWatch({
    control,
    name: `orders.${idx}.orderNumber`,
    defaultValue: '',
  });
  const hasNumber = typeof orderNumber === 'string' && orderNumber.length > 0;
  // "#N" opens the order-number field; with it on screen the product name
  // takes the line below.
  const [open, setOpen] = useState(openNumber);
  const showNumber = open || hasNumber;
  const { products } = useCatalog();
  // Filter catalog suggestions by active tab (sheets vs profiles).
  const filtered = useMemo(
    () => products.filter(p => p.category === mode),
    [products, mode],
  );

  // Custom combobox (replaces native <datalist>, which on iOS Safari /
  // Android Chrome shows suggestions in the keyboard smart-bar instead of a
  // dropdown — confusing UX). Same behaviour on every device now.
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Phone-only: expand the suggestion list into a full-screen picker so long
  // product names are fully readable. Toggled by a button under the list.
  const [fullScreen, setFullScreen] = useState(false);
  // Changing the product: the field opens empty, its name ("Nome Prodotto") as
  // the grey hint — left untouched, the order keeps its product; what's typed
  // replaces it. null = not editing. Mirrored in a ref: a pick from the
  // list ends the editing and blurs the input in the same event, before a
  // re-render.
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const setDraft = (d: string | null) => {
    draftRef.current = d;
    setDraftState(d);
  };
  const inputRef = useRef<HTMLInputElement>(null);
  // A tap on the field while it's already being edited opens / closes the list
  // (the first tap opens it via focus).
  const tapWhileFocusedRef = useRef(false);
  // Touch screens: the first tap only opens the list (no keyboard over it);
  // a tap with the list open puts the cursor in. Where the touch started — a
  // finger that moved was a scroll, not a tap.
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Close on click outside (also handles taps on mobile via mousedown).
  useEffect(() => {
    if (!dropdownOpen) return;
    function onDocMouseDown(e: MouseEvent) {
      if (!wrapperRef.current?.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [dropdownOpen]);

  // The list stays on screen and as wide as the field: under it, or above it
  // when there's no room (screen bottom, keyboard).
  const isPhone = useMediaQuery('(max-width: 639px)');
  const [drop, setDrop] = useState<{ up: boolean; maxHeight: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    if (!dropdownOpen) return;
    const place = () => {
      const el = wrapperRef.current;
      if (el) setDrop(placeMenu(el, 320));
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
    };
  }, [dropdownOpen]);

  // Filter visible suggestions by what's typed (nothing yet → all of them).
  const query = (draft ?? '').toLowerCase().trim();
  const suggestions = useMemo(
    () =>
      query === ''
        ? filtered
        : filtered.filter((p) => p.name.toLowerCase().includes(query)),
    [filtered, query],
  );

  const pickProduct = (p: (typeof filtered)[number]) => {
    setDropdownOpen(false);
    onRename(idx, { name: p.name, product: p });
  };

  // Done typing (blur / Enter / closing the full-screen list): nothing typed →
  // the product stays; a catalog product's name → that product, with its
  // parameters; anything else → just the new name.
  const commitDraft = () => {
    const typed = draftRef.current?.trim();
    setDraft(null);
    if (!typed) return;
    const p = filtered.find((x) => sameProduct(x.name, typed));
    if (p) pickProduct(p);
    else onRename(idx, { name: typed });
  };
  const pickFromList = (p: (typeof filtered)[number]) => {
    setDraft(null);
    pickProduct(p);
    inputRef.current?.blur();
  };
  // The product's name while it's not being edited: a copy over the field
  // that scrolls when the name is longer than the field.
  const showStill = draft === null && hasValue;

  return (
    // (a tracked calc: its items are the header line's own — see the order
    // card's header)
    <div
      className={
        textMode ? 'contents' : 'flex min-w-0 flex-1 flex-wrap items-center gap-2'
      }
    >
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        title={t('orders.orderNumber')}
        aria-expanded={showNumber}
        // The "#N" badge stays in the read-only view (the inputs themselves
        // can't be edited there). A tracked calc: just "#N" in red, hover /
        // focus on the text itself.
        data-view
        className={
          textMode
            ? 'group/ib flex h-7 shrink-0 items-center text-sm font-bold text-brand-600 focus:outline-none sm:h-8 sm:text-base'
            : 'flex h-7 shrink-0 items-center justify-center rounded-md bg-brand-600 px-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-brand-700 sm:h-8 sm:text-sm'
        }
      >
        {textMode ? (
          <span className="rounded-sm px-0.5 transition group-hover/ib:text-brand-800 group-focus-visible/ib:ring-2 group-focus-visible/ib:ring-brand-300 group-active/ib:scale-95">
            #{idx + 1}
          </span>
        ) : (
          `#${idx + 1}`
        )}
      </button>
      {showNumber && (
        <TapToEdit
          names={[`orders.${idx}.orderNumber`]}
          title={t('orders.orderNumber')}
          className="shrink-0"
          render={([v]) => (
            <span data-edit={`orders.${idx}.orderNumber`}>
              <OrderNumberTag value={String(v)} />
            </span>
          )}
        >
        <input
          id={`order-number-${idx}`}
          type="text"
          autoComplete="off"
          autoFocus={open && !hasNumber}
          placeholder={t('orders.orderNumber')}
          data-name-hint
          aria-label={t('orders.orderNumber')}
          className="h-8 min-w-0 flex-1 rounded-md border border-neutral-300 bg-white px-2 text-xs text-ellipsis text-ink shadow-sm transition max-sm:placeholder:text-[11px] focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:h-9 sm:px-3 sm:text-sm"
          {...register(`orders.${idx}.orderNumber`)}
          // Keeps the field while its last character is deleted.
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              // On to the quantity, not "Calcola" (the form's own submit).
              e.preventDefault();
              document.getElementById(`qty-${idx}`)?.focus();
            }
          }}
        />
        </TapToEdit>
      )}
      <div
        ref={wrapperRef}
        className={`relative min-w-0 ${
          showNumber ? (textMode ? 'order-2 basis-full' : 'basis-full') : 'flex-1'
        }`}
      >
          <input
            ref={inputRef}
            type="text"
            data-keep-value
            name={`orders.${idx}.productName`}
            autoComplete="off"
            value={draft ?? (typeof value === 'string' ? value : '')}
            // Its name, also while a new product is typed over the current one.
            placeholder={t('orders.productName')}
            // Not being edited, the name is shown by the scrolling copy above.
            // (a tracked calc: no frame until it's tapped — the name reads
            // as text)
            // (the text in line with the number above it, the field a bit
            // lower: no frame to make room for)
            className={`w-full min-w-0 rounded-md border text-xs text-ellipsis transition max-sm:placeholder:text-[11px] ${
              textMode
                ? 'h-7 border-transparent bg-transparent px-0.5 focus:bg-white focus:px-2 focus:shadow-sm sm:h-8 sm:focus:px-3'
                : 'h-8 border-neutral-300 bg-white px-2 shadow-sm sm:h-9 sm:px-3'
            } focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:text-sm ${
              showStill ? 'text-transparent' : 'text-ink'
            }`}
            onFocus={() => {
              setDraft('');
              if (filtered.length > 0) setDropdownOpen(true);
            }}
            onTouchStart={(e) => {
              const p = e.touches[0];
              touchStartRef.current = p ? { x: p.clientX, y: p.clientY } : null;
            }}
            onTouchEnd={(e) => {
              const start = touchStartRef.current;
              touchStartRef.current = null;
              const p = e.changedTouches[0];
              const tap =
                !!start &&
                !!p &&
                Math.hypot(p.clientX - start.x, p.clientY - start.y) < 10;
              if (
                tap &&
                e.cancelable &&
                document.activeElement !== inputRef.current &&
                !dropdownOpen &&
                filtered.length > 0
              ) {
                e.preventDefault(); // no focus → no keyboard yet
                setDropdownOpen(true);
              }
            }}
            onPointerDown={() => {
              tapWhileFocusedRef.current = document.activeElement === inputRef.current;
            }}
            onClick={() => {
              if (tapWhileFocusedRef.current) {
                setDropdownOpen((o) => !o && filtered.length > 0);
              }
            }}
            onChange={(e) => {
              setDraft(e.target.value);
              if (filtered.length > 0) setDropdownOpen(true);
            }}
            onBlur={() => {
              // Moving on to the full-screen list isn't done typing.
              if (!fullScreen) commitDraft();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setDraft(null);
                setDropdownOpen(false);
              }
              if (e.key === 'Enter') {
                // Enter only confirms the product — no "Calcola" (the form's
                // own submit) while a change may still ask about its block.
                e.preventDefault();
                commitDraft();
              }
            }}
          />
          {showStill && (
            // (inset-px: inside the border, the text where the input's is)
            <span
              aria-hidden
              className={`pointer-events-none absolute inset-px flex items-center text-xs text-ink sm:text-sm ${
                textMode ? 'px-0.5' : 'px-2 sm:px-3'
              }`}
            >
              <MarqueeText text={String(value)} />
            </span>
          )}
          {dropdownOpen && suggestions.length > 0 && (
            <div
              // Keep the focus (and what's typed) in the input while a
              // suggestion / the full-screen button is pressed.
              onMouseDown={(e) => e.preventDefault()}
              // As wide as the field on every screen; a long name scrolls.
              className={`absolute right-0 left-0 z-30 overflow-hidden rounded-md border border-neutral-200 bg-white shadow-lg ${
                drop?.up ? 'bottom-full mb-1' : 'top-full mt-1'
              }`}
            >
              <ul
                role="listbox"
                // (the phone's ⤢ button takes ~40px under it)
                style={{
                  maxHeight: drop
                    ? Math.max(120, drop.maxHeight - (isPhone ? 40 : 0))
                    : 240,
                }}
                className="overflow-y-auto py-1"
              >
                {suggestions.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => pickFromList(p)}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs text-ink transition hover:bg-brand-50 hover:text-brand-700 sm:text-sm"
                    >
                      <MarqueeText text={p.name} />
                      <span className="shrink-0 text-[10px] font-medium text-ink-soft sm:text-xs">
                        {p.speed_m_per_min} m/min
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {/* Phone-only: always-visible button to open the full-screen picker. */}
              <button
                type="button"
                onClick={() => {
                  setDraft(draftRef.current ?? '');
                  setFullScreen(true);
                }}
                className="flex w-full items-center justify-center gap-1 border-t border-neutral-100 px-3 py-2 text-xs font-medium text-brand-700 transition hover:bg-brand-50 sm:hidden"
              >
                ⤢ {t('orders.expandList')}
              </button>
            </div>
          )}
      </div>

      {fullScreen &&
        createPortal(
          <div className="fixed inset-0 z-50 flex flex-col bg-white">
            <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-4 py-3">
              <span className="text-sm font-semibold text-ink">
                {t('orders.productName')}
              </span>
              <BareButton
                onClick={() => {
                  setFullScreen(false);
                  setDropdownOpen(false);
                  commitDraft();
                }}
                title={t('actions.close')}
                x="close"
                className="mr-1"
              >
                <CloseIcon className="h-4.5 w-4.5 sm:h-5 sm:w-5" />
              </BareButton>
            </div>
            <div className="border-b border-neutral-100 p-3">
              <input
                type="text"
                data-keep-value
                autoFocus
                autoComplete="off"
                value={draft ?? ''}
                placeholder={t('orders.productName')}
                onChange={(e) => setDraft(e.target.value)}
                className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-ink shadow-sm focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none"
              />
            </div>
            <ul className="flex-1 overflow-y-auto">
              {suggestions.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      pickFromList(p);
                      setFullScreen(false);
                      setDropdownOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-3 border-b border-neutral-100 px-4 py-3 text-left text-sm text-ink transition hover:bg-brand-50 hover:text-brand-700"
                  >
                    <span className="min-w-0 flex-1 break-words">{p.name}</span>
                    <span className="shrink-0 text-xs font-medium text-ink-soft">
                      {p.speed_m_per_min} m/min
                    </span>
                  </button>
                </li>
              ))}
              {suggestions.length === 0 && (
                <li className="px-4 py-3 text-sm text-ink-soft">—</li>
              )}
            </ul>
          </div>,
          document.body,
        )}

    </div>
  );
}

/** Where a dragged order lands in another block. */
/** The open block's pause card (no orders after it yet), as a target: a new
 *  order dropped on it starts that block. Ringed while one is over it. */
function PauseDropZone({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`rounded-lg transition ${
        isOver ? 'ring-2 ring-brand-400 ring-offset-2' : ''
      }`}
    >
      {children}
    </div>
  );
}

function DropLine() {
  return <div aria-hidden className="h-1 rounded-full bg-brand-500" />;
}

// ProducedSizedArray was removed — sizes-mode advanced rows are now grouped
// per size in SizeAdvancedBlock(Listi|Profili) with their own ± controls
// (multiple entries per size, tagged via entry.sizeIndex). The old type is
// kept on the BatchFieldName union for the useTotalLength BatchRowsArray.

// Pick rows that belong to a given size, honoring entry.sizeIndex (with
// fallback to array index for legacy entries without the tag). Returns the
// list of underlying array positions for those rows.
function arrayPositionsForSize(
  entries: { sizeIndex?: number }[] | undefined,
  sizeIdx: number,
): number[] {
  if (!entries || entries.length === 0) return [];
  const positions: number[] = [];
  for (let i = 0; i < entries.length; i++) {
    const tag = entries[i]?.sizeIndex ?? i;
    if (tag === sizeIdx) positions.push(i);
  }
  return positions;
}

const sizeBlockInputCls =
  'h-8 w-full min-w-0 rounded-md border border-neutral-300 bg-white px-2 text-xs text-ink shadow-sm transition max-sm:placeholder:text-[11px] focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:h-9 sm:px-3 sm:text-sm';
const sizeBlockBtnBase = `${squareBtnBase} bg-white`;

/** Field names above the Calcolo Avanzato inputs: small, so a name stays over
 *  its own field. */
const advLabelCls =
  'block text-[9px] leading-tight font-medium tracking-wide text-ink-soft uppercase sm:text-[10px]';

/** The size's buttons (✓ / ▶ / ⏹) over its Calcolo Avanzato entries — no
 *  "#N": the block sits right under its own size row. */
function SizeBlockHeader({ actions }: { actions?: ReactNode }) {
  const textMode = useContext(TextModeContext);
  if (!actions) return null;
  return (
    <div className={`${textMode ? '' : 'mb-1'} flex items-center justify-end gap-2`}>
      {actions}
    </div>
  );
}

/** Profili per pacco's button (Σ rows): a pack, as in the order's row. */
const PACK_ICON = (
  <span aria-hidden className="block text-sm leading-none sm:text-base">
    📦
  </span>
);

/** The rate (lastre per bancale / profili per pacco) folded to a button while
 *  it's empty — a tap opens its field. `small`: among the size's buttons up
 *  top, on a phone. */
function RateButton({
  title,
  icon,
  onOpen,
  onHold,
  small,
}: {
  title: string;
  icon: ReactNode;
  onOpen: () => void;
  /** A hold on it (lastre per bancale: how its pallets are made up). */
  onHold?: () => void;
  small?: boolean;
}) {
  // A tracked calc: just the icon.
  const textMode = useContext(TextModeContext);
  const { t } = useTranslation();
  const press = useLongPress(() => onHold?.(), 500);
  const hold = onHold ? press.handlers : undefined;
  const label = onHold ? `${title} — ${t('orders.advanced.palletsHold')}` : title;
  // The click that ends a hold opens nothing more.
  const open = () => {
    if (!press.wasLongPress()) onOpen();
  };
  if (textMode) {
    return (
      <span className="contents" {...hold}>
        <BareButton title={label} onClick={open} iconCls={`${bareNeutral} ${bareEmoji}`}>
          {icon}
        </BareButton>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      {...hold}
      title={label}
      aria-label={label}
      className={`${
        small
          ? 'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border shadow-sm transition'
          : squareBtnBase
      } border-neutral-300 bg-white text-ink-soft hover:border-brand-400 hover:text-ink`}
    >
      {icon}
    </button>
  );
}

// After «Calcola»: a size the schedule splits (a weekend, a night off, a
// stop…) — how much in each part, when it stops and restarts. Short: the
// results tell it all.
function SplitNote({
  parts,
  t,
  className = '',
}: {
  parts: SizePart[];
  t: TFunction;
  className?: string;
}) {
  const { i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'it';
  const when = (d: Date) => t('orders.split.when', formatDayParts(d, lang, true));
  const qty = (p: SizePart) =>
    p.pieces !== undefined ? String(p.pieces) : `${formatLength(p.metersM)} m`;
  const last = parts.length - 1;
  const texts = parts.map((p, k) =>
      k === 0
        ? t('orders.split.first', { qty: qty(p), when: when(p.end) })
        : k === last
          ? t('orders.split.last', { qty: qty(p), when: when(p.start) })
          : t('orders.split.middle', {
              qty: qty(p),
              from: when(p.start),
              to: when(p.end),
            }),
  );
  return (
    // A part wraps whole, never inside its date.
    <p
      className={`mt-1 text-[11px] font-medium text-amber-700 tabular-nums sm:text-xs ${className}`}
    >
      <span className="whitespace-nowrap">
        ⏸ {t('orders.split.title', { n: parts.length })}
      </span>{' '}
      {texts.map((x, k) => (
        <Fragment key={k}>
          {k > 0 && ' · '}
          <span className="whitespace-nowrap">{x}</span>
        </Fragment>
      ))}
    </p>
  );
}

function SizeSplitNote({
  orderIdx,
  sizeIdx,
  mode,
  t,
  className,
}: {
  orderIdx: number;
  sizeIdx: number;
  mode: CalculatorMode;
  t: TFunction;
  className?: string;
}) {
  'use no memo';
  const result = useScheduleResult();
  const { control } = useFormContext<FormValues>();
  const orderId = useWatch({ control, name: `orders.${orderIdx}.id` });
  const size = useWatch({ control, name: `orders.${orderIdx}.sizes.${sizeIdx}` });
  const parts = sizeSplitFor(rowForOrder(result, orderId), size, sizeIdx, mode);
  return parts ? <SplitNote parts={parts} t={t} className={className} /> : null;
}

function TotalSplitNote({
  idx,
  mode,
  t,
}: {
  idx: number;
  mode: CalculatorMode;
  t: TFunction;
}) {
  'use no memo';
  const result = useScheduleResult();
  const { control } = useFormContext<FormValues>();
  const orderId = useWatch({ control, name: `orders.${idx}.id` });
  const meters = useWatch({ control, name: `orders.${idx}.totalLengthM` });
  const parts = totalSplitFor(rowForOrder(result, orderId), meters, mode);
  return parts ? <SplitNote parts={parts} t={t} /> : null;
}

// Tracked calc (Salvati / Produzione): when this size will be finished — small,
// blinking for the size in production — plus the time one sheet / profile
// takes; not on the line now: when it starts (again). Nothing for a fresh calc, a finished size or
// one changed since the last "Calcola".
function SizeEndNote({
  orderIdx,
  sizeIdx,
  mode,
  t,
}: {
  orderIdx: number;
  sizeIdx: number;
  mode: CalculatorMode;
  t: TFunction;
}) {
  'use no memo';
  const { i18n } = useTranslation();
  const result = useTrackedResult();
  const { control } = useFormContext<FormValues>();
  const orderId = useWatch({ control, name: `orders.${orderIdx}.id` });
  const size = useWatch({ control, name: `orders.${orderIdx}.sizes.${sizeIdx}` });
  const row = rowForOrder(result, orderId);
  const timing = sizeTiming(row, size, sizeIdx);
  if (!result || !row || !timing) return null;
  const lang = i18n.resolvedLanguage ?? 'it';
  const onLine = timing.start.getTime() <= resultNow(result);
  // The size in production (framed in the form), even while the line stops.
  const step = activeStep(result);
  const live = !!step && result.rows[step.row] === row && step.size === timing.index;
  const units = {
    day: t('units.day'),
    hour: t('units.hour'),
    minute: t('units.minute'),
  };
  return (
    <>
      {!onLine && (
        <p className="mt-0.5 text-[11px] text-ink-soft">
          {t(timing.begun ? 'orders.orderResumes' : 'orders.sizeStarts')}{' '}
          <span className="text-ink">{formatShortDateTime(timing.start, lang)}</span>
        </p>
      )}
      <p className="mt-0.5 text-[11px] text-ink-soft">
        {t('orders.sizeEnds')}{' '}
        <span className={live ? 'num-blink' : 'text-ink'}>
          {formatShortDateTime(timing.end, lang)}
        </span>
        {timing.perItemMin !== undefined && (
          <>
            {' · '}
            {t(mode === 'profiles' ? 'orders.perItemProfiles' : 'orders.perItem', {
              time: formatDuration(timing.perItemMin, units),
            })}
          </>
        )}
      </p>
    </>
  );
}

// Tracked calc: when the order starts (not on the line now), when the whole
// of it will be finished (blinking for the order in production), at the end
// of its card — on a collapsed card also how long that still takes.
function OrderEndNote({
  idx,
  t,
  withDuration,
}: {
  idx: number;
  t: TFunction;
  withDuration?: boolean;
}) {
  'use no memo';
  const { i18n } = useTranslation();
  const result = useTrackedResult();
  const { control } = useFormContext<FormValues>();
  const orderId = useWatch({ control, name: `orders.${idx}.id` });
  const row = rowForOrder(result, orderId);
  if (!result || !row || row.remainingMinutes < 0.5) return null;
  const lang = i18n.resolvedLanguage ?? 'it';
  const end = formatDateParts(row.end, lang);
  // Not on the line: when it starts (again, when some of it is made).
  const from = orderStart(row);
  const onLine = from.getTime() <= resultNow(result);
  const start = onLine ? null : formatDateParts(from, lang);
  const begun = orderBegun(row);
  const step = activeStep(result);
  const live = !!step && result.rows[step.row] === row;
  return (
    // One line each, whatever the screen: the type gives way on a narrow one.
    <div className="mt-2 space-y-0.5 border-t border-neutral-200 pt-2 text-[clamp(10px,3vw,12px)] whitespace-nowrap">
      {start && (
        <p className="flex items-baseline justify-between gap-x-2">
          <span className="tracking-wide text-ink-soft uppercase">
            {t(begun ? 'orders.orderResumes' : 'orders.orderStarts')}
          </span>
          <span className="flex gap-x-1.5">
            <span>{start.date}</span>
            <span>{start.time}</span>
          </span>
        </p>
      )}
      <p className="flex items-baseline justify-between gap-x-2">
        <span className="tracking-wide text-ink-soft uppercase">
          {t('orders.orderEnds')}
        </span>
        <span className={`flex gap-x-1.5 ${live ? 'num-blink' : ''}`}>
          <span>{end.date}</span>
          <span>{end.time}</span>
        </span>
      </p>
      {withDuration && (
        <p className="flex items-baseline justify-between gap-x-2">
          <span className="tracking-wide text-ink-soft uppercase">
            {t('results.timeToFinish')}
          </span>
          <span className="font-semibold text-ink">
            {formatDuration(row.remainingMinutes, {
              day: t('units.day'),
              hour: t('units.hour'),
              minute: t('units.minute'),
            })}
          </span>
        </p>
      )}
    </div>
  );
}

/** At the end of a size group / a block in a tracked calc — as the order's
 *  end note: when it ends and what's left of it (none once it's done). */
function SpanEndNote({
  label,
  total,
  t,
}: {
  label: string;
  total: SpanTotal;
  t: TFunction;
}) {
  const { i18n } = useTranslation();
  if (total.minutes < 0.5) return null;
  const end = formatDateParts(total.end, i18n.resolvedLanguage ?? 'it');
  return (
    <div className="space-y-0.5 border-t border-dashed border-neutral-300 pt-1.5 text-[clamp(10px,3vw,12px)] whitespace-nowrap">
      <p className="flex items-baseline justify-between gap-x-2">
        <span className="tracking-wide text-ink-soft uppercase">{label}</span>
        <span className="flex gap-x-1.5 text-ink">
          <span>{end.date}</span>
          <span>{end.time}</span>
        </span>
      </p>
      <p className="flex items-baseline justify-between gap-x-2">
        <span className="tracking-wide text-ink-soft uppercase">
          {t('results.timeToFinish')}
        </span>
        <span className="font-semibold text-ink">
          {formatDuration(total.minutes, {
            day: t('units.day'),
            hour: t('units.hour'),
            minute: t('units.minute'),
          })}
        </span>
      </p>
    </div>
  );
}

/** A size's own rate in Calcolo Avanzato (lastre per bancale, one per entry):
 *  folded to a button while it's empty. */
interface AdvRate {
  /** The field is shown (else its button). */
  open: boolean;
  label: string;
  disabled: boolean;
  title: string;
  /** What the folded rate's button shows. */
  icon: ReactNode;
  onOpen: (rowIdx: number) => void;
  /** A hold on the folded rate's button. */
  onHold?: () => void;
  render: (arrayPos: number, rowIdx: number) => ReactNode;
}

/**
 * A size's Calcolo Avanzato entries: produced count, the rate when it lives
 * here (lastre per bancale) and the produced total (bancali / pacchi).
 * Wide screen: one line per entry — count | rate | total | − +. Phone, with a
 * rate: the count on its line with − +, the rate and the total on the line
 * below; the folded rate's button joins the size's buttons up top (✓ ▶ ⏹ of
 * a tracked calc) — without them (a new calc) it sits beside the count.
 */
function AdvBlockLayout({
  isPhone,
  sizeIdx,
  actions,
  rows,
  labels,
  disabled,
  rate,
  showTotal,
  renderCount,
  renderTotal,
  onRemove,
  onAdd,
  t,
}: {
  isPhone: boolean;
  sizeIdx: number;
  actions?: ReactNode;
  /** The entries' array positions (null: not seeded yet). */
  rows: (number | null)[];
  labels: { count: string; total: string };
  disabled: { count: boolean; total: boolean };
  /** None: the rate is set elsewhere (profili per pacco: the size row). */
  rate?: AdvRate;
  showTotal: boolean;
  renderCount: (arrayPos: number) => ReactNode;
  renderTotal: (arrayPos: number) => ReactNode;
  onRemove: (rowIdx: number) => void;
  onAdd: () => void;
  t: TFunction;
}) {
  'use no memo';
  // A total that can't be entered (bancali prodotti while the count path is
  // in use, or before a rate): not shown at all.
  const total = showTotal && !disabled.total;
  // A tracked calc: − / + as bare icons.
  const textMode = useContext(TextModeContext);
  const off = (
    <input
      type="number"
      disabled
      className={`${sizeBlockInputCls} opacity-40`}
      placeholder="—"
    />
  );
  const nameCls = (d: boolean) =>
    `${advLabelCls} self-end ${d ? 'opacity-40' : ''}`;
  const rateCell = (r: AdvRate, arrayPos: number | null, rowIdx: number) =>
    arrayPos === null ? off : r.render(arrayPos, rowIdx);
  const rowButtons = (rowIdx: number, arrayPos: number | null) =>
    textMode ? (
      <BareRowButtons
        onRemove={() => onRemove(rowIdx)}
        onAdd={onAdd}
        removeDisabled={rows.length <= 1 || arrayPos === null}
        t={t}
      />
    ) : (
    <>
      <button
        type="button"
        onClick={() => onRemove(rowIdx)}
        disabled={rows.length <= 1 || arrayPos === null}
        className={`${sizeBlockBtnBase} border-neutral-300 text-ink-soft hover:border-danger hover:text-danger`}
        aria-label={t('orders.removeSize')}
        title={t('orders.removeSize')}
      >
        −
      </button>
      <button
        type="button"
        onClick={onAdd}
        className={`${sizeBlockBtnBase} border-brand-300 font-bold text-brand-700 hover:border-brand-600 hover:bg-brand-50`}
        aria-label={t('orders.addSize')}
        title={t('orders.addSize')}
      >
        +
      </button>
    </>
    );

  if (!isPhone || !rate) {
    // One grid for the names and the rows: a name stays over its field.
    const cols = [
      'minmax(0,1fr)',
      ...(rate ? [rate.open ? 'minmax(0,1fr)' : 'auto'] : []),
      ...(total ? ['minmax(0,1fr)'] : []),
      'auto',
      'auto',
    ].join(' ');
    return (
      <>
        <SizeBlockHeader actions={actions} />
        <div
          className={`grid items-center gap-x-1.5 sm:gap-x-2 ${textMode ? 'gap-y-0' : 'gap-y-1.5'}`}
          style={{ gridTemplateColumns: cols }}
        >
          {/* The names over the fields — on a phone the count's is its hint;
              no line of names when there's none to show (nor in a tracked
              calc: each value's text carries its name). */}
          {!textMode && (!isPhone || rate?.open || total) && (
            <>
              <span className={nameCls(disabled.count)}>
                {isPhone ? '' : labels.count}
              </span>
              {rate && (
                <span className={nameCls(rate.disabled)}>
                  {rate.open ? rate.label : ''}
                </span>
              )}
              {total && <span className={advLabelCls + ' self-end'}>{labels.total}</span>}
              <span />
              <span />
            </>
          )}
          {rows.map((arrayPos, rowIdx) => (
            <Fragment key={`${sizeIdx}-${rowIdx}-${arrayPos ?? 'new'}`}>
              {arrayPos === null ? off : renderCount(arrayPos)}
              {rate &&
                (rate.open ? (
                  rateCell(rate, arrayPos, rowIdx)
                ) : (
                  <RateButton
                    title={rate.title}
                    icon={rate.icon}
                    onOpen={() => rate.onOpen(rowIdx)}
                    onHold={rate.onHold}
                  />
                ))}
              {total && (arrayPos === null ? off : renderTotal(arrayPos))}
              {rowButtons(rowIdx, arrayPos)}
            </Fragment>
          ))}
        </div>
      </>
    );
  }

  // Phone: count | − + on one line (the count named by its hint); rate |
  // total on the line below it.
  const lineTwo = rate.open || total;
  // No size buttons up top (a new calc): the folded rate's button stays in
  // the count's line rather than taking a line of its own.
  const rateInline = !rate.open && !actions;
  return (
    <>
      <SizeBlockHeader
        actions={
          actions ? (
            <div className="flex items-center gap-1.5">
              {!rate.open && (
                <RateButton
                  small
                  title={rate.title}
                  icon={rate.icon}
                  onOpen={() => rate.onOpen(0)}
                  onHold={rate.onHold}
                />
              )}
              {actions}
            </div>
          ) : undefined
        }
      />
      <div
        className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-x-1.5 ${
          textMode ? 'gap-y-0' : 'gap-y-1.5'
        }`}
      >
        {rows.map((arrayPos, rowIdx) => (
          <Fragment key={`${sizeIdx}-${rowIdx}-${arrayPos ?? 'new'}`}>
            <div className="col-span-2 flex min-w-0 items-center gap-1.5">
              <div className="min-w-0 flex-1">
                {arrayPos === null ? off : renderCount(arrayPos)}
              </div>
              {rateInline && (
                <RateButton
                  title={rate.title}
                  icon={rate.icon}
                  onOpen={() => rate.onOpen(rowIdx)}
                  onHold={rate.onHold}
                />
              )}
            </div>
            {rowButtons(rowIdx, arrayPos)}
            {lineTwo && rowIdx === 0 && !textMode && (
              <>
                <span className={nameCls(rate.disabled)}>
                  {rate.open ? rate.label : ''}
                </span>
                <span className={advLabelCls + ' self-end'}>
                  {total ? labels.total : ''}
                </span>
                <span />
                <span />
              </>
            )}
            {lineTwo &&
              (textMode && !total ? (
                // (a tracked calc, no total: the rate's text across the line,
                // its name not cut short)
                <>
                  <div className="col-span-2 min-w-0">
                    {rateCell(rate, arrayPos, rowIdx)}
                  </div>
                  <span />
                  <span />
                </>
              ) : (
                <>
                  {rate.open ? rateCell(rate, arrayPos, rowIdx) : <span />}
                  {total ? (arrayPos === null ? off : renderTotal(arrayPos)) : <span />}
                  <span />
                  <span />
                </>
              ))}
          </Fragment>
        ))}
      </div>
    </>
  );
}

function SizeAdvancedBlockListi({
  orderIdx,
  sizeIdx,
  countDisabled,
  rateDisabled,
  totalDisabled,
  countLabel,
  rateLabel,
  totalLabel,
  t,
  actions,
  inheritedRate,
}: {
  orderIdx: number;
  sizeIdx: number;
  /** The lastre-per-bancale in force for this size (its own, else inherited
   *  from the previous size of the order) — shown greyed in empty rate fields. */
  inheritedRate?: number;
  countDisabled: boolean;
  rateDisabled: boolean;
  totalDisabled: boolean;
  countLabel: string;
  rateLabel: string;
  totalLabel: string;
  t: TFunction;
  /** Per-size action buttons shown in the block header. */
  actions?: ReactNode;
}) {
  'use no memo';
  const { register, control, getValues, setValue } = useFormContext<FormValues>();
  const isPhone = useMediaQuery('(max-width: 639px)');
  const sheets = useFieldArray({
    control,
    name: `orders.${orderIdx}.producedSheets`,
  });
  const watchedSizes = useWatch({ control, name: `orders.${orderIdx}.sizes` });
  const rates = useFieldArray({
    control,
    name: `orders.${orderIdx}.sheetsPerPallet`,
  });
  const totals = useFieldArray({
    control,
    name: `orders.${orderIdx}.producedPallets`,
  });

  const watchedSheets = useWatch({
    control,
    name: `orders.${orderIdx}.producedSheets`,
  });
  const watchedRates = useWatch({
    control,
    name: `orders.${orderIdx}.sheetsPerPallet`,
  });
  const positions = arrayPositionsForSize(watchedSheets, sizeIdx);
  // Always render at least one row, even if no entries exist yet for this
  // size (e.g. brand-new order, brand-new size).
  const rows: (number | null)[] = positions.length > 0 ? positions : [null];

  // Seeding only — never steal the focus (RHF focuses an appended row).
  const appendAll = () => {
    const opts = { shouldFocus: false };
    sheets.append({ value: undefined, sizeIndex: sizeIdx }, opts);
    rates.append({ value: undefined, sizeIndex: sizeIdx }, opts);
    totals.append({ value: undefined, sizeIndex: sizeIdx }, opts);
  };

  // Seed an empty entry for this size so its inputs are directly typeable —
  // every size behaves like the first, without needing a manual "+" first.
  const seededRef = useRef(false);
  useEffect(() => {
    if (!seededRef.current && positions.length === 0) {
      seededRef.current = true;
      appendAll();
    }
    // once, on mount of this size block
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const removeAll = (rowIdx: number) => {
    const arrayPos = rows[rowIdx];
    if (arrayPos === null || arrayPos === undefined) return;
    sheets.remove(arrayPos);
    rates.remove(arrayPos);
    totals.remove(arrayPos);
  };

  // Lastre per bancale folds to a 📦 button while no entry of the size has
  // its own; opened (or filled), every entry shows the field. Bancali
  // prodotti only once a rate is in force here (its own, or the previous
  // size's).
  const hasOwnRate = (all: { value?: number }[] | undefined) =>
    positions.some((p) => (all?.[p]?.value ?? 0) > 0);
  const ownRate = hasOwnRate(watchedRates);
  const [rateOpened, setRateOpened] = useState(false);
  const [focusRow, setFocusRow] = useState<number | null>(null);
  const rateOpen = rateOpened || ownRate;
  const rateTitle =
    !ownRate && inheritedRate
      ? `${rateLabel} (${t('orders.optionalInherit')}: ${inheritedRate})`
      : rateLabel;

  // Its pallets (a hold on 📦, a tap on their line): «Lastre per Fila», the
  // order's composition — and what comes of them.
  const [palletsOpen, setPalletsOpen] = useState(false);
  const rateOf = (i: number) =>
    (watchedRates ?? []).find(
      (e, p) => (e?.sizeIndex ?? p) === i && (e?.value ?? 0) > 0,
    )?.value;
  let prevRate: number | undefined;
  let prevPerRow = 1;
  for (let i = 0; i < sizeIdx; i++) {
    prevRate = rateOf(i) ?? prevRate;
    prevPerRow = watchedSizes?.[i]?.sheetsPerRow ?? prevPerRow;
  }
  const size = watchedSizes?.[sizeIdx];
  const perRow = size?.sheetsPerRow ?? prevPerRow;
  const plan = palletPlan(size?.sheets, inheritedRate, perRow, size?.palletRows);
  const applyPallets = (v: PalletSetupValue) => {
    const opts = { shouldDirty: true };
    // Its own rate on its first entry (cleared: on all of them).
    positions.forEach((p, k) => {
      if (k === 0 || v.rate === undefined) {
        setValue(`orders.${orderIdx}.sheetsPerPallet.${p}.value`, k === 0 ? v.rate : undefined, opts);
      }
    });
    setValue(
      `orders.${orderIdx}.sizes.${sizeIdx}.sheetsPerRow`,
      size?.sheetsPerRow !== undefined || v.sheetsPerRow !== prevPerRow
        ? v.sheetsPerRow
        : undefined,
      opts,
    );
    setValue(`orders.${orderIdx}.sizes.${sizeIdx}.palletRows`, v.palletRows, opts);
    setPalletsOpen(false);
  };
  // Left empty → folded again.
  const foldRate = () => {
    if (!hasOwnRate(getValues(`orders.${orderIdx}.sheetsPerPallet`))) {
      setRateOpened(false);
    }
  };

  return (
    <div>
      <AdvBlockLayout
        isPhone={isPhone}
        sizeIdx={sizeIdx}
        actions={actions}
        rows={rows}
        labels={{ count: countLabel, total: totalLabel }}
        disabled={{ count: countDisabled, total: totalDisabled }}
        showTotal={(inheritedRate ?? 0) > 0}
        rate={{
          open: rateOpen,
          label: rateLabel,
          disabled: rateDisabled,
          title: rateTitle,
          icon: <PalletIcon className="h-4 w-4 sm:h-5 sm:w-5" />,
          onOpen: (rowIdx) => {
            setFocusRow(rowIdx);
            setRateOpened(true);
          },
          onHold: () => setPalletsOpen(true),
          render: (p, rowIdx) => {
            const reg = register(
              `orders.${orderIdx}.sheetsPerPallet.${p}.value`,
              { setValueAs: numericSetValueAs },
            );
            return advText(
              `orders.${orderIdx}.sheetsPerPallet.${p}.value`,
              rateLabel,
              rateDisabled,
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                disabled={rateDisabled}
                autoFocus={focusRow === rowIdx}
                placeholder={inheritedRate ? String(inheritedRate) : undefined}
                title={rateTitle}
                className={`${sizeBlockInputCls} ${rateDisabled ? 'opacity-40 pointer-events-none' : ''}`}
                {...reg}
                onBlur={(e) => {
                  void reg.onBlur(e);
                  foldRate();
                }}
              />,
            );
          },
        }}
        renderCount={(p) => advText(
          `orders.${orderIdx}.producedSheets.${p}.value`,
          countLabel,
          countDisabled,
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            disabled={countDisabled}
            placeholder={isPhone ? countLabel : undefined}
            data-name-hint={isPhone || undefined}
            title={countLabel}
            aria-label={countLabel}
            // Produced count blinks (empty field has no text → still).
            className={`${sizeBlockInputCls} num-blink ${countDisabled ? 'opacity-40 pointer-events-none' : ''}`}
            {...register(`orders.${orderIdx}.producedSheets.${p}.value`, {
              setValueAs: numericSetValueAs,
            })}
          />,
        )}
        renderTotal={(p) => advText(
          `orders.${orderIdx}.producedPallets.${p}.value`,
          totalLabel,
          totalDisabled,
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            disabled={totalDisabled}
            className={`${sizeBlockInputCls} ${totalDisabled ? 'opacity-40 pointer-events-none' : ''}`}
            {...register(`orders.${orderIdx}.producedPallets.${p}.value`, {
              setValueAs: numericSetValueAs,
            })}
          />,
        )}
        onRemove={removeAll}
        onAdd={appendAll}
        t={t}
      />
      {plan && (
        <button
          type="button"
          onClick={() => setPalletsOpen(true)}
          title={t('orders.advanced.palletsOpen')}
          className="mt-0.5 block max-w-full text-left text-[11px] text-ink-soft transition hover:text-brand-700 focus:outline-none focus-visible:text-brand-700"
        >
          {t('orders.advanced.pallets')}:{' '}
          <span className="text-ink">
            {evenPlan(plan) ? '' : `${plan.length} · `}
            {planLabel(plan)}
          </span>
          {perRow > 1 &&
            !size?.palletRows?.length &&
            ` · ${t('orders.advanced.sheetsPerRow')}: ${perRow}`}
        </button>
      )}
      <SizeEndNote orderIdx={orderIdx} sizeIdx={sizeIdx} mode="sheets" t={t} />
      {palletsOpen && (
        <PalletModal
          sizeNo={sizeIdx + 1}
          sheets={size?.sheets}
          value={{
            rate: rateOf(sizeIdx),
            sheetsPerRow: size?.sheetsPerRow,
            palletRows: size?.palletRows,
          }}
          inheritedRate={prevRate}
          inheritedPerRow={prevPerRow}
          onApply={applyPallets}
          onClose={() => setPalletsOpen(false)}
        />
      )}
    </div>
  );
}

function SizeAdvancedBlockProfili({
  orderIdx,
  sizeIdx,
  countDisabled,
  totalDisabled,
  showTotal,
  countLabel,
  totalLabel,
  t,
  actions,
}: {
  orderIdx: number;
  sizeIdx: number;
  countDisabled: boolean;
  totalDisabled: boolean;
  /** Pacchi prodotti only once a per-pacco is in force for this size — set
   *  in the size row (its 📦), not here. */
  showTotal: boolean;
  countLabel: string;
  totalLabel: string;
  t: TFunction;
  /** Per-size action buttons shown in the block header. */
  actions?: ReactNode;
}) {
  'use no memo';
  const { register, control } = useFormContext<FormValues>();
  const isPhone = useMediaQuery('(max-width: 639px)');
  const counts = useFieldArray({
    control,
    name: `orders.${orderIdx}.producedProfiles`,
  });
  const totals = useFieldArray({
    control,
    name: `orders.${orderIdx}.producedPackages`,
  });

  const watchedCounts = useWatch({
    control,
    name: `orders.${orderIdx}.producedProfiles`,
  });
  const positions = arrayPositionsForSize(watchedCounts, sizeIdx);
  const rows: (number | null)[] = positions.length > 0 ? positions : [null];

  // Seeding only — never steal the focus (RHF focuses an appended row).
  const appendAll = () => {
    const opts = { shouldFocus: false };
    counts.append({ value: undefined, sizeIndex: sizeIdx }, opts);
    totals.append({ value: undefined, sizeIndex: sizeIdx }, opts);
  };

  // Seed an empty entry for this size so its inputs are directly typeable —
  // every size behaves like the first, without needing a manual "+" first.
  const seededRef = useRef(false);
  useEffect(() => {
    if (!seededRef.current && positions.length === 0) {
      seededRef.current = true;
      appendAll();
    }
    // once, on mount of this size block
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const removeAll = (rowIdx: number) => {
    const arrayPos = rows[rowIdx];
    if (arrayPos === null || arrayPos === undefined) return;
    counts.remove(arrayPos);
    totals.remove(arrayPos);
  };

  return (
    <div>
      <AdvBlockLayout
        isPhone={isPhone}
        sizeIdx={sizeIdx}
        actions={actions}
        rows={rows}
        labels={{ count: countLabel, total: totalLabel }}
        disabled={{ count: countDisabled, total: totalDisabled }}
        showTotal={showTotal}
        renderCount={(p) => advText(
          `orders.${orderIdx}.producedProfiles.${p}.value`,
          countLabel,
          countDisabled,
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            disabled={countDisabled}
            placeholder={isPhone ? countLabel : undefined}
            data-name-hint={isPhone || undefined}
            title={countLabel}
            aria-label={countLabel}
            className={`${sizeBlockInputCls} num-blink ${countDisabled ? 'opacity-40 pointer-events-none' : ''}`}
            {...register(`orders.${orderIdx}.producedProfiles.${p}.value`, {
              setValueAs: numericSetValueAs,
            })}
          />,
        )}
        renderTotal={(p) => advText(
          `orders.${orderIdx}.producedPackages.${p}.value`,
          totalLabel,
          totalDisabled,
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            disabled={totalDisabled}
            className={`${sizeBlockInputCls} ${totalDisabled ? 'opacity-40 pointer-events-none' : ''}`}
            {...register(`orders.${orderIdx}.producedPackages.${p}.value`, {
              setValueAs: numericSetValueAs,
            })}
          />,
        )}
        onRemove={removeAll}
        onAdd={appendAll}
        t={t}
      />
      <SizeEndNote orderIdx={orderIdx} sizeIdx={sizeIdx} mode="profiles" t={t} />
    </div>
  );
}

type BatchFieldName =
  | 'producedSheets'
  | 'producedProfiles'
  | 'sheetsPerPallet'
  | 'profilesPerPackage'
  | 'producedPallets'
  | 'producedPackages'
  | 'producedItemLength';

function BatchField({
  label,
  disabled,
  children,
}: {
  /** None: the field is named by its hint. */
  label?: string;
  disabled: boolean;
  children: ReactNode;
}) {
  const textMode = useContext(TextModeContext);
  const name = textMode ? undefined : label;
  return (
    <div
      className={`min-w-0 ${disabled ? 'pointer-events-none opacity-40' : ''}`}
    >
      {name && <label className={advLabelCls}>{name}</label>}
      <div className={name ? 'mt-0.5' : ''}>{children}</div>
    </div>
  );
}

function BatchInput({
  orderIdx,
  fieldName,
  sIdx,
  disabled,
  min,
  autoFocus,
  onBlur,
  hint,
  label,
}: {
  orderIdx: number;
  fieldName: BatchFieldName;
  sIdx: number;
  disabled: boolean;
  min: '0' | '1';
  autoFocus?: boolean;
  /** The field's name as its grey hint (no label above it). */
  hint?: string;
  /** Its name in a tracked calc's text (before the value). */
  label?: string;
  /** After the form's own blur handling. */
  onBlur?: () => void;
}) {
  const { register } = useFormContext<FormValues>();
  const reg = register(`orders.${orderIdx}.${fieldName}.${sIdx}.value`, {
    setValueAs: numericSetValueAs,
  });
  return advText(
    `orders.${orderIdx}.${fieldName}.${sIdx}.value`,
    label ?? hint,
    disabled,
    <input
      type="number"
      min={min}
      step="1"
      inputMode="numeric"
      disabled={disabled}
      autoFocus={autoFocus}
      placeholder={hint}
      data-name-hint={hint ? true : undefined}
      title={hint}
      aria-label={hint}
      // The produced count (count field) blinks like everywhere else.
      className={`h-8 w-full min-w-0 rounded-md border border-neutral-300 bg-white px-2 text-xs text-ink shadow-sm transition max-sm:placeholder:text-[11px] focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:h-9 sm:px-2.5 sm:text-sm ${
        fieldName === 'producedSheets' || fieldName === 'producedProfiles'
          ? 'num-blink'
          : ''
      }`}
      {...reg}
      onBlur={(e) => {
        void reg.onBlur(e);
        onBlur?.();
      }}
    />,
  );
}

function BatchRowsArray({
  orderIdx,
  countFieldName,
  rateFieldName,
  totalFieldName,
  countLabel,
  lengthLabel,
  rateLabel,
  totalLabel,
  countDisabled,
  rateDisabled,
  totalDisabled,
  t,
}: {
  orderIdx: number;
  countFieldName: 'producedSheets' | 'producedProfiles';
  rateFieldName: 'sheetsPerPallet' | 'profilesPerPackage';
  totalFieldName: 'producedPallets' | 'producedPackages';
  countLabel: string;
  lengthLabel: string;
  rateLabel: string;
  totalLabel: string;
  countDisabled: boolean;
  rateDisabled: boolean;
  totalDisabled: boolean;
  t: TFunction;
}) {
  'use no memo';
  const { control, getValues } = useFormContext<FormValues>();
  const isPhone = useMediaQuery('(max-width: 639px)');
  const rateIcon =
    rateFieldName === 'sheetsPerPallet' ? (
      <PalletIcon className="h-4 w-4 sm:h-5 sm:w-5" />
    ) : (
      PACK_ICON
    );

  const counts = useFieldArray({
    control,
    name: `orders.${orderIdx}.${countFieldName}`,
  });
  const lengths = useFieldArray({
    control,
    name: `orders.${orderIdx}.producedItemLength`,
  });
  const rates = useFieldArray({
    control,
    name: `orders.${orderIdx}.${rateFieldName}`,
  });
  const totals = useFieldArray({
    control,
    name: `orders.${orderIdx}.${totalFieldName}`,
  });
  const watchedRates = useWatch({
    control,
    name: `orders.${orderIdx}.${rateFieldName}`,
  });

  const rows = Math.max(
    counts.fields.length,
    lengths.fields.length,
    rates.fields.length,
    totals.fields.length,
    1,
  );

  const appendAll = () => {
    counts.append({ value: undefined });
    lengths.append({ value: undefined });
    rates.append({ value: undefined });
    totals.append({ value: undefined });
  };
  const removeAll = (i: number) => {
    if (i < counts.fields.length) counts.remove(i);
    if (i < lengths.fields.length) lengths.remove(i);
    if (i < rates.fields.length) rates.remove(i);
    if (i < totals.fields.length) totals.remove(i);
  };

  // A row's rate folds to a 📦 button while it's empty; its total (bancali /
  // pacchi prodotti) only shows once the rate is there.
  const [openRates, setOpenRates] = useState<Set<number>>(() => new Set());
  const rateOf = (all: { value?: number }[] | undefined, i: number) =>
    (all?.[i]?.value ?? 0) > 0;
  const foldRate = (i: number) => {
    if (rateOf(getValues(`orders.${orderIdx}.${rateFieldName}`), i)) return;
    setOpenRates((s) => {
      const next = new Set(s);
      next.delete(i);
      return next;
    });
  };

  const btnBase =
    'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border bg-white text-sm font-medium shadow-sm transition disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:w-9 sm:text-base';
  // A tracked calc: − / + as bare icons.
  const textMode = useContext(TextModeContext);

  return (
    <div className={textMode ? 'space-y-1' : 'space-y-2'}>
      {Array.from({ length: rows }).map((_, sIdx) => {
        const hasRate = rateOf(watchedRates, sIdx);
        const rateOpen = hasRate || openRates.has(sIdx);
        return (
          <div key={`${counts.fields[sIdx]?.id ?? 'c'}-${sIdx}`}>
            <div
              className={`${textMode ? '' : 'mb-1'} flex items-center justify-between gap-1`}
            >
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-brand-100 px-1.5 text-[10px] font-bold text-brand-700 sm:text-xs">
                #{sIdx + 1}
              </span>
              <div className="flex items-center gap-1">
                {isPhone && !rateOpen && (
                  // Phone: the folded rate up here, with the row's − / +.
                  <RateButton
                    small
                    title={rateLabel}
                    icon={rateIcon}
                    onOpen={() => setOpenRates((s) => new Set(s).add(sIdx))}
                  />
                )}
                {textMode ? (
                  <BareRowButtons
                    onRemove={() => removeAll(sIdx)}
                    onAdd={appendAll}
                    removeDisabled={rows <= 1}
                    t={t}
                  />
                ) : (
                <>
                <button
                  type="button"
                  onClick={() => removeAll(sIdx)}
                  disabled={rows <= 1}
                  className={`${btnBase} border-neutral-300 text-ink-soft hover:border-danger hover:text-danger disabled:hover:border-neutral-300 disabled:hover:text-ink-soft`}
                  aria-label={t('orders.removeSize')}
                  title={t('orders.removeSize')}
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={appendAll}
                  className={`${btnBase} border-brand-300 font-bold text-brand-700 hover:border-brand-600 hover:bg-brand-50`}
                  aria-label={t('orders.addSize')}
                  title={t('orders.addSize')}
                >
                  +
                </button>
                </>
                )}
              </div>
            </div>
            <div
              className={`grid grid-cols-2 items-end gap-x-1.5 sm:grid-cols-4 sm:gap-x-2 ${
                textMode ? 'gap-y-0' : 'gap-y-1.5 sm:gap-y-2'
              }`}
            >
              <BatchField
                // Phone: named by its hint, as the product name.
                label={isPhone ? undefined : countLabel}
                disabled={countDisabled}
              >
                <BatchInput
                  orderIdx={orderIdx}
                  fieldName={countFieldName}
                  sIdx={sIdx}
                  disabled={countDisabled}
                  min="0"
                  hint={isPhone ? countLabel : undefined}
                  label={countLabel}
                />
              </BatchField>
              <BatchField label={lengthLabel} disabled={countDisabled}>
                <BatchInput
                  orderIdx={orderIdx}
                  fieldName={'producedItemLength' as BatchFieldName}
                  sIdx={sIdx}
                  disabled={countDisabled}
                  min="1"
                  label={lengthLabel}
                />
              </BatchField>
              {rateOpen ? (
                <BatchField label={rateLabel} disabled={rateDisabled}>
                  <BatchInput
                    orderIdx={orderIdx}
                    fieldName={rateFieldName}
                    sIdx={sIdx}
                    disabled={rateDisabled}
                    min="1"
                    autoFocus={!hasRate}
                    onBlur={() => foldRate(sIdx)}
                    label={rateLabel}
                  />
                </BatchField>
              ) : isPhone ? null : (
                <div>
                  <RateButton
                    title={rateLabel}
                    icon={rateIcon}
                    onOpen={() =>
                      setOpenRates((s) => new Set(s).add(sIdx))
                    }
                  />
                </div>
              )}
              {/* (not at all while it can't be entered) */}
              {hasRate && !totalDisabled && (
                <BatchField label={totalLabel} disabled={totalDisabled}>
                  <BatchInput
                    orderIdx={orderIdx}
                    fieldName={totalFieldName}
                    sIdx={sIdx}
                    disabled={totalDisabled}
                    min="0"
                    label={totalLabel}
                  />
                </BatchField>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Per-size actions in its Calcolo Avanzato block — square icon buttons of one
// size: ✓ completa misura, ▶ senza coda, ⏹ ferma produzione (active size).
function SizeActions({
  onComplete,
  onPrioritize,
  onStop,
  onHalt,
  t,
}: {
  onComplete?: () => void;
  onPrioritize?: () => void;
  onStop?: () => void;
  onHalt?: () => void;
  t: TFunction;
}) {
  const textMode = useContext(TextModeContext);
  if (!onComplete && !onPrioritize && !onStop && !onHalt) return null;
  // A tracked calc: just the icons, like the order's own buttons.
  if (textMode) {
    return (
      <div className="flex shrink-0 items-center">
        {onComplete && (
          <BareButton
            title={t('orders.completeSize')}
            onClick={onComplete}
            iconCls="text-success group-hover/ib:brightness-75 group-focus-visible/ib:brightness-75"
          >
            <CheckIcon className={bareIconSize} />
          </BareButton>
        )}
        {onPrioritize && (
          <BareButton
            title={t('orders.prioritize')}
            onClick={onPrioritize}
            iconCls="text-amber-600 group-hover/ib:text-amber-800 group-focus-visible/ib:text-amber-800"
          >
            <PlayIcon className={`${bareIconSize} fill-current`} />
          </BareButton>
        )}
        {onHalt && (
          <BareButton
            title={t('halt.title')}
            onClick={onHalt}
            iconCls="text-amber-600 group-hover/ib:text-amber-800 group-focus-visible/ib:text-amber-800"
          >
            <HaltIcon className={bareIconSize} />
          </BareButton>
        )}
        {onStop && (
          <BareButton
            title={t('orders.stopActive')}
            onClick={onStop}
            iconCls="text-danger group-hover/ib:brightness-75 group-focus-visible/ib:brightness-75"
          >
            <StopIcon className={bareIconSize} />
          </BareButton>
        )}
      </div>
    );
  }
  // Smaller on a phone (28px), as wide screens' fields (36px) on sm+.
  return (
    <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
      {onComplete && (
        <button
          type="button"
          onClick={onComplete}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-success/40 bg-success/10 text-sm font-bold text-success shadow-sm transition hover:bg-success/20 sm:h-9 sm:w-9 sm:text-base"
          aria-label={t('orders.completeSize')}
          title={t('orders.completeSize')}
        >
          ✓
        </button>
      )}
      {onPrioritize && (
        <PrioritizeButton onClick={onPrioritize} label={t('orders.prioritize')} />
      )}
      {onStop && (
        <button
          type="button"
          onClick={onStop}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-danger/40 bg-danger/10 text-danger shadow-sm transition hover:bg-danger/20 sm:h-9 sm:w-9"
          aria-label={t('orders.stopActive')}
          title={t('orders.stopActive')}
        >
          <StopIcon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        </button>
      )}
    </div>
  );
}

// ▶ "Senza coda" — produce this size next (custom production queue).
function PrioritizeButton({
  onClick,
  label,
}: {
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-amber-300 bg-amber-50 text-amber-700 shadow-sm transition hover:border-amber-500 hover:bg-amber-100 sm:h-9 sm:w-9"
    >
      <PlayIcon className="h-3.5 w-3.5 fill-current sm:h-4 sm:w-4" />
    </button>
  );
}

function SizesFieldArray({
  orderIdx,
  mode,
  t,
  sizeAdvanced,
  activeSizeIdx,
  editingId,
}: {
  orderIdx: number;
  mode: CalculatorMode;
  t: TFunction;
  /** A size's Calcolo Avanzato, under its row (an open one: a collapsed
   *  summary has none); `aside` goes on its toggle's line (split / merge). */
  sizeAdvanced?: (
    sizeIdx: number,
    totalSizes: number,
    aside?: ReactNode,
  ) => ReactNode;
  /** Active order (saved view): the size in production — other sizes collapse
   *  to a summary (click to expand). Null → all sizes shown. */
  activeSizeIdx?: number | null;
  /** Saved-calc id (for the Piramide round-trip back into this order). */
  editingId?: string;
}) {
  'use no memo';
  // Sizes the user manually expanded from their collapsed summary.
  const [expandedSizes, setExpandedSizes] = useState<Set<string>>(
    () => new Set(),
  );
  // The active size moved (a size was completed) → drop manual expansions so
  // the finished size folds and only the new active one stays open.
  const [prevActiveSizeIdx, setPrevActiveSizeIdx] = useState(activeSizeIdx);
  if (prevActiveSizeIdx !== activeSizeIdx) {
    setPrevActiveSizeIdx(activeSizeIdx);
    setExpandedSizes(new Set());
  }
  // Index of a size just inserted via "+", to auto-expand once it mounts.
  const pendingSizeExpand = useRef<number | null>(null);
  // A tracked calc: − / + as bare icons, a size's Calcolo Avanzato at the
  // left edge and in its frame.
  const textMode = useContext(TextModeContext);
  const {
    register,
    formState: { errors },
    control,
    getValues,
    setValue,
  } = useFormContext<FormValues>();

  const {
    fields: sizeFields,
    insert: insertSize,
    remove: removeSize,
    replace: replaceSize,
    move: moveSize,
  } = useFieldArray({
    control,
    name: `orders.${orderIdx}.sizes`,
  });

  // Calcolo Avanzato rows point at a size by its index (sizeIndex). Insert /
  // remove / reorder must carry them along — otherwise a size inserted in the
  // middle showed the next size's produced data (and that size lost it). Sizes
  // also get a stable uid, which keys their Calcolo Avanzato blocks.
  const remapSizeEntries = (map: (sizeIdx: number) => number | null) => {
    for (const group of SIZE_ENTRY_GROUPS) {
      const arrays = group.map((name) =>
        getValues(`orders.${orderIdx}.${name}` as `orders.${number}.${SizeEntryField}`),
      );
      if (arrays.every((a) => !a?.length)) continue;
      const next = remapSizeGroup(arrays, map);
      group.forEach((name, i) =>
        setValue(
          `orders.${orderIdx}.${name}` as `orders.${number}.${SizeEntryField}`,
          next[i],
          { shouldDirty: true },
        ),
      );
    }
  };
  const ensureSizeUids = () =>
    getValues(`orders.${orderIdx}.sizes`)?.forEach((s, i) => {
      if (!s?.uid) setValue(`orders.${orderIdx}.sizes.${i}.uid`, genId());
    });
  const groupsNow = () =>
    (getValues(`orders.${orderIdx}.sizes`) ?? []).map(groupOf);
  // New groups for the sizes (by position): only the changed ones are written.
  const writeGroups = (before: number[], after: number[]) =>
    after.forEach((g, i) => {
      if (g !== before[i]) {
        setValue(`orders.${orderIdx}.sizes.${i}.group`, g || undefined, {
          shouldDirty: true,
        });
      }
    });
  const insertSizeAt = (at: number) => {
    ensureSizeUids();
    remapSizeEntries(insertMap(at));
    // Render the just-inserted size expanded, not collapsed to a summary (the
    // default for non-active sizes in a saved calc).
    pendingSizeExpand.current = at;
    // In the group of the size it's put after.
    const g = groupsNow()[Math.max(0, at - 1)] ?? 0;
    insertSize(at, { ...makeEmptySize(), ...(g ? { group: g } : {}) });
  };
  const removeSizeAt = (at: number) => {
    ensureSizeUids();
    remapSizeEntries(removeMap(at));
    removeSize(at);
  };
  const moveSizeTo = (from: number, to: number) => {
    ensureSizeUids();
    remapSizeEntries(moveMap(from, to));
    const before = groupsNow();
    moveSize(from, to);
    // It joins the group it's put in.
    const moved = [...before];
    moved.splice(to, 0, ...moved.splice(from, 1));
    writeGroups(moved, afterMove(before, from, to));
  };
  // ✂ / ⊕ under a size: split its group below it, or merge the one below in.
  const splitSizesAfter = (at: number) => {
    const before = groupsNow();
    writeGroups(before, splitAfter(before, at));
  };
  const mergeSizesAfter = (at: number) => {
    const before = groupsNow();
    const path = `orders.${orderIdx}.sizeGroupTitles` as const;
    const titles = getValues(path) ?? {};
    const keep = `g${before[at]}`;
    const gone = `g${before[at + 1]}`;
    if (!titles[keep]?.trim() && titles[gone]?.trim()) {
      setValue(`${path}.${keep}`, titles[gone], { shouldDirty: true });
    }
    writeGroups(before, mergeAfter(before, at));
  };

  // Reorder the sizes within this order: drag (press-hold handle, mobile) or
  // ↑/↓ buttons (desktop), both via useFieldArray.move.
  const sizeSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const handleSizeDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = sizeFields.findIndex((f) => f.id === active.id);
    const to = sizeFields.findIndex((f) => f.id === over.id);
    if (from !== -1 && to !== -1) moveSizeTo(from, to);
  };

  const watchedSizes = useWatch({ control, name: `orders.${orderIdx}.sizes` });
  // Produced arrays — used to tell which sizes are done (to float them to top).
  const watchedProducedSheets = useWatch({
    control,
    name: `orders.${orderIdx}.producedSheets`,
  });
  const watchedProduced = useWatch({
    control,
    name: `orders.${orderIdx}.producedProfiles`,
  });

  // After a "+" insert, expand the new size (so it opens ready to edit).
  useEffect(() => {
    const idx = pendingSizeExpand.current;
    if (idx === null) return;
    pendingSizeExpand.current = null;
    const id = sizeFields[idx]?.id;
    if (id) setExpandedSizes((s) => new Set(s).add(id));
  }, [sizeFields.length]);

  // Photo scanner + "open in Piramide" collapse behind a toggle (like Calcolo
  // avanzato) so they don't take space until needed.
  const [scanOpen, setScanOpen] = useState(false);

  // Fill sizes from a scanned photo: keep any already-filled rows, then append
  // the scanned {length, qty} pairs as {length, sheets}.
  const onScanRows = (rows: OcrRow[]) => {
    const kept = (watchedSizes ?? []).filter(
      (s) => Number(s?.sheets) > 0 || Number(s?.length) > 0,
    );
    const scanned = rows.map((r) => ({
      sheets: r.qty,
      length: r.length,
      profilesPerPackage: undefined,
    }));
    replaceSize([...kept, ...scanned] as never);
  };

  // "Open in Piramide": hand this order's sizes to the /piramide page. Only for
  // sheets orders (Piramide packs lastre), when the company has Piramide
  // enabled and at least one size has both a length and a quantity.
  const navigate = useNavigate();
  const { company, settings } = useCatalog();
  const orderName = useWatch({
    control,
    name: `orders.${orderIdx}.productName`,
  }) as string | undefined;
  const piramideRows = (watchedSizes ?? [])
    .map((s) => ({ length: Number(s?.length), qty: Number(s?.sheets) }))
    .filter((r) => r.length > 0 && r.qty > 0);
  const canOpenPiramide =
    mode === 'sheets' && settings.showPiramide && piramideRows.length > 0;
  const openInPiramide = () => {
    // Carry the origin (saved calc + this order's id) so Piramide can send its
    // re-ordered result back into the same order. Only when editing a saved calc.
    const orderId = getValues(`orders.${orderIdx}.id`);
    stashPiramideImport({
      label: orderName?.trim() || undefined,
      rows: piramideRows,
      origin: editingId && orderId ? { calcId: editingId, orderId } : undefined,
    });
    navigate(
      company
        ? `/piramide?company=${encodeURIComponent(company.slug)}`
        : '/piramide',
    );
  };

  const orderErr = errors.orders?.[orderIdx];
  const sizesRootError =
    typeof orderErr?.sizes?.message === 'string'
      ? orderErr.sizes.message
      : null;

  const isProfiles = mode === 'profiles';
  // A phone names a field by its grey hint; wider, a label above it.
  const isPhone = useMediaQuery('(max-width: 639px)');
  // Phone: no labels above the size fields — the name is the grey hint (the
  // length just "Lunghezza (mm)"), the full one the tooltip. Wider: labels.
  const sheetsLabel = isProfiles ? t('orders.profiles') : t('orders.sheets');
  const lengthTitle = isProfiles
    ? t('orders.profileLength')
    : t('orders.sheetLength');

  // Profili per pacco per size: its own value, else the previous size's of this
  // order (never across orders) — what an empty size inherits; shown greyed in
  // its field so it can be seen and overridden.
  const effPerPacco: (number | undefined)[] = [];
  (watchedSizes ?? []).forEach((s, i) => {
    const own = Number(s?.profilesPerPackage);
    effPerPacco[i] = own > 0 ? own : effPerPacco[i - 1];
  });

  // A size is "done" once its produced total reaches its quantity. Marking a
  // size complete (✓) fills it, so it becomes done → we float done sizes to the
  // top of the list (display-only: the underlying array & sizeIndex-tagged
  // produced data stay put, so nothing misaligns).
  const isSizeDone = (i: number): boolean => {
    const total = Number(watchedSizes?.[i]?.sheets) || 0;
    if (total <= 0) return false;
    const arr = (isProfiles ? watchedProduced : watchedProducedSheets) ?? [];
    const produced = arr
      .filter((e) => (e?.sizeIndex ?? 0) === i)
      .reduce((s, e) => s + (e?.value ?? 0), 0);
    return produced >= total;
  };
  const idxs = sizeFields.map((_, i) => i);
  const displayOrder = [
    ...idxs.filter((i) => isSizeDone(i)),
    ...idxs.filter((i) => !isSizeDone(i)),
  ];
  // Groups of sizes (utils/sizeGroups): a frame each, when there are several,
  // with an optional title.
  const groups = sizeFields.map((_, i) => groupOf(watchedSizes?.[i]));
  const groupTitles = useWatch({
    control,
    name: `orders.${orderIdx}.sizeGroupTitles`,
  });
  // The frames' look, one for all the order's groups: a tap on a frame (its
  // own edge / gaps, not what's in it) steps its strength, a hold its fill —
  // round and round.
  const groupStyle = useWatch({
    control,
    name: `orders.${orderIdx}.sizeGroupStyle`,
  });
  const frameCls = `${GROUP_BORDERS[(groupStyle?.border ?? 0) % GROUP_BORDERS.length]} ${
    GROUP_FILLS[(groupStyle?.fill ?? 0) % GROUP_FILLS.length]
  }`;
  const stepGroupStyle = (key: 'border' | 'fill') => {
    const cur = getValues(`orders.${orderIdx}.sizeGroupStyle`) ?? {};
    const n = key === 'border' ? GROUP_BORDERS.length : GROUP_FILLS.length;
    setValue(
      `orders.${orderIdx}.sizeGroupStyle`,
      { ...cur, [key]: ((cur[key] ?? 0) + 1) % n },
      { shouldDirty: true },
    );
  };
  const holdRef = useRef<{ timer: number; held: boolean } | null>(null);
  const frameHandlers = {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      const hold = { timer: 0, held: false };
      hold.timer = window.setTimeout(() => {
        hold.held = true;
        stepGroupStyle('fill');
      }, 550);
      holdRef.current = hold;
    },
    onPointerUp: () => window.clearTimeout(holdRef.current?.timer),
    onPointerLeave: () => window.clearTimeout(holdRef.current?.timer),
    onPointerCancel: () => window.clearTimeout(holdRef.current?.timer),
    // (no menu / selection on a hold)
    onContextMenu: (e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) e.preventDefault();
    },
    onClick: (e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      // The frame's own tap: not the card's (which opens its result).
      e.stopPropagation();
      const hold = holdRef.current;
      holdRef.current = null;
      if (!hold?.held) stepGroupStyle('border');
    },
  };
  const sizeRuns = groupRuns(displayOrder, groups);
  // A tracked calc: each group's end and what's left of it, at its end —
  // from the sizes' last result (when they still match the form's).
  const tracked = useTrackedResult();
  const trackedOrderId = useWatch({ control, name: `orders.${orderIdx}.id` });
  const trackedSizes = rowForOrder(tracked, trackedOrderId)?.sizeDetails;
  const groupTotal = (run: number[]) =>
    trackedSizes && trackedSizes.length === sizeFields.length
      ? spanTotal(run.map((i) => trackedSizes[i]))
      : null;
  // Under a size (not the last): an icon (no words — the user's choice; its
  // name in the tooltip) that starts a new group below it, or — on a group's
  // last size — merges the next group into it.
  const groupIconCls =
    'h-3.5 w-3.5 rounded-sm transition group-hover/grp:text-brand-700 group-focus-visible/grp:text-brand-700 group-focus-visible/grp:ring-2 group-focus-visible/grp:ring-brand-300';
  const groupControl = (sIdx: number): ReactNode => {
    if (sIdx >= sizeFields.length - 1) return undefined;
    const split = groups[sIdx] === groups[sIdx + 1];
    return (
      <button
        type="button"
        onClick={() => (split ? splitSizesAfter(sIdx) : mergeSizesAfter(sIdx))}
        title={t(split ? 'orders.sizeSplitTitle' : 'orders.sizeMergeTitle')}
        aria-label={t(split ? 'orders.sizeSplitTitle' : 'orders.sizeMergeTitle')}
        // Hover and focus show on the icon itself, not on a box round it.
        className="group/grp -my-1 flex h-6 w-6 shrink-0 items-center justify-center text-ink-soft focus:outline-none"
      >
        {split ? (
          <SplitGroupIcon className={groupIconCls} />
        ) : (
          <MergeGroupIcon className={groupIconCls} />
        )}
      </button>
    );
  };
  // A stop after a size (not the last): on / off — its card under the size.
  const sizePaused = (sIdx: number) =>
    sIdx < sizeFields.length - 1 && !!watchedSizes?.[sIdx]?.gapEnabled;
  const setSizePause = (sIdx: number, on: boolean) =>
    setValue(`orders.${orderIdx}.sizes.${sIdx}.gapEnabled`, on || undefined, {
      shouldDirty: true,
      shouldValidate: true,
    });
  const sizeAside = (sIdx: number): ReactNode => {
    if (sIdx >= sizeFields.length - 1) return undefined;
    const on = sizePaused(sIdx);
    return (
      <span className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => setSizePause(sIdx, !on)}
          aria-pressed={on}
          title={t(on ? 'orders.sizePauseOff' : 'orders.sizePauseOn')}
          aria-label={t(on ? 'orders.sizePauseOff' : 'orders.sizePauseOn')}
          className={`group/grp -my-1 flex h-6 w-6 shrink-0 items-center justify-center focus:outline-none ${
            on ? 'text-brand-600' : 'text-ink-soft'
          }`}
        >
          <PauseIcon className={groupIconCls} />
        </button>
        {groupControl(sIdx)}
      </span>
    );
  };

  const renderSize = (sIdx: number) => {
              const sizeField = sizeFields[sIdx];
              const sizeErr = orderErr?.sizes?.[sIdx];
              const showPerPackage = isProfiles && sizeFields.length > 1;
              const canReorder = sizeFields.length > 1;
              // Per-size actions (✓ / ▶ / ⏹) live in the size's Calcolo
              // Avanzato block — the row keeps just − / +. Profiles: the
              // per-pacco field is a 📦 button in a fixed narrow column (rows
              // stay aligned); expanded, it drops to its own line below the row
              // (order-last), and − / + keep their columns (col-start-4).
              const gridCols = showPerPackage
                ? 'grid-cols-[1fr_1fr_2rem_auto_auto] sm:grid-cols-[1fr_1fr_2.25rem_auto_auto]'
                : 'grid-cols-[1fr_1fr_auto_auto]';
              // Collapse non-active sizes (saved view) to a summary line.
              const sizeCollapsed =
                activeSizeIdx != null &&
                sIdx !== activeSizeIdx &&
                !expandedSizes.has(sizeField.id);
              const zSheets = Number(watchedSizes?.[sIdx]?.sheets) || 0;
              const zLen = Number(watchedSizes?.[sIdx]?.length) || 0;
              return (
                <SortableItem key={sizeField.id} id={sizeField.id}>
                  {({ setNodeRef, style, handleProps }) =>
                    sizeCollapsed ? (
                      <div
                        ref={setNodeRef}
                        style={style}
                        id={`size-${orderIdx}-${sIdx}`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSizes((s) =>
                              new Set(s).add(sizeField.id),
                            )
                          }
                          data-view
                          title={t('orders.expandOrder')}
                          className="flex w-full items-center gap-2 rounded-md border border-neutral-200 bg-white px-3 py-2 text-left"
                        >
                          <span className="shrink-0 rounded bg-brand-100 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">
                            #{sIdx + 1}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm text-ink">
                            {zSheets} × {zLen} mm
                          </span>
                          <span aria-hidden className="shrink-0 text-ink-soft">
                            ▸
                          </span>
                        </button>
                      </div>
                    ) : (
                    <div
                      ref={setNodeRef}
                      style={style}
                      id={`size-${orderIdx}-${sIdx}`}
                    >
                    <div
                      // The size in production pulses (saved view), framed
                      // without shifting the inputs (-mx-2 + px-2) — its
                      // Calcolo Avanzato in the same frame, gently: its
                      // produced count is what should catch the eye.
                      className={
                        sIdx === activeSizeIdx
                          ? 'active-blink-soft -mx-2 rounded-md border p-2'
                          : undefined
                      }
                    >
                    <div className="flex items-end gap-2">
                      {canReorder && (
                        <div className="flex shrink-0 items-end">
                          <button
                            type="button"
                            {...handleProps}
                            aria-label={t('orders.reorder')}
                            title={t('orders.reorder')}
                            // (as high as the row's text / fields)
                            className={`flex w-5 cursor-grab touch-none items-center justify-center text-neutral-400 transition hover:text-ink-soft active:cursor-grabbing ${
                              textMode ? 'h-7 sm:h-8' : 'h-8 sm:h-9'
                            }`}
                          >
                            ⠿
                          </button>
                        </div>
                      )}
                      <div
                        className={`grid ${gridCols} min-w-0 flex-1 items-end gap-2 sm:gap-3`}
                      >
                        {/* A tracked calc: "170 × 6000 mm" over both columns,
                            each number opening its field. */}
                        <TapToEdit
                          names={[
                            `orders.${orderIdx}.sizes.${sIdx}.sheets`,
                            `orders.${orderIdx}.sizes.${sIdx}.length`,
                          ]}
                          title={`${sheetsLabel} × ${lengthTitle}`}
                          className="col-span-2"
                          render={([q, l], fmt) => (
                            <>
                              <EditNum name={`orders.${orderIdx}.sizes.${sIdx}.sheets`}>
                                {fmt(q)}
                              </EditNum>
                              <span className="text-ink-soft">×</span>
                              <EditNum name={`orders.${orderIdx}.sizes.${sIdx}.length`}>
                                {fmt(l)}
                              </EditNum>
                              <span className="text-ink-soft">mm</span>
                            </>
                          )}
                        >
                        <div className="min-w-0">
                {!isPhone && <label className={labelBase}>{sheetsLabel}</label>}
                <input
                  id={sIdx === 0 ? `qty-${orderIdx}` : undefined}
                  type="number"
                  min="1"
                  step="1"
                  inputMode="numeric"
                  placeholder={isPhone ? sheetsLabel : undefined}
                  data-name-hint={isPhone || undefined}
                  title={sheetsLabel}
                  aria-label={sheetsLabel}
                  className={isPhone ? sizeInputBase : `${sizeInputBase} mt-1`}
                  {...errorAttrs(
                    sizeErr?.sheets?.message
                      ? t(`validation.${sizeErr.sheets.message}`)
                      : undefined,
                  )}
                  {...register(`orders.${orderIdx}.sizes.${sIdx}.sheets`, {
                    setValueAs: numericSetValueAs,
                  })}
                />
              </div>

              <div className="min-w-0">
                {!isPhone && <label className={labelBase}>{lengthTitle}</label>}
                <input
                  type="number"
                  min="1"
                  step="1"
                  inputMode="numeric"
                  placeholder={isPhone ? t('orders.length') : undefined}
                  data-name-hint={isPhone || undefined}
                  title={lengthTitle}
                  aria-label={lengthTitle}
                  className={isPhone ? sizeInputBase : `${sizeInputBase} mt-1`}
                  {...errorAttrs(
                    sizeErr?.length?.message
                      ? t(`validation.${sizeErr.length.message}`)
                      : undefined,
                  )}
                  {...register(`orders.${orderIdx}.sizes.${sIdx}.length`, {
                    setValueAs: numericSetValueAs,
                  })}
                />
              </div>
                        </TapToEdit>

              {showPerPackage && (
                <CollapsibleInheritField
                  fieldPath={`orders.${orderIdx}.sizes.${sIdx}.profilesPerPackage`}
                  icon="📦"
                  label={t('orders.profilesPerPackage')}
                  inheritLabel={
                    sIdx > 0 ? t('orders.optionalInherit') : undefined
                  }
                  placeholder={
                    sIdx > 0 && effPerPacco[sIdx - 1]
                      ? String(effPerPacco[sIdx - 1])
                      : undefined
                  }
                  compact
                  expandedClassName="order-last col-span-5 min-w-0 sm:max-w-xs"
                  inputProps={{ min: '1', step: '1', inputMode: 'numeric' }}
                  errorMessage={
                    sizeErr?.profilesPerPackage?.message
                      ? t(`validation.${sizeErr.profilesPerPackage.message}`)
                      : undefined
                  }
                />
              )}

              {textMode ? (
                <BareRowButtons
                  onRemove={() => removeSizeAt(sIdx)}
                  onAdd={() => insertSizeAt(sIdx + 1)}
                  removeDisabled={sizeFields.length <= 1}
                  removeClassName={showPerPackage ? 'col-start-4' : undefined}
                  t={t}
                />
              ) : (
              <>
              <button
                type="button"
                onClick={() => removeSizeAt(sIdx)}
                disabled={sizeFields.length <= 1}
                className={`flex h-8 w-8 items-center justify-center rounded-md border border-neutral-300 bg-white text-base font-medium text-ink-soft shadow-sm transition hover:border-danger hover:text-danger disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-neutral-300 disabled:hover:text-ink-soft sm:h-9 sm:w-9 ${
                  showPerPackage ? 'col-start-4' : ''
                }`}
                aria-label={t('orders.removeSize')}
                title={t('orders.removeSize')}
              >
                −
              </button>

              <button
                type="button"
                onClick={() => insertSizeAt(sIdx + 1)}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-brand-300 bg-white text-base font-bold text-brand-700 shadow-sm transition hover:border-brand-600 hover:bg-brand-50 sm:h-9 sm:w-9"
                aria-label={t('orders.addSize')}
                title={t('orders.addSize')}
              >
                +
              </button>
              </>
              )}
                      </div>
                    </div>
                    <SizeSplitNote
                      orderIdx={orderIdx}
                      sizeIdx={sIdx}
                      mode={mode}
                      t={t}
                      className={canReorder && !textMode ? 'pl-7' : ''}
                    />
                    {sizeAdvanced && (
                      // In line with the fields (past the drag handle); a
                      // tracked calc: at the left edge.
                      <div className={canReorder && !textMode ? 'pl-7' : ''}>
                        {sizeAdvanced(sIdx, sizeFields.length, sizeAside(sIdx))}
                      </div>
                    )}
                    </div>
                    {sizePaused(sIdx) && (
                      // The stop after it, before the order's next size.
                      <div className="mt-2">
                        <PauseCard
                          idx={orderIdx}
                          sizeIdx={sIdx}
                          onRemove={() => setSizePause(sIdx, false)}
                        />
                      </div>
                    )}
                    </div>
                  )}
                </SortableItem>
              );
  };

  return (
    <div>
      {sizesRootError && (
        <p
          data-form-error
          className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-danger"
        >
          {t(`orders.${sizesRootError}`, { defaultValue: sizesRootError })}
        </p>
      )}

      <DndContext
        sensors={sizeSensors}
        collisionDetection={closestCenter}
        onDragEnd={handleSizeDragEnd}
      >
        <SortableContext
          items={displayOrder.map((i) => sizeFields[i].id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-2">
            {sizeRuns.length > 1
              ? sizeRuns.map((run) => (
                  // A group of sizes: a frame (for the eye only), its title on
                  // top — optional: an empty one is just its grey hint (and
                  // not there at all in the read-only view).
                  <div
                    key={`group-${sizeFields[run[0]].id}`}
                    title={t('orders.sizeGroupFrameHint')}
                    {...frameHandlers}
                    className={`-mx-2 space-y-2 rounded-lg border p-2 transition-colors select-none [-webkit-touch-callout:none] ${frameCls}`}
                  >
                    <input
                      type="text"
                      placeholder={t('orders.sizeGroupTitle')}
                      title={t('orders.sizeGroupTitle')}
                      aria-label={t('orders.sizeGroupTitle')}
                      className={`block w-full min-w-0 truncate rounded bg-transparent px-1 py-0.5 text-xs font-semibold tracking-wide text-ink-soft uppercase transition placeholder:font-normal placeholder:tracking-normal placeholder:text-neutral-400 placeholder:normal-case hover:bg-white/60 focus:bg-white focus:ring-1 focus:ring-brand-200 focus:outline-none ${
                        groupTitles?.[`g${groups[run[0]]}`]?.trim() ? '' : 'edit-only'
                      }`}
                      {...register(
                        `orders.${orderIdx}.sizeGroupTitles.g${groups[run[0]]}`,
                      )}
                    />
                    {run.map(renderSize)}
                    {(() => {
                      const total = groupTotal(run);
                      return total ? (
                        <SpanEndNote
                          label={t('orders.groupEnds')}
                          total={total}
                          t={t}
                        />
                      ) : null;
                    })()}
                  </div>
                ))
              : displayOrder.map(renderSize)}
          </div>
        </SortableContext>
      </DndContext>


      <div className="mt-3 border-t border-neutral-200 pt-3">
        <button
          type="button"
          onClick={() => setScanOpen((v) => !v)}
          aria-expanded={scanOpen}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 transition hover:text-brand-800 sm:text-sm"
        >
          {scanOpen ? '▾' : '▸'} {t('orders.scan.label')}
        </button>
        {scanOpen && (
          <div className="mt-2">
            <SheetScanner
              onRows={onScanRows}
              t={t}
              extraAction={
                canOpenPiramide ? (
                  <button
                    type="button"
                    onClick={openInPiramide}
                    className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-ink-soft shadow-sm transition hover:border-brand-500 hover:text-brand-600"
                  >
                    <span aria-hidden>📐</span>
                    <span>{t('orders.openInPiramide')}</span>
                  </button>
                ) : undefined
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default OrdersList;
