import assert from 'node:assert/strict';
import {useState} from 'react';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import CopilotPanel from './CopilotPanel';
import {pendingRequests,composerDrafts} from './api';

const originalFetch=globalThis.fetch;
const reads:string[]=[],writes:Array<Record<string,unknown>>=[];
let complete:((response:Response)=>void)|undefined;
let turns:Array<Record<string,unknown>>=[];
let stream:ReadableStreamDefaultController<Uint8Array>|undefined;
const scopes:Array<Record<string,unknown>>=[];
const state={auth:{token:'fixture-token',user:{username:'local-user'}},license:{snapshot:{install_id:'fixture-install',environment_id:'fixture-environment',runtime_lease:{user_id:'cloud-user',tenant_id:'tenant'}}}};
const store=configureStore({reducer:()=>state});
globalThis.fetch=async(input,init)=>{
 const url=String(input);
 if(url.endsWith('/turns')){writes.push(JSON.parse(String(init?.body)));return new Promise(resolve=>{complete=resolve;});}
 reads.push(url);
 if(url.endsWith('/sessions/resolve')){const scope=JSON.parse(String(init?.body)).scope;scopes.push(scope);return new Response(JSON.stringify({id:scope.conversationId?'new-session':'synthetic-session',cursor:0}));}
 if(url.endsWith('/sessions'))return new Response(JSON.stringify({items:[{id:'synthetic-session',scope:{domain:'chart',instrument:'synthetic'},title:'Synthetic question',cursor:1,activeTurn:null,updatedAt:1700000000}]}));
 if(url.includes('/capabilities'))return new Response(JSON.stringify({authorized:true,modes:['inference'],features:[]}));
 if(url.includes('/messages'))return new Response(JSON.stringify({items:url.includes('/new-session/')?[]:turns,nextCursor:null}));
 if(url.endsWith('/events'))return new Response(new ReadableStream({start(controller){stream=controller;init?.signal?.addEventListener('abort',()=>{try{controller.close();}catch{/* Already closed. */}});}}));
 throw new Error('Unexpected URL '+url);
};
function Harness(){const [open,setOpen]=useState(false);return <Provider store={store}><button onClick={()=>setOpen(true)}>Open Copilot</button><CopilotPanel open={open} onClose={()=>setOpen(false)} scope={{domain:'chart',instrument:'synthetic'}}/></Provider>;}
try{
 setLanguage('en');const view=render(<Harness/>);const trigger=view.getByRole('button',{name:'Open Copilot'});trigger.focus();fireEvent.click(trigger);
 await waitFor(()=>assert(!(view.getByLabelText('Question') as HTMLTextAreaElement).disabled));
 assert.equal(view.getByRole('option',{name:'Q&A'}).textContent,'Q&A');
 assert(view.getByRole('option',{name:'Agent chat'}));
 assert.equal(view.queryByRole('button',{name:/More actions|Refresh status|Reconnect/}),null);
 const strategy=view.getByRole('button',{name:'Generate strategy'});
 fireEvent.click(strategy);assert(view.getByRole('dialog',{name:'Generate strategy candidate'}));
 assert.equal(writes.length,0,'Opening strategy requirements never starts generation');
 fireEvent.keyDown(document,{key:'Escape'});assert.equal(document.activeElement,strategy);
 const question=view.getByLabelText('Question');
 fireEvent.change(question,{target:{value:'Synthetic question'}});fireEvent.click(view.getByRole('button',{name:'Send'}));
 assert.equal(writes.length,1);const requestId=writes[0].requestId;assert.equal(typeof requestId,'string');
 fireEvent.keyDown(document,{key:'Escape'});assert.equal(view.queryByRole('dialog'),null);assert.equal(document.activeElement,trigger);
 fireEvent.click(trigger);await waitFor(()=>assert(view.getByText(/request receipt is unconfirmed/i)));
 assert.equal(writes.length,1,'Reopening does not replay a pending request');
 await act(async()=>{complete!(new Response(JSON.stringify({detail:{code:'COPILOT_UNAVAILABLE'}}),{status:503}));});
 await waitFor(()=>assert(!(view.getByRole('button',{name:'Retry the same request'}) as HTMLButtonElement).disabled));
 assert.equal(view.queryByRole('button',{name:'Reconnect'}),null,'An uncertain send is not a connection failure');
 fireEvent.click(view.getByRole('button',{name:'Retry the same request'}));
 assert.equal(writes.length,2);assert.deepEqual(writes[1],writes[0],'Uncertain write retries with identical payload and idempotency key');
 turns=[{id:'synthetic-turn',requestId,feature:'chat',state:'completed',createdAt:1700000000,input:{text:'Synthetic question'},result:{answer:'Synthetic answer',missingInputs:[]},errorCode:null}];
 await act(async()=>{complete!(new Response(JSON.stringify({id:'synthetic-turn'})));stream!.enqueue(new TextEncoder().encode('id: 1\nevent: copilot\ndata: {"sequence":1,"type":"turn.completed","payload":{}}\n\n'));});
 await waitFor(()=>assert(view.getByText('Synthetic answer')));assert.equal(pendingRequests.size,0);
 const readCount=reads.length;await act(async()=>{setLanguage('zh');setLanguage('en');});assert.equal(reads.length,readCount,'Language changes never reset or refetch conversation');
 assert.equal(view.queryByRole('button',{name:'Reconnect'}),null,'A live chat has no permanent reconnect button');
 const chatMenu=view.getByRole('button',{name:/Chats/});fireEvent.click(chatMenu);
 await waitFor(()=>assert(view.getByRole('menuitem',{name:'Synthetic question'})));
 fireEvent.keyDown(view.getByRole('menu'),{key:'Escape'});assert.equal(view.queryByRole('menu'),null);assert(view.getByRole('complementary'));assert.equal(document.activeElement,chatMenu);
 fireEvent.click(chatMenu);fireEvent.click(view.getByRole('menuitem',{name:'New chat'}));
 await waitFor(()=>assert(scopes[scopes.length-1]?.conversationId));
 await waitFor(()=>assert.equal(view.queryByText('Synthetic answer'),null));
 fireEvent.click(chatMenu);await waitFor(()=>assert(view.getByRole('menuitem',{name:'Synthetic question'})));fireEvent.click(view.getByRole('menuitem',{name:'Synthetic question'}));
 await waitFor(()=>assert(view.getByText('Synthetic answer')));
 await act(async()=>{stream!.error(new Error('Synthetic stream disconnect'));});
 await waitFor(()=>assert(view.getByRole('button',{name:'Reconnect'})));
 fireEvent.click(view.getByRole('button',{name:'Reconnect'}));
 await waitFor(()=>assert.equal(view.queryByRole('button',{name:'Reconnect'}),null));
 await waitFor(()=>assert(!(view.getByLabelText('Question') as HTMLTextAreaElement).disabled));
 await act(async()=>{setLanguage('zh');});
 assert(view.getByRole('option',{name:'普通问答'}));assert(view.getByRole('option',{name:'Agent 对话'}));
 await act(async()=>{setLanguage('en');});
 fireEvent.click(view.getByRole('button',{name:'Close Copilot'}));assert.equal(view.queryByRole('complementary'),null);assert.equal(document.activeElement,trigger);
}finally{cleanup();pendingRequests.clear();composerDrafts.clear();globalThis.fetch=originalFetch;}
