import assert from 'node:assert/strict';
import {it} from 'node:test';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {act,cleanup,fireEvent,render,waitFor,within} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import AssessmentSettings from './AssessmentSettings';
import {CopilotConversation} from './CopilotPanel';
const original=globalThis.fetch;
let value={mode:'OFF',assets:['STOCK','OPTIONS'],timeoutSeconds:20,ttlSeconds:60,revision:4};
const writes:Record<string,unknown>[]=[];
let recommendation={minimumRewardRisk:'2',revision:0};
const recommendationWrites:Record<string,unknown>[]=[];
const reads:string[]=[];
const getToken=()=> 'fixture';
let unknown=false;
globalThis.fetch=async(input,init)=>{
 const url=String(input);
 if(!init?.method||init.method==='GET')reads.push(url);
 if(url.endsWith('/copilot/recommendation-settings')){
  if(init?.method==='POST'){
   const body=JSON.parse(String(init.body));recommendationWrites.push(body);
   recommendation={minimumRewardRisk:body.minimumRewardRisk,revision:recommendation.revision+1};
  }
  return new Response(JSON.stringify(recommendation),{headers:{'Content-Type':'application/json'}});
 }
 if(init?.method==='PUT'){
  const body=JSON.parse(String(init.body));writes.push(body);
  value={...value,...body,revision:value.revision+1};
  if(unknown)throw new Error('Synthetic response lost');
 }
 return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
};
try{
 setLanguage('zh');const closed=()=>undefined;
 const view=render(<AssessmentSettings open onClose={closed} getToken={getToken} ownerKey="fixture-owner"/>);
 await waitFor(()=>assert(!(view.getByRole('checkbox') as HTMLInputElement).disabled));
 assert.equal(reads.length,2);
 assert.equal((view.getByRole('checkbox') as HTMLInputElement).checked,false);
 const ratio=view.getByRole('spinbutton',{name:'最低毛收益风险比'}) as HTMLInputElement;
 assert.equal(ratio.value,'2');
 assert.equal(ratio.disabled,false,'The recommendation setting is available when AI order assessment is disabled');
 fireEvent.change(ratio,{target:{value:'1.4'}});
 fireEvent.click(view.getByRole('checkbox'));fireEvent.change(view.getByRole('combobox'),{target:{value:'PRE'}});
 fireEvent.click(view.getByRole('button',{name:'保存'}));
 await waitFor(()=>assert.equal(writes.length,1));
 assert.deepEqual(recommendationWrites,[{minimumRewardRisk:'1.4',expectedRevision:0}]);
 assert.deepEqual(writes[0],{mode:'REQUIRED',assets:['STOCK','OPTIONS'],timeoutSeconds:20,ttlSeconds:60,expectedRevision:4});
 view.rerender(<AssessmentSettings open={false} onClose={closed} getToken={getToken} ownerKey="fixture-owner"/>);
 view.rerender(<AssessmentSettings open onClose={closed} getToken={getToken} ownerKey="fixture-owner"/>);
 await waitFor(()=>assert(!(view.getByRole('combobox') as HTMLSelectElement).disabled));
 assert.equal((view.getByRole('spinbutton') as HTMLInputElement).value,'1.4');
 fireEvent.change(view.getByRole('combobox'),{target:{value:'POST'}});unknown=true;
 fireEvent.click(view.getByRole('button',{name:'保存'}));
 await waitFor(()=>assert(view.getByText(/保存结果尚未确认/)));
 assert.equal(writes[1].mode,'ADVISORY');
 assert.equal(reads.length,4,'saving with an unknown outcome must not automatically reread settings');
 fireEvent.click(view.getByRole('button',{name:'读取保存状态'}));
 await waitFor(()=>assert(!(view.getByRole('combobox') as HTMLSelectElement).disabled));
 assert.equal(reads.length,6,'the recovery button reads each setting exactly once');
 view.rerender(<AssessmentSettings open={false} onClose={closed} getToken={getToken} ownerKey="fixture-owner"/>);
 view.rerender(<AssessmentSettings open onClose={closed} getToken={getToken} ownerKey="fixture-owner"/>);
 await waitFor(()=>assert(!(view.getByRole('combobox') as HTMLSelectElement).disabled));
 assert.equal(reads.length,8);
 assert.equal(writes.length,2,'Reopening recovers saved state without replaying a write');
 assert.equal(recommendationWrites.length,1,'Changing the assessment policy leaves the saved recommendation threshold in place');
 assert.equal((view.getByRole('combobox') as HTMLSelectElement).value,'POST');
 await act(async()=>undefined);
}finally{cleanup();globalThis.fetch=original;setLanguage('en');}

it('settings reads follow dialog opens and retain in-flight reads and edits during credential renewal', async()=>{
 const initial={auth:{token:'settings-start',user:{username:'settings-fixture',roles:['admin']}},
   license:{snapshot:{install_id:'install',environment_id:'env',runtime_lease:{user_id:'user',tenant_id:'tenant'}}}};
 const store=configureStore({reducer:(state=initial,action:{type:string;token?:string})=>
   action.type==='renew'&&action.token?{...state,auth:{...state.auth,token:action.token}}:state});
 const policyPath='/ai/assessment-policy',recommendationPath='/copilot/recommendation-settings';
 const settingsReads:Array<{path:string;token:string|null;signal:AbortSignal;finish:()=>void}>=[];
 const settingsWrites:Array<{path:string;token:string|null;body:unknown}>=[];
 const json=(value:unknown)=>new Response(JSON.stringify(value));
 globalThis.fetch=async(input,init)=>{
  const url=new URL(String(input),'http://localhost');
  const path=[policyPath,recommendationPath].find(endpoint=>url.pathname.endsWith(endpoint));
  if(path){
   const token=new Headers(init?.headers).get('Authorization');
   if(init?.method==='POST'){
    const body=JSON.parse(String(init.body));
    settingsWrites.push({path,token,body});
    return json({minimumRewardRisk:body.minimumRewardRisk,revision:1});
   }
   const response=path===policyPath?{mode:'ADVISORY',assets:[],timeoutSeconds:20,ttlSeconds:60,revision:0}
     :{minimumRewardRisk:'2',revision:0};
   return new Promise(resolve=>settingsReads.push({path,token,signal:init!.signal!,finish:()=>resolve(json(response))}));
  }
  if(url.pathname.endsWith('/sessions/resolve'))return json({id:'settings-session',cursor:0,authorized:true,canAdopt:false});
  if(url.pathname.endsWith('/sessions')||url.pathname.endsWith('/messages'))return json({items:[],nextCursor:null});
  if(url.pathname.endsWith('/events'))return new Response(new ReadableStream({
   start(controller){init?.signal?.addEventListener('abort',()=>controller.close(),{once:true});},
  }));
  assert.fail('Unexpected URL '+url.pathname);
 };
 try{
  const view=render(<Provider store={store}><CopilotConversation scope={{domain:'chart',instrument:'MNQ'}} embedded/></Provider>);
  await waitFor(()=>assert(!(view.getByLabelText('Question') as HTMLTextAreaElement).disabled));
  assert.equal(settingsReads.length,0,'closed settings do not load either endpoint');
  const settingsButton=view.getByRole('button',{name:'Trading assistance settings'});
  fireEvent.click(settingsButton);
  assert.deepEqual(settingsReads.map(read=>read.path),[policyPath,recommendationPath]);
  await act(async()=>{store.dispatch({type:'renew',token:'settings-read-renewed'});});
  assert.equal(settingsReads.length,2,'credential rotation while settings are open must not repeat its reads');
  assert(settingsReads.every(read=>!read.signal.aborted),'credential rotation must preserve in-flight settings reads');
  await act(async()=>{settingsReads.forEach(read=>read.finish());});
  const ratio=view.getByRole('spinbutton',{name:'Minimum gross reward/risk'}) as HTMLInputElement;
  fireEvent.change(ratio,{target:{value:'1.4'}});
  await act(async()=>{store.dispatch({type:'renew',token:'settings-save-renewed'});});
  assert.equal(ratio.value,'1.4','credential rotation must preserve unsaved settings');
  assert.equal(settingsReads.length,2);
  await act(async()=>{fireEvent.click(view.getByRole('button',{name:'Save'}));});
  assert(!view.queryByRole('dialog',{name:'Trading assistance settings'}),'a successful save closes settings');
  assert.deepEqual(settingsWrites,[{path:recommendationPath,token:'Bearer settings-save-renewed',
    body:{minimumRewardRisk:'1.4',expectedRevision:0}}]);
  fireEvent.click(settingsButton);
  assert.deepEqual(settingsReads.slice(2).map(read=>[read.path,read.token]),[
    [policyPath,'Bearer settings-save-renewed'],[recommendationPath,'Bearer settings-save-renewed'],
  ]);
  const settings=within(view.getByRole('dialog',{name:'Trading assistance settings'}));
  fireEvent.click(settings.getByRole('button',{name:'Close'}));
  assert(settingsReads.slice(2).every(read=>read.signal.aborted),'closing settings cancels its in-flight reads');
  await act(async()=>{settingsReads.slice(2).forEach(read=>read.finish());});
  assert.equal(settingsReads.length,4,'late reads after closing must not start a new request');
 }finally{cleanup();clearSessionCaches();globalThis.fetch=original;}
});

it('keeps the four automation settings in one dialog and saves an inactive task', async () => {
  const response = (body: unknown) => new Response(JSON.stringify(body));
  const account = {accountId: 'fixture-paper', environment: 'PAPER'};
  let task: Record<string, unknown> | undefined;
  const payloads: Record<string, unknown>[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname.endsWith('/automation/tasks')) {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        payloads.push(body);
        task = {...account, id: 'task-1', revision: 1, enabled: false, config: body.config};
        return response(task);
      }
      return response({items: task ? [task] : [], account});
    }
    if (url.pathname.endsWith('/recommendation-settings')) return response(recommendation);
    return response(value);
  };
  setLanguage('zh');
  try {
    const view = render(<AssessmentSettings open onClose={() => undefined}
      getToken={getToken} ownerKey="automation-fixture" allowAutomation/>);
    fireEvent.click(view.getByRole('button', {name: '自动交易'}));
    const modal = within(view.getByRole('dialog'));
    assert.equal((modal.getByLabelText('交易标的') as HTMLInputElement).value, 'MNQ');
    assert.equal((modal.getByLabelText('K 线周期') as HTMLSelectElement).value, '5m');
    fireEvent.change(modal.getByLabelText('开始时间'), {target: {value: '09:30'}});
    fireEvent.change(modal.getByLabelText('结束时间'), {target: {value: '16:00'}});
    fireEvent.change(modal.getByLabelText('最长复评间隔（分钟）'), {target: {value: '30'}});
    const save = modal.getByRole('button', {name: '保存'}) as HTMLButtonElement;
    await waitFor(() => assert(!save.disabled));
    fireEvent.click(save);
    await waitFor(() => assert.equal(payloads.length, 1));
    const stored = payloads[0].config as Record<string, unknown>;
    assert.equal(stored.interval, 30);
    assert.equal(stored.start, '09:30');
    assert.equal(stored.end, '16:00');
    await waitFor(() => assert(modal.getByRole('button', {name: '启用已保存任务'})));
  } finally {
    cleanup();
    globalThis.fetch = original;
    setLanguage('en');
  }
});
