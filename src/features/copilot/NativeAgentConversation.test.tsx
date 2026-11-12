import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import NativeAgentConversation from './NativeAgentConversation';
import {nativePending,nativeWriters,type NativePacket} from './nativeAgent';
const originalFetch=globalThis.fetch;
const session={id:'a'.repeat(32),nativeSessionId:'actual-id-from-synthetic-peer',provider:'codex',deviceKey:'d'.repeat(64),writerEpoch:1,writerOwned:true};
const approval:NativePacket={id:7,method:'item/commandExecution/requestApproval',atiRequestToken:'actual-token-from-synthetic-peer',params:{threadId:session.nativeSessionId,command:'synthetic test command'}};
let requests=[approval],writes:Record<string,unknown>[]=[],resolveWrite:((response:Response)=>void)|undefined;
let returnedSession:Record<string,unknown>=session;
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
globalThis.fetch=async(input,init)=>{
 const url=String(input);
 if(url.endsWith('/capabilities'))return json({available:true,provider:returnedSession.provider,deviceId:'synthetic-device'});
 if(url.endsWith('/resolve'))return json(returnedSession);
 if(url.endsWith('/history'))return json({items:[],nextCursor:null});
 if(url.endsWith('/events'))return new Response(new ReadableStream({start(controller){init?.signal?.addEventListener('abort',()=>{try{controller.close();}catch{}});}}));
 if(url.endsWith('/commands')){
  const body=JSON.parse(String(init?.body));
  if(body.method==='session.read')return json({state:'completed',session:returnedSession,result:{pendingRequests:requests,turns:[]}});
  writes.push(body);return new Promise(resolve=>{resolveWrite=resolve;});
 }
 throw new Error('Unexpected URL '+url);
};
try{
 setLanguage('en');const view=render(<NativeAgentConversation contextKey="synthetic-context" ownerKey="synthetic-owner" token="synthetic-token" authorized/>);
 await waitFor(()=>assert(view.getByText('actual-id-from-synthetic-peer')));
 await waitFor(()=>assert(view.getByRole('button',{name:'Review and respond'})));
 fireEvent.click(view.getByRole('button',{name:'Review and respond'}));
 fireEvent.click(view.getByRole('button',{name:'Decline'}));
 assert.equal(writes.length,1);assert.equal(writes[0].method,'request.reply');
 assert.deepEqual(writes[0].params,{requestToken:approval.atiRequestToken,result:{decision:'decline'}});
 fireEvent.keyDown(document,{key:'Escape'});assert.equal(view.queryByRole('dialog'),null);
 assert.equal(nativePending.size,1,'Closing approval never loses its exact in-flight request');
 await act(async()=>{resolveWrite!(json({detail:{code:'AGENT_OUTCOME_UNKNOWN'}},503));});
 await waitFor(()=>assert(!(view.getByRole('button',{name:'Retry the same request'}) as HTMLButtonElement).disabled));
 fireEvent.click(view.getByRole('button',{name:'Retry the same request'}));assert.deepEqual(writes[1],writes[0]);
 requests=[];await act(async()=>{resolveWrite!(json({state:'completed',session,result:{answered:true}}));});
 await waitFor(()=>assert.equal(nativePending.size,0));
 await waitFor(()=>assert.equal(view.queryByRole('button',{name:'Review and respond'}),null));
 cleanup();writes=[];
 returnedSession={...session,nativeSessionId:null,nativePrepared:true,provider:'claude'};
 requests=[{id:'native-tool-use-id',atiRequestToken:'claude-question-token',method:'item/tool/requestUserInput',params:{questions:[{id:'question_0',idKind:'ati_question_index',question:'Choose synthetic fixtures',multiSelect:true,options:[{label:'A',description:'First fixture'},{label:'B',description:'Second fixture'}]}]}}];
 const claude=render(<NativeAgentConversation contextKey="claude-context" ownerKey="synthetic-owner" token="synthetic-token" authorized/>);
 await waitFor(()=>assert(claude.getByRole('button',{name:'Review and respond'})));
 assert.equal(claude.queryByRole('button',{name:'Create native conversation'}),null);
 assert.equal((claude.getByRole('textbox',{name:'Question'}) as HTMLTextAreaElement).disabled,false);
 fireEvent.click(claude.getByRole('button',{name:'Review and respond'}));
 fireEvent.click(claude.getByRole('button',{name:'Select all'}));
 assert(claude.getByText('2 selected'));
 fireEvent.click(claude.getByRole('button',{name:'Clear'}));
 assert(claude.getByText('0 selected'));
 fireEvent.click(claude.getByRole('checkbox',{name:/B/}));
 fireEvent.click(claude.getByRole('button',{name:'Send this response'}));
 assert.deepEqual(writes[0].params,{requestToken:'claude-question-token',result:{answers:{question_0:{answers:['B']}}}});
 requests=[];await act(async()=>{resolveWrite!(json({state:'completed',session:returnedSession,result:{answered:true}}));});
 await waitFor(()=>assert.equal(nativePending.size,0));
}finally{cleanup();nativePending.clear();nativeWriters.clear();globalThis.fetch=originalFetch;}
