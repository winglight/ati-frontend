import {useRef,type KeyboardEvent} from 'react';

export function submitComposerShortcut(event:KeyboardEvent<HTMLTextAreaElement>,composing=false){
  if(event.key!=='Enter'||(!event.metaKey&&!event.ctrlKey)||event.altKey||composing||event.nativeEvent.isComposing||event.keyCode===229)return;
  event.preventDefault();
  if(event.repeat||event.currentTarget.disabled)return;
  event.currentTarget.form?.requestSubmit();
}

export function useComposerShortcut(){
  const composing=useRef(false);
  return {
    onCompositionStart:()=>{composing.current=true;},
    onCompositionEnd:()=>{composing.current=false;},
    onBlur:()=>{composing.current=false;},
    onKeyDown:(event:KeyboardEvent<HTMLTextAreaElement>)=>submitComposerShortcut(event,composing.current),
  };
}
