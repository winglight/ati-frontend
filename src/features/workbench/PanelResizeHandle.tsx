import {useEffect, useRef, type PointerEvent} from 'react';

/** Layout-only separator. Pointer capture keeps resize independent of chart gestures. */
export default function PanelResizeHandle({axis, label, value, min, max, reverse=false, onChange}: {
  axis:'x'|'y'; label:string; value:number; min:number; max:number;
  reverse?:boolean; onChange:(value:number)=>void;
}) {
  const drag=useRef<{id:number;start:number;value:number}|null>(null);
  const target=useRef<HTMLDivElement>(null);
  const clamp=(n:number)=>Math.round(Math.max(min,Math.min(Math.max(min,max),n)));
  const finish=(event:PointerEvent<HTMLDivElement>, cancel=false)=>{
    const current=drag.current;if(!current||current.id!==event.pointerId)return;
    drag.current=null;if(cancel)onChange(current.value);
    if(event.currentTarget.hasPointerCapture?.(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  };
  useEffect(()=>()=>{const current=drag.current;drag.current=null;if(current&&target.current?.hasPointerCapture?.(current.id))target.current.releasePointerCapture(current.id);},[]);
  return <div ref={target} className={`ati-panel-resize ati-panel-resize-${axis}`} role="separator" tabIndex={0}
    aria-label={label} aria-orientation={axis==='x'?'vertical':'horizontal'} aria-valuemin={min} aria-valuemax={Math.max(min,max)} aria-valuenow={clamp(value)}
    onPointerDown={event=>{if(event.button!==0||drag.current)return;event.preventDefault();event.stopPropagation();event.currentTarget.focus();drag.current={id:event.pointerId,start:axis==='x'?event.clientX:event.clientY,value};event.currentTarget.setPointerCapture?.(event.pointerId);}}
    onPointerMove={event=>{const current=drag.current;if(!current||current.id!==event.pointerId)return;onChange(clamp(current.value+((axis==='x'?event.clientX:event.clientY)-current.start)*(reverse?-1:1)));}}
    onPointerUp={event=>finish(event)} onPointerCancel={event=>finish(event,true)} onLostPointerCapture={event=>{if(drag.current?.id===event.pointerId){onChange(drag.current.value);drag.current=null;}}}
    onKeyDown={event=>{const negative=axis==='x'?'ArrowLeft':'ArrowUp',positive=axis==='x'?'ArrowRight':'ArrowDown';if(event.key==='Escape'&&drag.current){const id=drag.current.id;onChange(drag.current.value);drag.current=null;if(event.currentTarget.hasPointerCapture?.(id))event.currentTarget.releasePointerCapture(id);event.preventDefault();event.stopPropagation();return;}if(![negative,positive,'Home','End'].includes(event.key))return;event.preventDefault();event.stopPropagation();onChange(event.key==='Home'?min:event.key==='End'?max:clamp(value+(event.key===positive?1:-1)*(reverse?-1:1)*(event.shiftKey?50:10)));}} />;
}
