import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * Text that horizontally scrolls (marquee) when it overflows its container, so
 * long strings — product names in the picker and in the results breakdown —
 * stay fully readable on narrow screens. Static when it fits, or when the user
 * prefers reduced motion (CSS-gated via `.marquee-anim`).
 *
 * `className` styles the (inner) text — font size / weight / colour; the outer
 * wrapper is a `flex-1 min-w-0` block so it clips and scrolls inside a flex row.
 */
function MarqueeText({
  text,
  className,
  center,
  vertical,
  children,
}: {
  text: string;
  className?: string;
  /** In the middle of its room while it fits (running: from its start). */
  center?: boolean;
  /** Written down (in a `writing-mode: vertical-*` box): it runs down. */
  vertical?: boolean;
  /** Shown instead of the bare `text` (the same text, parts of it marked). */
  children?: ReactNode;
}) {
  'use no memo';
  const outerRef = useRef<HTMLSpanElement>(null);
  const innerRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      // (the layout's sizes: a turned box's too)
      const over = vertical
        ? inner.offsetHeight - outer.clientHeight
        : inner.scrollWidth - outer.clientWidth;
      setShift(over > 4 ? over : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    return () => ro.disconnect();
  }, [text, vertical]);
  const dur = Math.max(3, Math.round(shift / 25)); // slow: ~25px/s
  return (
    <span
      ref={outerRef}
      className={`block min-w-0 flex-1 overflow-hidden${
        center ? (shift > 0 ? ' text-left' : ' text-center') : ''
      }`}
    >
      <span
        ref={innerRef}
        className={`inline-block whitespace-nowrap${
          className ? ` ${className}` : ''
        }${shift > 0 ? (vertical ? ' marquee-anim-y' : ' marquee-anim') : ''}`}
        style={
          shift > 0
            ? ({
                '--marquee-shift': `-${shift}px`,
                '--marquee-dur': `${dur}s`,
              } as CSSProperties)
            : undefined
        }
      >
        {children ?? text}
      </span>
    </span>
  );
}

export default MarqueeText;
