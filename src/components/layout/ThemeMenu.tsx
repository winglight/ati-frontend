import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '@i18n';
import { wt } from '@i18n/workbench';
import NavigationHint from './NavigationHint';
import styles from './ThemeMenu.module.css';

export const themeColors = [
  { id: 'indigo', en: 'Indigo', zh: '靛蓝', primary: '#5268c4', dark: '#4356ad', soft: '#eef1fc' },
  { id: 'emerald', en: 'Emerald', zh: '翠绿', primary: '#227c64', dark: '#17634e', soft: '#e8f5ee' },
  { id: 'violet', en: 'Violet', zh: '紫罗兰', primary: '#8057b4', dark: '#694297', soft: '#f3edfb' },
  { id: 'amber', en: 'Amber', zh: '琥珀', primary: '#94631e', dark: '#774e15', soft: '#faf2e5' }
] as const;
const storageKey = 'ati.theme.color';
const readColor = () => {
  try { const value = localStorage.getItem(storageKey); return themeColors.find(theme => theme.id === value)?.id ?? 'indigo'; } catch { return 'indigo'; }
};
export default function ThemeMenu() {
  const { i18n } = useTranslation();
  const en = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
  const [color, setColor] = useState(readColor);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  useEffect(() => {
    const theme = themeColors.find(item => item.id === color) ?? themeColors[0];
    const style = document.documentElement.style;
    style.setProperty('--color-primary', theme.primary);
    style.setProperty('--color-primary-dark', theme.dark);
    style.setProperty('--color-primary-soft', theme.soft);
    style.setProperty('--color-accent', theme.primary);
    try { localStorage.setItem(storageKey, theme.id); } catch { /* Color still works without storage. */ }
  }, [color]);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);
  const closeAndFocus = () => { setOpen(false); trigger.current?.focus(); };
  const label = en ? 'Theme color' : '主题颜色';
  return <>
    <NavigationHint text={wt('更改界面的主题颜色。')} disabled={open}>
    <button ref={trigger} className={styles.trigger} type="button" aria-label={label}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? 'theme-color-menu' : undefined}
      onClick={() => {
        setTop(Math.max(8, Math.min(trigger.current?.getBoundingClientRect().top ?? 8, window.innerHeight - 205)));
        setOpen(value => !value);
      }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.6 1.6 0 0 1 .8-3H17a4 4 0 0 0 4-4C21 6.3 17 3 12 3Z"/><circle cx="8" cy="9" r="1"/><circle cx="12" cy="7" r="1"/><circle cx="16" cy="9" r="1"/></svg>
    </button>
    </NavigationHint>
    {open ? createPortal(<div ref={menu} id="theme-color-menu" role="menu" aria-label={label} className={styles.menu} style={{top}}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); closeAndFocus(); }
        if (event.key === 'Tab') { setOpen(false); trigger.current?.focus(); }
        const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'ArrowDown' ? (index + 1) % items.length : event.key === 'ArrowUp' ? (index - 1 + items.length) % items.length : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); items[next]?.focus(); }
      }}>
      <strong>{label}</strong>
      {themeColors.map(theme => <NavigationHint key={theme.id} text={wt('使用{{color}}作为界面的主题颜色。', {color: en ? theme.en : theme.zh})}>
      <button type="button" role="menuitemradio" aria-checked={color === theme.id} tabIndex={-1}
        onClick={() => { setColor(theme.id); closeAndFocus(); }}>
        <span className={styles.swatch} style={{background: theme.primary}}/>{en ? theme.en : theme.zh}<span aria-hidden="true">{color === theme.id ? '✓' : ''}</span>
      </button></NavigationHint>)}
    </div>, document.body) : null}
  </>;
}
