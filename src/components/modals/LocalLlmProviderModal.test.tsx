import assert from 'node:assert/strict';
import { useState } from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { setLanguage } from '@i18n';
import LocalLlmProviderModal from './LocalLlmProviderModal';
const originalFetch=globalThis.fetch;
const requests:Array<{url:string;body:unknown;method?:string;headers?:HeadersInit}>=[];
let complete: ((response:Response)=>void)|undefined;
let finishRevoke: (() => void)|undefined;
let revoked = false;
const state={auth:{token:'fixture-provider-test',user:{roles:['admin']}}};
const store=configureStore({reducer:()=>state});
const endpoint = 'https://trading.example.test/automation/mcp';
const providerRequests = () => requests.filter(request => !request.url.includes('/api/auth/mcp/grants') && !request.url.includes('/.well-known/') && !request.url.endsWith('/agent/devices'));
globalThis.fetch=async (input,init)=>{const url=String(input),body=init?.body?JSON.parse(String(init.body)):undefined;
 requests.push({url,body,method:init?.method,headers:init?.headers});
 if(url.includes('/.well-known/')) return new Response(JSON.stringify({resource:endpoint}));
 if(url.endsWith('/revoke')) return new Promise(resolve => {
   finishRevoke = () => { revoked = true; resolve(new Response(null,{status:204})); };
 });
 if(url.includes('/api/auth/mcp/grants')) return new Response(JSON.stringify({items:[
   {id:'fixture-grant',client_id:'fixture-client',active:!revoked,authorized_at:1700000000},
   {id:'inactive-grant',client_id:'inactive-client',active:false,authorized_at:1600000000}
 ],nextOffset:null}));
 if(url.endsWith('/test')) return new Promise(resolve=>{complete=resolve;});
 return new Response(JSON.stringify({providerType:'local_agent',name:'Local Agent',model:'codex',baseUrl:'',enabled:true,timeoutSeconds:120,apiKeyConfigured:false,configured:false}));};
function Harness(){const [open,setOpen]=useState(false);return <Provider store={store}><button onClick={()=>setOpen(true)}>Open provider</button><LocalLlmProviderModal open={open} onClose={()=>setOpen(false)}/></Provider>;}
try {
 setLanguage('en');const view=render(<Harness/>);assert.equal(requests.length,0);
 const trigger=view.getByRole('button',{name:'Open provider'});trigger.focus();fireEvent.click(trigger);
 await waitFor(()=>assert(!(view.getByLabelText('Provider type') as HTMLSelectElement).disabled));
 assert.equal(view.queryByRole('option',{name:'Web-to-AI'}),null);
 assert.equal(view.queryByRole('button',{name:'Clear configuration'}),null);
 assert(providerRequests()[0].url.endsWith('/ai/provider'));
 assert.equal(view.queryByRole('checkbox'),null);
 assert.equal((view.getByLabelText('Provider type') as HTMLSelectElement).value,'local_agent');
 assert.equal(view.queryByLabelText('Base URL'),null);
 assert.equal(view.queryByLabelText('API key'),null);
 const howto=view.getByRole('button',{name:'How to connect'});
 assert.equal(howto.getAttribute('aria-expanded'),'false');
 assert.equal(view.queryByRole('link',{name:'Open the one-click installation guide'}),null);
 fireEvent.click(howto);
 assert(view.getByRole('link',{name:'Open the one-click installation guide'}));
 assert(view.getByText(/in ATI Strategy Studio/i));
 fireEvent.change(view.getByLabelText('Provider type'),{target:{value:'openai'}});
 assert(view.getByLabelText('API key'));
 fireEvent.change(view.getByLabelText('Provider type'),{target:{value:'local_agent'}});
 assert(view.getByRole('option',{name:'Codex'}));assert(view.getByRole('option',{name:'Claude'}));
 fireEvent.change(view.getByLabelText('Model'),{target:{value:'claude'}});
 await act(async()=>{setLanguage('zh');});await act(async()=>{setLanguage('en');});
 assert.equal(providerRequests().length,1,'Language changes do not reload provider or erase the draft');
 assert.equal((view.getByLabelText('Model') as HTMLSelectElement).value,'claude');
 const test=view.getByRole('button',{name:'Test connection'});fireEvent.click(test);fireEvent.click(test);
 await waitFor(()=>assert.equal(providerRequests().length,2));
 assert.deepEqual(providerRequests()[1].body,{expectedRevision:0,providerType:'local_agent',name:'Local Agent',baseUrl:'local-agent://installed',model:'claude',enabled:true,timeoutSeconds:120});
 fireEvent.keyDown(document,{key:'Escape'});assert.equal(view.queryByRole('dialog'),null);
 fireEvent.click(trigger);assert.equal(providerRequests().length,2,'Closing/reopening a pending call starts no duplicate read or inference');
 assert.equal(view.getByRole('button',{name:'How to connect'}).getAttribute('aria-expanded'),'false');
 await act(async()=>{complete!(new Response(JSON.stringify({ok:false,model:'claude',durationMs:10,error:'LOCAL_AGENT_NOT_INSTALLED: claude'})));});
 await waitFor(()=>assert(view.getByText('LOCAL_AGENT_NOT_INSTALLED: claude')));
 assert(view.getByText(endpoint));
 assert.equal(view.container.ownerDocument.querySelector('time')?.dateTime, '2023-11-14T22:13:20.000Z');
 assert(!view.getByRole('dialog').textContent?.includes('fixture-client'));
 assert(!view.getByRole('dialog').innerHTML.includes('fixture-grant'));
 const revoke = view.getByRole('button',{name:'Revoke authorization'});
 fireEvent.click(revoke);
 fireEvent.keyDown(document,{key:'Escape'});
 assert.equal(document.activeElement,revoke);
 assert.equal(requests.filter(request=>request.method==='POST' && request.url.endsWith('/revoke')).length,0);
 fireEvent.click(revoke);
 const confirm = view.getByRole('dialog',{name:'Revoke authorization'});
 fireEvent.click(within(confirm).getByRole('button',{name:'Revoke authorization'}));
 const revocations = () => requests.filter(request=>request.method==='POST' && request.url.endsWith('/fixture-grant/revoke'));
 assert.equal(new Headers(revocations()[0]?.headers).get('X-ATI-CSRF'),'1');
 fireEvent.click(view.getByRole('dialog').parentElement!);
 assert.equal(view.queryByRole('dialog'),null);
 assert.equal(document.activeElement,trigger);
 fireEvent.click(trigger);
 assert.equal(revocations().length,1);
 await act(async()=>{finishRevoke!();});
 await waitFor(()=>assert(view.getByText('No authorized MCP clients.')));
 assert(view.getByText('Client authorization revoked.'));
} finally {cleanup();globalThis.fetch=originalFetch;}

// A proxy returning the SPA must not turn an unread configuration into a new
// default configuration that the user can accidentally save over the real one.
let htmlResponse = true;
const failedReadWrites: string[] = [];
globalThis.fetch = async (input, init) => {
 const url = String(input);
 if (init?.method && !['GET','HEAD'].includes(init.method)) failedReadWrites.push(url);
 if (url.includes('/.well-known/')) return new Response(JSON.stringify({resource:endpoint}));
 if (url.includes('/api/auth/mcp/grants')) return new Response(JSON.stringify({items:[],nextOffset:null}));
 if (url.endsWith('/agent/devices')) return new Response(JSON.stringify({available:true,items:[{id:'fixture-device',provider:'codex'}]}));
 if (htmlResponse) return new Response('<!doctype html><html><body>SPA fallback</body></html>',{headers:{'Content-Type':'text/html'}});
 return new Response(JSON.stringify({providerType:'local_agent',name:'Saved Local Codex',model:'codex',baseUrl:'local-agent://installed',
  enabled:true,timeoutSeconds:300,apiKeyConfigured:false,configured:true,configState:'configured',revision:7,agentSessionDeviceId:'fixture-device'}));
};
try {
 const view = render(<Harness/>);
 const trigger = view.getByRole('button',{name:'Open provider'});
 fireEvent.click(trigger);
 assert(view.getByText('Loading configuration…'));
 assert.equal(view.queryByText('NOT CONFIGURED'),null);
 await waitFor(()=>assert(view.getByText('Failed to load Provider configuration')));
 assert(view.getByText('CONFIGURATION UNAVAILABLE'));
 assert.equal(view.queryByText('NOT CONFIGURED'),null);
 assert(!view.getByRole('dialog').textContent?.includes('Unexpected token'));
 const save=view.getByRole('button',{name:'Save'}) as HTMLButtonElement;
 const test=view.getByRole('button',{name:'Test connection'}) as HTMLButtonElement;
 assert(save.disabled && test.disabled);
 fireEvent.click(save);fireEvent.click(test);
 assert.deepEqual(failedReadWrites,[]);
 fireEvent.keyDown(document,{key:'Escape'});
 htmlResponse=false;fireEvent.click(trigger);
 await waitFor(()=>assert(view.getByText('CONFIGURED')));
 assert.equal((view.getByLabelText('Display name') as HTMLInputElement).value,'Saved Local Codex');
 assert.equal((view.getByLabelText('Request timeout (seconds)') as HTMLInputElement).value,'300');
 assert.equal((view.getByRole('combobox',{name:/^Agent conversation device/}) as HTMLSelectElement).value,'fixture-device');
 assert.equal(view.queryByRole('alert'),null);
} finally {cleanup();globalThis.fetch=originalFetch;}
