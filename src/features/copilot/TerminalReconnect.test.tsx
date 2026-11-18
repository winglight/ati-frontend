import assert from 'node:assert/strict';
import {it} from 'node:test';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {MemoryRouter} from 'react-router-dom';
import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import {CopilotConversation} from './CopilotPanel';
import NativeAgentConversation from './NativeAgentConversation';

for(const native of [false,true])it(`${native?'native Agent':'Copilot'} Reconnect restores one denied stream while a peer remains mounted`,async()=>{
  const original=globalThis.fetch;let streams=0,commands=0;
  const initial={auth:{token:'token',user:{username:'user',roles:['admin']}},license:{snapshot:{install_id:'install',environment_id:'env',runtime_lease:{user_id:'cloud',tenant_id:'tenant'}}}};
  const store=configureStore({reducer:()=>initial});
  globalThis.fetch=async(input)=>{
    const path=new URL(String(input),'http://localhost').pathname;
    const json=(value:unknown)=>new Response(JSON.stringify(value));
    if(path.endsWith('/resolve'))return json({id:'terminal-peer',cursor:0,writerOwned:false});
    if(path.endsWith('/capabilities'))return json({authorized:true,available:true,modes:['inference'],features:[]});
    if(path.endsWith('/messages')||path.endsWith('/history'))return json({items:[],nextCursor:null});
    if(path.endsWith('/events')){
      streams++;
      return streams===1?new Response('{}',{status:403}):new Response(new ReadableStream());
    }
    commands++;assert.fail(`Unexpected mutation or endpoint ${path}`);
  };
  try{
    clearSessionCaches();setLanguage('en');
    const conversation=()=>native
      ?<NativeAgentConversation contextKey="terminal-peer" ownerKey="owner" token="token" authorized sessionScope="login"/>
      :<CopilotConversation scope={{domain:'chart',instrument:'QQQ'}} embedded/>;
    const view=render(<Provider store={store}><MemoryRouter>{conversation()}{conversation()}</MemoryRouter></Provider>);
    await waitFor(()=>assert.equal(view.getAllByRole('button',{name:'Reconnect'}).length,2));
    assert.equal(streams,1,'both panels share the denied connection');
    fireEvent.click(view.getAllByRole('button',{name:'Reconnect'})[0]);
    await waitFor(()=>assert.equal(view.queryAllByRole('button',{name:'Reconnect'}).length,0));
    assert.equal(streams,2,'one click recovers both panels through one new connection');
    if(!native)assert.equal(view.container.querySelectorAll('[data-connected="true"]').length,2);
    assert.equal(commands,0,'connection recovery never submits a generation, native command or order');
  }finally{cleanup();clearSessionCaches();globalThis.fetch=original;}
});
