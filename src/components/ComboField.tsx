import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { placeMenu } from '../hooks/useMenuPlacement';
import { filterOptions, sameName } from '../utils/search';

/** The list's width at least (a half-width field is narrow for a name). */
const LIST_MIN_W = 240;

/**
 * A name typed by hand, or picked from the list («Cerca» with its products).
 * The list opens with the field (or ▼ alone: no keyboard on a phone) and
 * narrows to what's typed; no options: a plain field.
 */
export default function ComboField({
  label,
  placeholder,
  value,
  onChange,
  options,
  openAll = 0,
  inputRef,
  autoFocus,
  enterKeyHint,
}: {
  /** Above the field; none: the placeholder names it. */
  label?: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
  /** A new value: the whole list opens (asked from outside). */
  openAll?: number;
  inputRef?: RefObject<HTMLInputElement | null>;
  autoFocus?: boolean;
  enterKeyHint?: 'search';
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Opened by ▼: the whole list, whatever is typed.
  const [all, setAll] = useState(false);
  const [openAllSeen, setOpenAllSeen] = useState(openAll);
  if (openAll !== openAllSeen) {
    setOpenAllSeen(openAll);
    setOpen(true);
    setAll(true);
    setActive(-1);
  }
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const shown = useMemo(
    () => (all ? options : filterOptions(options, value)),
    [all, options, value]
  );
  const listOpen = open && shown.length > 0;
  const [place, setPlace] = useState<CSSProperties | null>(null);

  // Over the dialog (fixed: its scrolling can't cut it off), under the field
  // or above it when there's no room (the keyboard), as wide as a name needs.
  useLayoutEffect(() => {
    if (!listOpen) return;
    const put = () => {
      const el = boxRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const width = Math.min(Math.max(r.width, LIST_MIN_W), clientWidth - 16);
      const { up, maxHeight } = placeMenu(el, 288);
      setPlace({
        position: 'fixed',
        left: Math.max(8, Math.min(r.left, clientWidth - width - 8)),
        width,
        maxHeight,
        ...(up ? { bottom: clientHeight - r.top + 4 } : { top: r.bottom + 4 }),
      });
    };
    put();
    window.addEventListener('scroll', put, true);
    window.addEventListener('resize', put);
    window.visualViewport?.addEventListener('resize', put);
    // The dialog's card changing size (a note coming or going) moves the field.
    const dialog = boxRef.current?.closest('[role="dialog"]');
    const ro = new ResizeObserver(put);
    ro.observe(dialog?.firstElementChild ?? dialog ?? document.body);
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', put, true);
      window.removeEventListener('resize', put);
      window.visualViewport?.removeEventListener('resize', put);
    };
  }, [listOpen]);

  // A tap anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const n = e.target as Node;
      if (!boxRef.current?.contains(n) && !listRef.current?.contains(n)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // The one picked with the arrows stays in sight.
  useEffect(() => {
    if (listOpen && active >= 0) {
      listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
    }
  }, [listOpen, active]);

  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
    setAll(false);
    setActive(-1);
  };

  return (
    <div className="block min-w-0">
      {label && (
        <label
          htmlFor={`${listId}-in`}
          className="mb-0.5 block truncate text-[11px] font-medium text-ink-soft sm:text-xs"
        >
          {label}
        </label>
      )}
      <div ref={boxRef} className="relative">
        {/* 16px on a phone: an iPhone zooms the page on anything smaller. */}
        <input
          ref={inputRef}
          id={`${listId}-in`}
          type="search"
          autoFocus={autoFocus}
          enterKeyHint={enterKeyHint}
          aria-label={label ? undefined : placeholder}
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            listOpen && active >= 0 ? `${listId}-${active}` : undefined
          }
          value={value}
          onChange={e => {
            onChange(e.target.value);
            setOpen(true);
            setAll(false);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive(a => Math.min(a + 1, shown.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive(a => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && listOpen && active >= 0) {
              e.preventDefault();
              pick(shown[active]);
            } else if (e.key === 'Escape' && listOpen) {
              // the list closes, the search stays open — and what's typed
              // stays (a search field clears itself on Escape)
              e.preventDefault();
              e.nativeEvent.stopPropagation();
              setOpen(false);
            } else if (e.key === 'Tab') {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className={`h-9 w-full min-w-0 rounded-md border border-neutral-300 bg-white px-2 text-base text-ink shadow-sm focus:border-brand-600 focus:ring-2 focus:ring-brand-200 focus:outline-none sm:text-sm ${options.length > 0 ? 'pr-8' : ''}`}
        />
        {options.length > 0 && (
          <button
            type="button"
            tabIndex={-1}
            // (the field keeps its focus — or doesn't get it: no keyboard)
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              setOpen(!listOpen);
              setAll(!listOpen);
              setActive(-1);
            }}
            aria-label={t('search.productList')}
            title={t('search.productList')}
            className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-ink-soft transition hover:text-ink"
          >
            <span
              aria-hidden
              className={`text-xs transition ${listOpen ? 'rotate-180' : ''}`}
            >
              ▼
            </span>
          </button>
        )}
      </div>
      {listOpen &&
        place &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={label ?? placeholder}
            style={place}
            className="z-60 overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 shadow-lg"
          >
            {shown.map((name, i) => {
              const picked = sameName(name, value);
              return (
                <li
                  key={name}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={picked}
                  onMouseDown={e => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(name)}
                  className={`flex cursor-pointer items-start gap-2 px-3 py-2 text-sm break-words ${
                    i === active ? 'bg-brand-50' : ''
                  } ${picked ? 'font-semibold text-brand-700' : 'text-ink'}`}
                >
                  <span className="min-w-0 flex-1">{name}</span>
                  {picked && <span aria-hidden>✓</span>}
                </li>
              );
            })}
          </ul>,
          document.body
        )}
    </div>
  );
}
