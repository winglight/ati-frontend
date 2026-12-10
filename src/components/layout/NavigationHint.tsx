import { cloneElement, useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import styles from './NavigationHint.module.css';

export default function NavigationHint({ text, children, disabled = false }: {
  text: string;
  children: ReactElement<{ 'aria-describedby'?: string }>;
  disabled?: boolean;
}) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const focused = useRef(false);
  const hovered = useRef(false);
  const hideTimer = useRef<number>();
  const [position, setPosition] = useState<{ left: number; top: number; maxWidth: number } | null>(null);

  const show = () => {
    window.clearTimeout(hideTimer.current);
    const rect = anchor.current?.firstElementChild?.getBoundingClientRect();
    if (disabled || !rect) return;
    setPosition({
      left: rect.right,
      top: Math.max(36, Math.min(rect.top + rect.height / 2, window.innerHeight - 36)),
      maxWidth: Math.max(0, Math.min(264, window.innerWidth - rect.right - 12))
    });
  };

  const hideWhenInactive = () => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!hovered.current && !focused.current) setPosition(null);
    }, 100);
  };

  useEffect(() => {
    if (disabled) setPosition(null);
  }, [disabled]);

  useEffect(() => {
    if (!position) return;
    const hide = () => setPosition(null);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', hide, true);
    };
  }, [position]);

  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  return (
    <span ref={anchor} className={styles.anchor}
      onMouseEnter={() => { hovered.current = true; show(); }}
      onMouseLeave={() => { hovered.current = false; hideWhenInactive(); }}
      onFocus={() => { focused.current = true; show(); }}
      onBlur={() => { focused.current = false; hideWhenInactive(); }}>
      {cloneElement(children, {
        'aria-describedby': [children.props['aria-describedby'], id].filter(Boolean).join(' ')
      })}
      <span hidden id={id}>{text}</span>
      {!disabled && position && position.maxWidth >= 80 && createPortal(
        <span className={styles.overlay} aria-hidden="true" style={position}>
          <span className={styles.bubble}>{text}</span>
        </span>,
        document.body
      )}
    </span>
  );
}
