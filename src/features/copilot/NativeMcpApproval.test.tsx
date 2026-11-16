import assert from 'node:assert/strict';
import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import NativeAgentConversation from './NativeAgentConversation';
import {nativePending,nativeWriters} from './nativeAgent';
const original=globalThis.fetch;
const session={id:'b'.repeat(32),nativeSessionId:'declared-native-session',provider:'codex',deviceKey:'d'.repeat(64),writerEpoch:1,writerOwned:true};
let requests:unknown[]=[{id:0,atiRequestToken:'native-mcp-token',method:'mcpServer/elicitation/request',params:{threadId:session.nativeSessionId,mode:'form',message:'Allow fixture MCP?',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',persist:['session']}}}];
const writes:Array<Record<string,unknown>>=[];
const json=(value:unknown)=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
globalThis.fetch=async(input,init)=>{
 const url=String(input);
 if(url.endsWith('/capabilities'))return json({available:true,provider:'codex'});
 if(url.endsWith('/resolve'))return json(session);
 if(url.endsWith('/history'))return json({items:[],nextCursor:null});
 if(url.endsWith('/events'))return new Response(new ReadableStream({start(controller){init?.signal?.addEventListener('abort',()=>controller.close());}}));
 const body=JSON.parse(String(init?.body));
 if(body.method==='session.read')return json({state:'completed',session,result:{turns:[],pendingRequests:requests}});
 writes.push(body);requests=[];return json({state:'completed',session,result:{answered:true}});
};
try {
 setLanguage('en');const view=render(<NativeAgentConversation contextKey="fixture-mcp" ownerKey="fixture-owner" token="fixture" authorized/>);
 await waitFor(()=>assert(view.getByRole('button',{name:'Review and respond'})));
 assert.equal(writes.length,0);
 fireEvent.click(view.getByRole('button',{name:'Review and respond'}));
 assert(view.getByRole('option',{name:'This native session'}));
 assert.equal(view.queryByRole('option',{name:'Remember in Codex'}),null,'Only native-offered scopes appear');
 fireEvent.change(view.getByRole('combobox',{name:/^Approval scope/}),{target:{value:'session'}});
 fireEvent.click(view.getByRole('button',{name:'Approve'}));
 await waitFor(()=>assert.equal(writes.length,1));
 assert.deepEqual(writes[0].params,{requestToken:'native-mcp-token',result:{action:'accept',content:null,_meta:{persist:'session'}}});
} finally {cleanup();nativePending.clear();nativeWriters.clear();globalThis.fetch=original;setLanguage('en');}
