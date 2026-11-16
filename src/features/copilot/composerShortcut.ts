import type {KeyboardEvent} from 'react';

export function submitComposerShortcut(event:KeyboardEvent<HTMLTextAreaElement>){
  if(event.key!=='Enter'||(!event.metaKey&&!event.ctrlKey)||event.repeat||event.nativeEvent.isComposing||event.keyCode===229||event.currentTarget.disabled)return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}
