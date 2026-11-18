import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import styles from './CopilotPanel.module.css';

export default function CopilotMenu({label,children,above=false,onOpen}:{label:ReactNode;children:(close:()=>void)=>ReactNode;above?:boolean;onOpen?:()=>void}){
 const [open,setOpen]=useState(false),id=useId();
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
 const close=()=>{setOpen(false);trigger.current?.focus();};
 useEffect(()=>{
  if(!open)return;
  menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node)){setOpen(false);trigger.current?.focus();}};
  document.addEventListener('pointerdown',outside);
  return()=>document.removeEventListener('pointerdown',outside);
 },[open]);
 useEffect(()=>{
  if(open&&document.activeElement===trigger.current)menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
 },[open,children]);
 return <div ref={root} className={styles.menuRoot}>
  <button ref={trigger} type="button" className={styles.menuTrigger} aria-haspopup="menu" aria-expanded={open} aria-controls={open?id:undefined}
   onClick={()=>{if(!open)onOpen?.();setOpen(value=>!value);}}>{label}<span aria-hidden="true">⌄</span></button>
  {open&&<div ref={menu} id={id} role="menu" className={`${styles.menu} ${above?styles.menuAbove:''}`} onKeyDown={event=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
   if(event.key==='Tab'){setOpen(false);return;}
   const items=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')||[]),index=items.indexOf(document.activeElement as HTMLButtonElement);
   const next=event.key==='ArrowDown'?(index+1)%items.length:event.key==='ArrowUp'?(index-1+items.length)%items.length:event.key==='Home'?0:event.key==='End'?items.length-1:-1;
   if(next>=0){event.preventDefault();items[next]?.focus();}
  }}>{children(close)}</div>}
 </div>;
}
