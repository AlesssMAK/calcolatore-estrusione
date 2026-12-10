import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

/** A ✕: hover and keyboard focus show on the icon itself — it grows and takes
 *  a colour (brand: it closes; red: it removes); a press shrinks it. */
const CROSS = {
  close:
    'text-ink-soft group-hover/ib:text-brand-600 group-focus-visible/ib:text-brand-600',
  remove:
    'text-ink-soft group-hover/ib:text-danger group-focus-visible/ib:text-danger',
};

/**
 * A button that's just its icon, no box round it — hover, focus and press
 * show on the icon itself (a tracked calc's form, the pop-up lists).
 * `iconCls`: its colours (hover too). `x`: a ✕ that closes / removes —
 * its own colours, and it grows on hover / focus.
 */
export default function BareButton({
  title,
  onClick,
  disabled,
  pressed,
  iconCls,
  x,
  className = '',
  children,
}: {
  title: string;
  onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  pressed?: boolean;
  iconCls?: string;
  x?: keyof typeof CROSS;
  className?: string;
  /** The icon: an SVG (sized by bareIconSize) or a glyph. */
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      title={title}
      aria-label={title}
      className={`group/ib flex h-7 w-6 shrink-0 items-center justify-center focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:w-7 ${className}`}
    >
      <span
        aria-hidden
        className={`flex items-center justify-center leading-none transition ${
          x
            ? `${CROSS[x]} group-hover/ib:scale-125 group-focus-visible/ib:scale-125 group-disabled/ib:text-ink-soft`
            : 'rounded-sm group-focus-visible/ib:ring-2 group-focus-visible/ib:ring-brand-300'
        } group-active/ib:scale-90 group-disabled/ib:scale-100 ${iconCls ?? ''}`}
      >
        {children}
      </span>
    </button>
  );
}
