import assert from 'node:assert/strict';
import {useState} from 'react';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {within} from '@testing-library/dom';
import {setLanguage} from '@i18n';
import CopilotPanel from './CopilotPanel';
import {chatSelections,pendingRequests,composerDrafts,type CopilotChat,type CopilotScope} from './api';
import {clearSessionCaches} from '@services/sessionCache';

const originalFetch=globalThis.fetch;
const interruptions:string[]=[];
const reads:string[]=[],writes:Array<Record<string,unknown>>=[];
const turnTargets:string[]=[];
let complete:((response:Response)=>void)|undefined;
let turns:Array<Record<string,unknown>>=[];
let newTurns:Array<Record<string,unknown>>=[];
let latest:CopilotChat|undefined;
let stream:ReadableStreamDefaultController<Uint8Array>|undefined;
const scopes:Array<Record<string,unknown>>=[];
const state={auth:{token:'fixture-token',user:{username:'local-user'}},license:{snapshot:{install_id:'fixture-install',environment_id:'fixture-environment',runtime_lease:{user_id:'cloud-user',tenant_id:'tenant'}}}};
const store=configureStore({reducer:()=>state});
globalThis.fetch=async(input,init)=>{
 const url=String(input);
 if(url.endsWith('/interrupt')){interruptions.push(url);turns=turns.map(row=>({...row,state:'cancelled'}));return new Response('{}');}
 if(url.endsWith('/turns')){turnTargets.push(url);writes.push(JSON.parse(String(init?.body)));return new Promise(resolve=>{complete=resolve;});}
 reads.push(url);
 if(url.endsWith('/sessions/resolve')){const scope=JSON.parse(String(init?.body)).scope;scopes.push(scope);return new Response(JSON.stringify({id:scope.conversationId?'new-session':'synthetic-session',cursor:0,authorized:true,canAdopt:false}));}
 if(url.includes('/sessions?limit=1&has_activity=true'))return new Response(JSON.stringify({items:latest?[latest]:[]}));
 if(url.endsWith('/sessions'))return new Response(JSON.stringify({items:[...(latest?[latest]:[]),
   {id:'synthetic-session',scope:{domain:'chart',instrument:'synthetic'},title:'Synthetic question',cursor:1,activeTurn:null,updatedAt:new Date(2025,2,8,10,20).getTime()/1000}]}));
 if(url.includes('/messages'))return new Response(JSON.stringify({items:url.includes('/new-session/')?newTurns:turns,nextCursor:null}));
 if(url.includes('/contexts/'))return new Response(JSON.stringify({contextHash:'fixture-hash',capturedAt:'2026-11-16T15:00:00Z',atomicSnapshot:false,missingInputs:[],parts:[]}));
 if(url.endsWith('/events'))return new Response(new ReadableStream({start(controller){stream=controller;init?.signal?.addEventListener('abort',()=>{try{controller.close();}catch{/* Already closed. */}});}}));
 throw new Error('Unexpected URL '+url);
};
function Harness({switched=false}:{switched?:boolean}){
 const [open,setOpen]=useState(false),[changed,setChanged]=useState(switched);
 const scope:CopilotScope=changed?{domain:'chart',instrument:'SPY',timeframe:'1h',deploymentId:12}
   :{domain:'chart',instrument:'synthetic',referenceId:'123.456789',scale:43.387031790806745};
 return <Provider store={store}><button onClick={()=>setOpen(true)}>Open Copilot</button>
   <button onClick={()=>setChanged(value=>!value)}>Switch chart</button>
   <CopilotPanel open={open} onClose={()=>setOpen(false)} scope={scope}/></Provider>;
}
try{
 setLanguage('en');const view=render(<Harness/>);const trigger=view.getByRole('button',{name:'Open Copilot'});trigger.focus();fireEvent.click(trigger);
 await waitFor(()=>assert(!(view.getByLabelText('Question') as HTMLTextAreaElement).disabled));
 assert.equal(view.getByRole('option',{name:'Q&A'}).textContent,'Q&A');
 assert(view.getByRole('option',{name:'Agent chat'}));
 assert.equal(view.queryByRole('button',{name:/More actions|Refresh status|Reconnect/}),null);
 const strategy=view.getByRole('button',{name:'Generate strategy'});
 const header=strategy.closest('header');
 assert(header?.contains(view.getByRole('button',{name:'Chats'})));
 assert.equal(view.getByRole('complementary').querySelectorAll('header').length,1);
 fireEvent.click(strategy);assert(view.getByRole('dialog',{name:'Generate strategy candidate'}));
 assert.equal(writes.length,0,'Opening strategy requirements never starts generation');
 fireEvent.keyDown(document,{key:'Escape'});assert.equal(document.activeElement,strategy);
 const question=view.getByLabelText('Question');
 fireEvent.click(view.getByRole('button',{name:'Analyze this chart'}));
 assert.match((question as HTMLTextAreaElement).value,/structured long and short trade plans/);
 assert.equal(writes.length,0,'The suggestion fills the composer without sending');
 assert.equal(document.activeElement,question,'Analyze this chart focuses the composer');
 fireEvent.change(question,{target:{value:'  \n  '}});
 fireEvent.keyDown(question,{key:'Enter',ctrlKey:true});
 assert.equal(writes.length,0,'Whitespace never sends');
 fireEvent.change(question,{target:{value:'Synthetic question'}});
 fireEvent.keyDown(question,{key:'Enter'});fireEvent.keyDown(question,{key:'Enter',shiftKey:true});
 fireEvent.compositionStart(question);
 fireEvent.keyDown(question,{key:'Enter',ctrlKey:true});
 assert.equal(writes.length,0,'A composition session blocks sending even when the keyboard event lacks IME flags');
 fireEvent.compositionEnd(question);
 fireEvent.keyDown(question,{key:'Enter',ctrlKey:true,keyCode:229});
 fireEvent.keyDown(question,{key:'Enter',ctrlKey:true,isComposing:true});
 fireEvent.keyDown(question,{key:'Enter',ctrlKey:true,altKey:true});
 fireEvent.keyDown(question,{key:'Enter',metaKey:true,isComposing:true,keyCode:229});
 fireEvent.keyDown(question,{key:'Enter',metaKey:true,repeat:true});
 assert.equal(writes.length,0,'Newlines, IME confirmation and key repeat never submit');
 fireEvent.keyDown(question,{key:'Enter',metaKey:true});
 fireEvent.keyDown(question,{key:'Enter',ctrlKey:true});
 fireEvent.submit(question.closest('form')!);
 assert.equal(writes.length,1);const requestId=writes[0].requestId;assert.equal(typeof requestId,'string');
 fireEvent.keyDown(document,{key:'Escape'});assert.equal(view.queryByRole('dialog'),null);assert.equal(document.activeElement,trigger);
 fireEvent.click(trigger);await waitFor(()=>assert(view.getByText(/request receipt is unconfirmed/i)));
 assert.equal(writes.length,1,'Reopening does not replay a pending request');
 await act(async()=>{complete!(new Response(JSON.stringify({detail:{code:'COPILOT_UNAVAILABLE'}}),{status:503}));});
 await waitFor(()=>assert(!(view.getByRole('button',{name:'Retry the same request'}) as HTMLButtonElement).disabled));
 assert.equal(view.queryByRole('button',{name:'Reconnect'}),null,'An uncertain send is not a connection failure');
 fireEvent.click(view.getByRole('button',{name:'Retry the same request'}));
 assert.equal(writes.length,2);assert.deepEqual(writes[1],writes[0],'Uncertain write retries with identical payload and idempotency key');
 turns=[{id:'synthetic-turn',contextId:'fixture-context',requestId,feature:'chat',state:'completed',createdAt:1700000000,respondedAt:1700000015,input:{text:'Synthetic question'},result:{answer:'Synthetic answer\n\n| Stage | Price |\n| --- | --- |\n| **BUY** | 123.456789 |\n| **SL** | 120.125 |',facts:[{label:'EMA',display:'123.456789',operation:'value',sources:[{pointer:'/ema'}]}],missingInputs:[]},errorCode:null}];
 await act(async()=>{complete!(new Response(JSON.stringify({id:'synthetic-turn'})));stream!.enqueue(new TextEncoder().encode('id: 1\nevent: copilot\ndata: {"sequence":1,"type":"turn.completed","payload":{}}\n\n'));});
 await waitFor(()=>assert(view.getByText('Synthetic answer')));assert.equal(pendingRequests.size,0);
 const times=view.getByRole('log').querySelectorAll('time');assert.equal(times.length,2);assert.equal(times[0].previousElementSibling?.textContent,'Synthetic question');assert.equal(times[1].dateTime,new Date(1700000015*1000).toISOString());
 assert(view.getByRole('table'));assert(view.getByText('123.46'));assert(view.getByText('120.13'));assert(view.getByText('EMA: 123.456789'));
 assert.equal((turns[0].result as {facts:Array<{display:string}>}).facts[0].display,'123.456789','Raw fact evidence retains its precision');
 const reference=view.getByRole('button',{name:'reference'});
 assert(reference.parentElement?.querySelector('summary')?.textContent==='Values resolved from this evidence');
 fireEvent.click(reference);
 await waitFor(()=>assert(view.getByText('fixture-hash')));
 assert(view.getByRole('dialog',{name:'Review captured evidence'}));
 fireEvent.keyDown(document,{key:'Escape'});
 assert.equal(view.queryByRole('dialog',{name:'Review captured evidence'}),null);
 assert.equal(document.activeElement,reference);
 assert.equal(writes[0].text,'Synthetic question');
 assert.deepEqual((writes[0].constraints as {contextReferences:unknown}).contextReferences,{domain:'chart',instrument:'synthetic',referenceId:'123.456789',scale:43.387031790806745},'Display rendering does not alter outgoing context');
 const readCount=reads.length;await act(async()=>{setLanguage('zh');setLanguage('en');});assert.equal(reads.length,readCount,'Language changes never reset or refetch conversation');
 assert.equal(view.queryByRole('button',{name:'Reconnect'}),null,'A live chat has no permanent reconnect button');
 const chatMenu=view.getByRole('button',{name:/Chats/});fireEvent.click(chatMenu);
 const earlierChat=await view.findByRole('menuitem',{name:/Synthetic question/});
 assert.equal(earlierChat.querySelector('time')?.textContent,'03:08');
 assert.equal(view.queryByRole('menuitem',{name:'New chat'}),null);
 assert.equal(chatMenu.parentElement?.nextElementSibling,view.getByRole('button',{name:'New chat'}));
 fireEvent.keyDown(view.getByRole('menu'),{key:'Escape'});assert.equal(view.queryByRole('menu'),null);assert(view.getByRole('complementary'));assert.equal(document.activeElement,chatMenu);
 fireEvent.click(view.getByRole('button',{name:'New chat'}));
 await waitFor(()=>assert(scopes[scopes.length-1]?.conversationId));
 await waitFor(()=>assert.equal(view.queryByText('Synthetic answer'),null));
 fireEvent.click(chatMenu);fireEvent.click(await view.findByRole('menuitem',{name:/Synthetic question/}));
 await waitFor(()=>assert(view.getByText('Synthetic answer')));
 await act(async()=>{stream!.error(new Error('Synthetic stream disconnect'));});
 await waitFor(()=>assert(view.getByRole('button',{name:'Reconnect'})));
 fireEvent.click(view.getByRole('button',{name:'Reconnect'}));
 await waitFor(()=>assert.equal(view.queryByRole('button',{name:'Reconnect'}),null));
 await waitFor(()=>assert(!(view.getByLabelText('Question') as HTMLTextAreaElement).disabled));
 await act(async()=>{setLanguage('zh');});
 assert(view.getByRole('option',{name:'普通问答'}));assert(view.getByRole('option',{name:'Agent 对话'}));
 await act(async()=>{setLanguage('en');});
 fireEvent.keyDown(window,{key:'Escape'});assert.equal(view.queryByRole('complementary'),null);assert.equal(document.activeElement,trigger);
 cleanup();clearSessionCaches();writes.length=0;turns=[];pendingRequests.clear();composerDrafts.clear();
 const sendAndRefresh=render(<Harness/>);
 fireEvent.click(sendAndRefresh.getByRole('button',{name:'Open Copilot'}));
 const newChat=sendAndRefresh.getByRole('button',{name:'New chat'}) as HTMLButtonElement;
 await waitFor(()=>assert(!newChat.disabled));
 fireEvent.click(newChat);
 await waitFor(()=>assert(!newChat.disabled));
 const latestScope=scopes[scopes.length-1] as CopilotChat['scope'];
 assert(latestScope.conversationId);
 fireEvent.click(sendAndRefresh.getByRole('button',{name:'Analyze this chart'}));
 fireEvent.click(sendAndRefresh.getByRole('button',{name:'Send'}));
 assert(turnTargets[turnTargets.length-1].includes('/new-session/turns'));
 const today=new Date();today.setHours(10,5,0,0);
 latest={id:'new-session',scope:latestScope,title:'Latest analysis',updatedAt:today.getTime()/1000,cursor:1,activeTurn:null};
 const pendingPlans=[
   {id:'long',side:'buy',trigger:'close_break',symbol:'QQQ',timeframe:'5m',entryPrice:'105.125',stopLossPrice:'103.25',takeProfitPrices:['110.50']},
   {id:'short',side:'sell',trigger:'close_break_retest',symbol:'QQQ',timeframe:'5m',entryPrice:'100.25',stopLossPrice:'102.5',takeProfitPrices:['95.25']},
 ];
 newTurns=[{id:'latest-turn',requestId:writes[0].requestId,feature:'chat',state:'completed',createdAt:latest.updatedAt,
   input:{text:writes[0].text},result:{answer:'Latest chart answer',recommendation:'HOLD',tradePlans:[],contingencyPlans:pendingPlans},errorCode:null}];
 await act(async()=>{complete!(new Response(JSON.stringify({id:'latest-turn'})));});
 await sendAndRefresh.findByText('Latest chart answer');
 const planTable=within(sendAndRefresh.getByRole('table',{name:'Trading plans awaiting confirmation'}));
 const longRow=planTable.getByRole('row',{name:/105\.125.*103\.25.*110\.50/});
 const shortRow=planTable.getByRole('row',{name:/100\.25.*102\.5.*95\.25/});
 assert((within(longRow).getByRole('button',{name:'Enable long conditional order'}) as HTMLButtonElement).disabled,
   'Unsupported close-break-only plan is not an immediate order');
 assert(!(within(shortRow).getByRole('button',{name:'Enable short conditional order'}) as HTMLButtonElement).disabled,
   'HOLD can open the shadow preview for a supported close-retest plan');
 assert.equal(planTable.queryByRole('button',{name:'Execute this plan'}),null);
 assert.equal(sendAndRefresh.queryByRole('button',{name:/Prepare execution plans/}),null);
 const beforeChange=reads.length;
 await act(async()=>{fireEvent.click(sendAndRefresh.getByRole('button',{name:'Switch chart'}));});
 assert(sendAndRefresh.getByText('Latest chart answer'));
 assert.equal(reads.length,beforeChange,'Changing the chart must neither resolve a chat nor reopen its stream');
 cleanup();chatSelections.clear(); // A page with no remembered selection must restore the server's latest active chat.
 const restored=render(<Harness switched/>);
 fireEvent.click(restored.getByRole('button',{name:'Open Copilot'}));
 await restored.findByText('Latest chart answer');
 assert(restored.getByRole('table',{name:'Trading plans awaiting confirmation'}));
 assert.deepEqual(scopes[scopes.length-1],latestScope);
 fireEvent.click(restored.getByRole('button',{name:'Chats'}));
 const todayChat=await restored.findByRole('menuitem',{name:/Latest analysis/});
 assert.equal(todayChat.querySelector('time')?.textContent,'10:05');
 fireEvent.keyDown(restored.getByRole('menu'),{key:'Escape'});

 const beforeEdit=reads.length;
 fireEvent.click(restored.getByRole('button',{name:'synthetic'}));
 const symbol=restored.getByRole('combobox',{name:'Symbol'});
 fireEvent.change(symbol,{target:{value:'qqq'}});
 fireEvent.change(restored.getByRole('combobox',{name:'Timeframe'}),{target:{value:'15m'}});
 fireEvent.click(restored.getByRole('button',{name:'Save'}));
 assert(restored.getByRole('button',{name:'QQQ · 15m'}));
 assert(restored.getByText('Latest chart answer'));
 assert.equal(reads.length,beforeEdit,'Updating analysis context must keep the current chat and stream');
 fireEvent.change(restored.getByLabelText('Question'),{target:{value:'Analyze the updated context'}});
 fireEvent.click(restored.getByRole('button',{name:'Send'}));
 assert(turnTargets[turnTargets.length-1].includes('/new-session/turns'));
 assert.deepEqual(writes[1].analysisContext,{instrument:'QQQ',timeframe:'15m'});
 await act(async()=>{complete!(new Response(JSON.stringify({detail:{code:'COPILOT_UNAVAILABLE'}}),{status:503}));});
 cleanup();clearSessionCaches();writes.length=0;turns=[];newTurns=[];latest=undefined;
 const busy=render(<Harness/>);fireEvent.click(busy.getByRole('button',{name:'Open Copilot'}));
 const busyInput=busy.getByLabelText('Question');
 await waitFor(()=>assert(!(busyInput as HTMLTextAreaElement).disabled));
 fireEvent.change(busyInput,{target:{value:'Keep this draft while a remote turn runs'}});
 turns=[{id:'remote-running',requestId:'remote-request',feature:'chat',state:'running',createdAt:1700000000,input:{text:'Remote question'},result:null,errorCode:null}];
 await act(async()=>{stream!.enqueue(new TextEncoder().encode('id: 2\nevent: copilot\ndata: {"sequence":2,"type":"turn.running","payload":{}}\n\n'));});
 await waitFor(()=>assert((busyInput as HTMLTextAreaElement).disabled));
 fireEvent.keyDown(busyInput,{key:'Enter',ctrlKey:true});fireEvent.submit(busyInput.closest('form')!);
 assert.equal(writes.length,0,'A busy inference conversation rejects direct form submits as well as shortcuts');
 const stop=busy.getByRole('button',{name:'Stop generation'});
 assert(stop.closest('form'),'The send button becomes Stop in the composer');
 assert.equal(busy.getAllByRole('button',{name:'Stop generation'}).length,1);
 fireEvent.click(stop);
 await waitFor(()=>assert.equal(interruptions.length,1));
 await waitFor(()=>assert(busy.getByRole('button',{name:'Send'})));
 assert.equal(writes.length,0,'Stopping cannot submit a new turn');
 const failedInput={text:'Analyze chart',constraints:{contextReferences:{instrument:'QQQ'}},analysis_context:{instrument:'QQQ',timeframe:'15m'}};
 turns=[{id:'failed-inference',requestId:'diagnostic-request',feature:'chat',state:'failed',createdAt:1700000000,input:failedInput,result:null,errorCode:'COPILOT_AGENT_CONNECTION_INTERRUPTED'}];
 await act(async()=>{stream!.enqueue(new TextEncoder().encode('id: 3\nevent: copilot\ndata: {"sequence":3,"type":"turn.failed","payload":{}}\n\n'));});
 await waitFor(()=>assert(busy.getByText(/Agent connection dropped during inference/)));
 assert(busy.getByText(/Request ID: diagnostic-request/));
 await act(async()=>{setLanguage('zh');});
 assert(busy.getByText(/Agent 在推理期间断线/));
 assert(busy.getByText(/请求编号: diagnostic-request/));
 const retry=within(busy.getByRole('alert')).getByRole('button',{name:'重试'}) as HTMLButtonElement;
 fireEvent.click(retry);fireEvent.click(retry);
 assert.equal(writes.length,1,'Double-clicking Retry submits once');
 assert(retry.disabled);
 assert.notEqual(writes[0].requestId,'diagnostic-request','A terminal failure requires a new request ID');
 assert.deepEqual(writes[0],{requestId:writes[0].requestId,feature:'chat',text:failedInput.text,
   constraints:failedInput.constraints,analysisContext:failedInput.analysis_context});
 turns=[...turns,{id:'retried-inference',requestId:writes[0].requestId,feature:'chat',state:'completed',createdAt:1700000001,
   input:failedInput,result:{answer:'Retry succeeded'},errorCode:null}];
 await act(async()=>{complete!(new Response(JSON.stringify({id:'retried-inference'})));});
 await busy.findByText('Retry succeeded');
 assert.equal((busyInput as HTMLTextAreaElement).value,'Keep this draft while a remote turn runs');
}finally{cleanup();clearSessionCaches();pendingRequests.clear();composerDrafts.clear();globalThis.fetch=originalFetch;}
