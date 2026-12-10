import type { useTranslation } from 'react-i18next';
import type { CalculatorMode } from '../types';
import { formatDuration } from '../utils/format';
import { evenPlan, planLabel } from '../utils/palletPlan';
import UnitsTimeline from './UnitsTimeline';

/** A slot's pallets / packages (the results, «Ordine in lavorazione»): how its
 *  pallets are made up, a time for each and when each will be ready. */
export default function PerUnitBlock({
  start,
  end,
  timePerUnitMin,
  totalUnits,
  unitSheets,
  producedMinutes,
  mode,
  windows,
  t,
}: {
  start: Date;
  end: Date;
  timePerUnitMin: number;
  totalUnits: number;
  /** Pallets: the sheets on each (see UnitsTimeline). */
  unitSheets?: number[];
  producedMinutes: number;
  mode: CalculatorMode;
  /** The order's productive windows (row.segments) — see UnitsTimeline. */
  windows?: ReadonlyArray<{ start: Date; end: Date }>;
  t: ReturnType<typeof useTranslation>['t'];
}) {
  const kind: 'pallet' | 'package' = mode === 'profiles' ? 'package' : 'pallet';
  const units = {
    day: t('units.day'),
    hour: t('units.hour'),
    minute: t('units.minute'),
  };
  return (
    // Neutral (not the brand-pink "in production" look of the produced block).
    <div className="mt-2 rounded-md border border-neutral-200 bg-neutral-50 p-2 text-xs">
      {unitSheets && (
        // How they're made up: «6 × 51», «3 × 52 + 3 × 50».
        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-soft">{t('orders.advanced.pallets')}</span>
          <span className="text-right font-semibold text-ink">
            {evenPlan(unitSheets) ? '' : `${unitSheets.length} · `}
            {planLabel(unitSheets)}
          </span>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink-soft">
          {t(`results.${kind}.timePerOne`)}
        </span>
        <span className="font-semibold text-ink">
          {perUnitTimes(timePerUnitMin, unitSheets)
            .map(([s, m]) =>
              s ? `${s}: ${formatDuration(m, units)}` : formatDuration(m, units),
            )
            .join(' · ')}
        </span>
      </div>
      <UnitsTimeline
        start={start}
        end={end}
        timePerUnitMin={timePerUnitMin}
        totalUnits={totalUnits}
        unitSheets={unitSheets}
        producedMinutes={producedMinutes}
        kind={kind}
        windows={windows}
      />
    </div>
  );
}

/** A pallet's time — pallets not all alike: for each size of them, the
 *  biggest first ([52, 65 min], [50, 62 min]; one size: [0, its time]). */
function perUnitTimes(first: number, unitSheets?: number[]): [number, number][] {
  if (!unitSheets || !(unitSheets[0] > 0) || evenPlan(unitSheets)) return [[0, first]];
  const sizes = [...new Set(unitSheets)].sort((a, b) => b - a);
  return sizes.map((s) => [s, (first * s) / unitSheets[0]]);
}

