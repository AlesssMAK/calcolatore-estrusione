import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { CalculatorMode } from '../types';
import type { CalcModes } from '../lib/catalog';
import { QrIcon, SearchIcon } from './ActionIcons';

interface Props {
  value: CalculatorMode;
  onChange: (mode: CalculatorMode) => void;
  /** Which tabs the company shows (both / sheets-only / profiles-only). */
  modes: CalcModes;
  /** Whether to show the Piramide link. */
  showPiramide: boolean;
  /** Piramide link target (with the company's name, when one is connected). */
  piramideHref: string;
  /** Whether to show the Marcatura QR link, and its target. */
  showMarcatura: boolean;
  marcaturaHref: string;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  /** «Cerca»: opens the search (this calc, Salvati, Produzione). */
  onSearch: () => void;
}

const ALL_TABS: CalculatorMode[] = ['sheets', 'profiles'];

// The row is 38px tall; on a phone the tools are 38×38 squares (an icon), on
// wider screens their label follows the icon.
const toolCls =
  'inline-flex h-9.5 min-w-9.5 items-center justify-center gap-1.5 rounded-md border px-2 text-sm shadow-sm transition sm:px-3';
const toolIdle = `${toolCls} border-neutral-200 bg-white font-medium text-ink-soft hover:border-brand-400 hover:text-ink`;
const toolOn = `${toolCls} border-brand-600 bg-brand-600 font-semibold text-white`;
const iconBox = 'flex h-5 w-5 items-center justify-center leading-none';

function Tabs({
  value,
  onChange,
  modes,
  showPiramide,
  piramideHref,
  showMarcatura,
  marcaturaHref,
  settingsOpen,
  onToggleSettings,
  onSearch,
}: Props) {
  const { t } = useTranslation();
  const tabs = modes === 'both' ? ALL_TABS : [modes];

  return (
    // One line: the tabs left (their auto margin takes the room), the tools
    // right; too narrow, the tools take a line of their own, centred.
    <div className="no-print mb-4 flex flex-wrap items-center justify-center gap-2 sm:mb-5">
      {tabs.length > 1 ? (
        <div
          role="tablist"
          aria-label={t('tabs.label')}
          className="mr-auto inline-flex h-9.5 rounded-lg border border-neutral-200 bg-white p-0.5 shadow-sm"
        >
          {tabs.map((m) => {
            const active = m === value;
            return (
              <button
                key={m}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => onChange(m)}
                className={
                  active
                    ? 'flex items-center rounded-md bg-brand-600 px-3 text-sm font-semibold text-white transition sm:px-4'
                    : 'flex items-center rounded-md px-3 text-sm font-medium text-ink-soft transition hover:bg-neutral-100 sm:px-4'
                }
              >
                {t(`tabs.${m}`)}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mr-auto" />
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onSearch}
          aria-label={t('search.open')}
          title={t('search.open')}
          className={toolIdle}
        >
          <SearchIcon className="h-5 w-5" />
          <span className="hidden whitespace-nowrap sm:inline">{t('search.open')}</span>
        </button>

        {showPiramide && (
          <Link
            to={piramideHref}
            aria-label={t('piramide.title')}
            title={t('piramide.title')}
            className={toolIdle}
          >
            <span aria-hidden className={iconBox}>
              📐
            </span>
            <span className="hidden whitespace-nowrap sm:inline">{t('piramide.title')}</span>
          </Link>
        )}

        {showMarcatura && (
          <Link
            to={marcaturaHref}
            aria-label={t('marking.title')}
            title={t('marking.title')}
            className={toolIdle}
          >
            <QrIcon className="h-5 w-5" />
            <span className="hidden whitespace-nowrap sm:inline">{t('marking.title')}</span>
          </Link>
        )}

        <button
          type="button"
          onClick={onToggleSettings}
          aria-pressed={settingsOpen}
          aria-label={t('settings.title')}
          title={t('settings.title')}
          className={settingsOpen ? toolOn : toolIdle}
        >
          <span aria-hidden className={iconBox}>
            ⚙
          </span>
          <span className="hidden whitespace-nowrap sm:inline">{t('settings.title')}</span>
        </button>
      </div>
    </div>
  );
}

export default Tabs;
