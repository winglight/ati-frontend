import assert from 'node:assert/strict';
import { useState } from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { setLanguage } from '@i18n';
import LocalLlmProviderModal from './LocalLlmProviderModal';
const originalFetch=globalThis.fetch;
const requests:Array<{url:string;body:unknown}>=[];
let complete: ((response:Response)=>void)|undefined;
const state={auth:{token:'fixture-provider-test'}};
const store=configureStore({reducer:()=>state});
globalThis.fetch=async (input,init)=>{const url=String(input),body=init?.body?JSON.parse(String(init.body)):undefined;requests.push({url,body});
 if(url.endsWith('/test')) return new Promise(resolve=>{complete=resolve;});
 return new Response(JSON.stringify({providerType:'local_agent',name:'Local Agent',model:'codex',baseUrl:'',enabled:true,timeoutSeconds:120,apiKeyConfigured:false,configured:false}));};
function Harness(){const [open,setOpen]=useState(false);return <Provider store={store}><button onClick={()=>setOpen(true)}>Open provider</button><LocalLlmProviderModal open={open} onClose={()=>setOpen(false)}/></Provider>;}
try {
 setLanguage('en');const view=render(<Harness/>);assert.equal(requests.length,0);
 const trigger=view.getByRole('button',{name:'Open provider'});trigger.focus();fireEvent.click(trigger);
 await waitFor(()=>assert(!(view.getByLabelText('Provider type') as HTMLSelectElement).disabled));
 assert.equal(view.queryByRole('option',{name:'Web-to-AI'}),null);
 assert.equal((view.getByLabelText('Provider type') as HTMLSelectElement).value,'local_agent');
 assert.equal((view.getByLabelText('Base URL') as HTMLInputElement).value,'http://host.docker.internal:9010');
 assert.equal((view.getByLabelText('Agent bridge access token') as HTMLInputElement).placeholder,'Required: token set on the local bridge');
 assert(view.getByRole('option',{name:'Codex'}));assert(view.getByRole('option',{name:'Claude'}));
 fireEvent.change(view.getByLabelText('Model'),{target:{value:'claude'}});
 await act(async()=>{setLanguage('zh');});await act(async()=>{setLanguage('en');});
 assert.equal(requests.length,1,'Language changes do not reload provider or erase the draft');
 assert.equal((view.getByLabelText('Model') as HTMLSelectElement).value,'claude');
 fireEvent.change(view.getByLabelText('Agent bridge access token'),{target:{value:'fixture-bridge-token-at-least-24-chars'}});
 const test=view.getByRole('button',{name:'Test connection'});fireEvent.click(test);fireEvent.click(test);
 await waitFor(()=>assert.equal(requests.length,2));
 assert.deepEqual(requests[1].body,{providerType:'local_agent',name:'Local Agent',baseUrl:'http://host.docker.internal:9010',model:'claude',enabled:true,timeoutSeconds:120,apiKey:'fixture-bridge-token-at-least-24-chars'});
 fireEvent.keyDown(document,{key:'Escape'});assert.equal(view.queryByRole('dialog'),null);
 fireEvent.click(trigger);assert.equal(requests.length,2,'Closing/reopening a pending call starts no duplicate read or inference');
 await act(async()=>{complete!(new Response(JSON.stringify({ok:false,model:'claude',durationMs:10,error:'LOCAL_AGENT_NOT_INSTALLED: claude'})));});
 await waitFor(()=>assert(view.getByText('LOCAL_AGENT_NOT_INSTALLED: claude')));
} finally {cleanup();globalThis.fetch=originalFetch;}
