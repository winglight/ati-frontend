import {useEffect, useRef, useState, type ReactNode} from 'react';
import PanelResizeHandle from '@features/workbench/PanelResizeHandle';

/** A non-modal page column. Nested menus and dialogs retain Escape ownership. */
export default function CopilotDock({id, open, onClose, className = '', children}: {
  id: string; open: boolean; onClose: () => void; className?: string; children: ReactNode;
}) {
  const [width,setWidth]=useState(420);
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
  useEffect(()=>{
    if(!open)return;
    const parent=panel.current?.parentElement;if(!parent)return;
    const previous=parent.style.getPropertyValue('--ati-copilot-width');
    parent.style.setProperty('--ati-copilot-width',`${width}px`);
    return()=>{if(previous)parent.style.setProperty('--ati-copilot-width',previous);else parent.style.removeProperty('--ati-copilot-width');};
  },[open,width]);
  if (!open) return null;
  return <aside ref={panel} id={id} className={`ati-copilot-dock ${className}`} aria-label="Copilot">
    <PanelResizeHandle axis="x" reverse label="Copilot width / 调整 Copilot 宽度" value={width} min={280} max={Math.max(280,window.innerWidth*.4)} onChange={setWidth}/>
    <div className="ati-copilot-content">{children}</div>
  </aside>;
}

