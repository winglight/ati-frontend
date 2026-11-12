import {useLayoutEffect,useRef} from 'react';

/** Follow pushed replies while the reader remains at the end of the log. */
export function useChatScroll(version:unknown){
 const ref=useRef<HTMLDivElement>(null),following=useRef(true);
 useLayoutEffect(()=>{const node=ref.current;if(node&&following.current)node.scrollTop=node.scrollHeight;},[version]);
 const onScroll=()=>{const node=ref.current;if(node)following.current=node.scrollHeight-node.scrollTop-node.clientHeight<48;};
 return {ref,onScroll};
}
