import {useEffect, useRef, type ReactNode} from 'react';
import {useTranslation} from '@i18n';

/** A non-modal page column. Nested menus and dialogs retain Escape ownership. */
export default function CopilotDock({id, open, onClose, className = '', children}: {
  id: string; open: boolean; onClose: () => void; className?: string; children: ReactNode;
}) {
  const {t} = useTranslation();
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const measure = () => {
      const node = panel.current;
      if (!node) return;
      const height = `${Math.max(0, window.innerHeight - node.getBoundingClientRect().top)}px`;
      if (node.style.getPropertyValue('--ati-copilot-available-height') !== height) node.style.setProperty('--ati-copilot-available-height', height);
    };
    if (window.innerWidth <= 1000) panel.current?.scrollIntoView?.({block:'nearest'});
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (panel.current?.parentElement) observer?.observe(panel.current.parentElement);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"],dialog[open]')) {
        event.preventDefault(); close.current();
      }
    };
    window.addEventListener('keydown', escape);
    return () => {observer?.disconnect(); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); window.removeEventListener('keydown', escape); if (opener?.isConnected) opener.focus();};
  }, [open]);
  if (!open) return null;
  return <aside ref={panel} id={id} className={`ati-copilot-dock ${className}`} aria-label="Copilot">
    <header className="ati-copilot-dock-header"><strong>Copilot</strong>
      <button type="button" className="ati-copilot-dock-close" aria-label={t('copilot.close')} title={t('copilot.close')} onClick={onClose}>×</button>
    </header>
    {children}
  </aside>;
}
