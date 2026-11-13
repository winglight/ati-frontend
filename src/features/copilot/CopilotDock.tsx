import {useEffect, useRef, type ReactNode} from 'react';
import {useTranslation} from '@i18n';

/** A non-modal page column. Nested menus and dialogs retain Escape ownership. */
export default function CopilotDock({id, open, onClose, className = '', children}: {
  id: string; open: boolean; onClose: () => void; className?: string; children: ReactNode;
}) {
  const {t} = useTranslation();
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"],dialog[open]')) {
        event.preventDefault(); close.current();
      }
    };
    window.addEventListener('keydown', escape);
    return () => {window.removeEventListener('keydown', escape); if (opener?.isConnected) opener.focus();};
  }, [open]);
  if (!open) return null;
  return <aside id={id} className={`ati-copilot-dock ${className}`} aria-label="Copilot">
    <header className="ati-copilot-dock-header"><strong>Copilot</strong>
      <button type="button" className="ati-copilot-dock-close" aria-label={t('copilot.close')} title={t('copilot.close')} onClick={onClose}>×</button>
    </header>
    {children}
  </aside>;
}
