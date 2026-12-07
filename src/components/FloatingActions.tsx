import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import SavedCalculationsButton from './SavedCalculationsButton';
import CompanyResultsButton from './CompanyResultsButton';
import type { SavedCalculation } from '../lib/calcHistory';
import type { CompanyCalc } from '../lib/sharedCalc';
import {
  CalcIcon,
  ResetIcon,
  ResultsIcon,
  SaveIcon,
  SearchIcon,
} from './ActionIcons';
import { floatBtnCls, type FloatPlacement } from './floatStyles';
import { ScrollTopButton } from './ScrollTopButton';
import { useMediaQuery } from '../hooks/useMediaQuery';

interface Props {
  /** Shown while the form's own action buttons are out of view. Kept mounted
   *  (just hidden) so the Saved / Azienda counts don't refetch on every show. */
  visible: boolean;
  /** id of the <form> the pinned "Calcola" submits (it's portalled out of it). */
  formId: string;
  onCalculate: () => void;
  /** Mirrors the form's "Calcola": inactive when there's nothing to compute. */
  calcDisabled?: boolean;
  /** Read-only company calc: the primary button copies it into Salvati
   *  ("Aggiungi ai Salvati") instead of calculating. */
  onAddToSaved?: () => void;
  onReset: () => void;
  /** Down to the results under the form (none: they're already on screen). */
  onOpenResults?: () => void;
  /** "Risultati" is inactive until there's a result. */
  resultsDisabled: boolean;
  onRestore?: (entry: SavedCalculation) => void;
  onToggleTracking?: (entry: SavedCalculation) => void;
  savedRefreshKey?: number;
  onPublish?: (
    entry: SavedCalculation,
    mode: 'view' | 'edit' | 'off',
  ) => void | Promise<void>;
  onOpenCompany?: (calc: CompanyCalc) => void;
  onDeleteCompany?: (calc: CompanyCalc) => void | Promise<void>;
  onOpenReport?: () => void;
  onToggleCompanyRunning?: (calc: CompanyCalc) => Promise<CompanyCalc | null>;
  onProductionChecked?: () => void;
  onSearch?: () => void;
}

/** Pinned, icon-only copy of the form actions (Calcola / Nuovo / Salvati /
 *  Azienda / Cerca / Risultati — down to the results under the form) +
 *  scroll-to-top:
 *  a bottom bar on phones, a vertical rail on the right on wider screens. */
function FloatingActions({
  visible,
  formId,
  onCalculate,
  calcDisabled,
  onAddToSaved,
  onReset,
  onOpenResults,
  resultsDisabled,
  onRestore,
  onToggleTracking,
  savedRefreshKey,
  onPublish,
  onOpenCompany,
  onDeleteCompany,
  onOpenReport,
  onToggleCompanyRunning,
  onProductionChecked,
  onSearch,
}: Props) {
  const { t } = useTranslation();
  const isPhone = useMediaQuery('(max-width: 639px)');
  const p: FloatPlacement = isPhone ? 'bar' : 'rail';

  return createPortal(
    // The container itself never blocks clicks; the action group shows only
    // while the form's own buttons are off-screen, while scroll-to-top shows
    // whenever the page is scrolled (even with the form buttons in view).
    <div
      className={`no-print pointer-events-none fixed z-40 flex gap-2 transition duration-200 ${
        p === 'bar'
          ? // Transparent row — just the buttons, centered; no backing strip.
            // Centred left of the scroll-to-top (pinned at the right): up to
            // 6 of them beside it, down to a 320px phone.
            'inset-x-0 bottom-0 justify-center pt-2 pr-[3.75rem] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-3'
          : 'right-3 bottom-4 flex-col justify-end'
      }`}
    >
      <div
        aria-hidden={!visible}
        inert={!visible}
        // Menus elsewhere keep clear of the pinned phone bar (useMenuPlacement).
        data-float-bar={p === 'bar' ? '' : undefined}
        className={`flex transition-opacity duration-200 ${
          p === 'bar' ? 'gap-1.5 min-[360px]:gap-2' : 'flex-col gap-2'
        } ${
          visible
            ? 'pointer-events-auto opacity-100'
            : p === 'bar'
              ? 'hidden'
              : 'opacity-0'
        }`}
      >
        {onAddToSaved ? (
          <button
            type="button"
            onClick={onAddToSaved}
            title={t('company.addToSaved')}
            aria-label={t('company.addToSaved')}
            className={floatBtnCls(true)}
          >
            <SaveIcon />
          </button>
        ) : (
          <button
            type="submit"
            form={formId}
            onClick={onCalculate}
            disabled={calcDisabled}
            title={t('actions.calculate')}
            aria-label={t('actions.calculate')}
            className={`${floatBtnCls(true)} disabled:cursor-not-allowed disabled:border-neutral-300 disabled:bg-neutral-300`}
          >
            <CalcIcon />
          </button>
        )}
        <button
          type="button"
          onClick={onReset}
          title={t('actions.reset')}
          aria-label={t('actions.reset')}
          className={floatBtnCls()}
        >
          <ResetIcon />
        </button>
        {onRestore && (
          <SavedCalculationsButton
            placement={p}
            onRestore={onRestore}
            onToggleTracking={onToggleTracking}
            refreshKey={savedRefreshKey}
            onPublish={onPublish}
            onProductionChecked={onProductionChecked}
          />
        )}
        {onOpenCompany && (
          <CompanyResultsButton
            placement={p}
            onOpen={onOpenCompany}
            onDelete={onDeleteCompany}
            refreshKey={savedRefreshKey}
            onOpenReport={onOpenReport}
            onToggleRunning={onToggleCompanyRunning}
          />
        )}
        {onSearch && (
          <button
            type="button"
            onClick={onSearch}
            title={t('search.open')}
            aria-label={t('search.open')}
            className={floatBtnCls()}
          >
            <SearchIcon />
          </button>
        )}
        {onOpenResults && (
          <button
            type="button"
            onClick={onOpenResults}
            disabled={resultsDisabled}
            title={t('actions.results')}
            aria-label={t('actions.results')}
            className={`${floatBtnCls()} disabled:pointer-events-none disabled:opacity-50`}
          >
            <ResultsIcon />
          </button>
        )}
      </div>
      <ScrollTopButton placement={p} />
    </div>,
    document.body,
  );
}

export default FloatingActions;
