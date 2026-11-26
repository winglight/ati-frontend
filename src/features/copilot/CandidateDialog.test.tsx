import assert from 'node:assert/strict';
import {useState} from 'react';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {act,cleanup,fireEvent,render,waitFor,within} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {clearSessionCaches} from '@services/sessionCache';
import CandidateDialog from './CandidateDialog';
const originalFetch=globalThis.fetch;
const store=configureStore({reducer:()=>({auth:{token:'fixture-token'}})});
const writes:Array<{path:string;body:Record<string,unknown>}>=[];
let finish:((response:Response)=>void)|undefined;
let candidate={id:'synthetic-artifact',sessionId:'synthetic-session',version:1,currentVersion:1,versionHash:'a'.repeat(64),state:'valid_candidate',workflow:{name:'Synthetic strategy',nodes:[]} as Record<string,unknown>,adoptionEligible:true,attempts:[] as unknown[],versions:[{version:1,versionHash:'a'.repeat(64),state:'valid_candidate',requestId:'generation'}]};
globalThis.fetch=async(input,init)=>{
 const path=String(input);
 if(init?.method==='POST'){
  writes.push({path,body:JSON.parse(String(init.body))});
  if(path.endsWith('/versions'))return new Promise(resolve=>{finish=resolve;});
  if(path.endsWith('/adopt'))return new Response(JSON.stringify({id:'synthetic-adoption-turn'}),{status:202});
 }
 return new Response(JSON.stringify(candidate));
};
function Harness(){const [identity,setIdentity]=useState<string|null>(null);return <Provider store={store}><button onClick={()=>setIdentity('synthetic-artifact')}>Open candidate</button><CandidateDialog identity={identity} onClose={()=>setIdentity(null)} ownerKey="fixture-owner" authorized canAdopt pushRevision={0}/></Provider>;}
try{
 setLanguage('en');const view=render(<Harness/>),trigger=view.getByRole('button',{name:'Open candidate'});trigger.focus();fireEvent.click(trigger);
 await waitFor(()=>assert(view.getByLabelText('Workflow JSON')));
 fireEvent.click(view.getByText('Advanced workflow editing and diagnostics'));
 assert.equal((view.getByRole('button',{name:'Save new version'}) as HTMLButtonElement).disabled,true);
 const editor=view.getByLabelText('Workflow JSON');
 fireEvent.change(editor,{target:{value:JSON.stringify({name:'Synthetic edited strategy',nodes:[]})}});
 fireEvent.click(view.getByRole('button',{name:'Save new version'}));assert.equal(writes.length,1);assert.equal(writes[0].body.expectedVersion,1);
 fireEvent.keyDown(document,{key:'Escape'});assert.equal(view.queryByRole('dialog'),null);assert.equal(document.activeElement,trigger);
 candidate={...candidate,version:2,currentVersion:2,versionHash:'b'.repeat(64),workflow:{name:'Synthetic edited strategy',nodes:[]},versions:[{version:2,versionHash:'b'.repeat(64),state:'valid_candidate',requestId:String(writes[0].body.requestId)},...candidate.versions]};
 await act(async()=>{finish!(new Response(JSON.stringify({detail:{code:'COPILOT_UNAVAILABLE'}}),{status:503}));});
 fireEvent.click(trigger);
 await waitFor(()=>assert.equal((view.getByLabelText('Candidate version') as HTMLSelectElement).value,'2'));
 await waitFor(()=>assert(!(view.getByRole('button',{name:'Adopt into native strategy library'}) as HTMLButtonElement).disabled));
 assert.equal(writes.length,1,'History recovers a lost edit receipt without replaying the write');
 fireEvent.click(view.getByRole('button',{name:'Adopt into native strategy library'}));
 assert.equal(view.getAllByRole('dialog').length,2);fireEvent.keyDown(document,{key:'Escape'});
 assert.equal(view.getAllByRole('dialog').length,1);assert.equal(writes.length,1,'Dismissing confirmation never adopts');
 fireEvent.click(view.getByRole('button',{name:'Adopt into native strategy library'}));
 const confirmation=view.getAllByRole('dialog').find(dialog=>within(dialog).queryByRole('button',{name:'Confirm adoption'}))!;
 fireEvent.click(within(confirmation).getByRole('button',{name:'Confirm adoption'}));
 await waitFor(()=>assert(view.getByText(/Adoption accepted/)));
 assert.equal(writes.length,2);assert.equal(writes[1].body.version,2);assert.equal(writes[1].body.versionHash,'b'.repeat(64));
 assert.equal('normalizedSpec' in writes[1].body,false,'The server loads the saved candidate rather than trusting browser SPEC bytes');
 cleanup();
 candidate={...candidate,state:'invalid_candidate',adoptionEligible:false,
  workflow:{name:'Market bars only',nodes:[],metadata:{validationIssues:[{severity:'error',message:'Pending breakout lifecycle unavailable.'}]}},
  attempts:[{issues:[{severity:'error',message:'First attempt error'}]},{issues:[{severity:'error',code:'agent_workflow_not_publishable',message:'No trade_signal_batch'}]}]};
 const invalid=render(<Harness/>);
 fireEvent.click(invalid.getByRole('button',{name:'Open candidate'}));
 await waitFor(()=>assert(invalid.getByText('Strategy failed validation')));
 assert(invalid.getByText('Pending breakout lifecycle unavailable.'));
 assert(invalid.getByText('The workflow does not produce trading signals.'));
 assert.equal(invalid.queryByRole('button',{name:'Adopt into native strategy library'}),null);
 assert.equal(invalid.getByText('Advanced workflow editing and diagnostics').closest('details')?.open,false);
}finally{cleanup();clearSessionCaches();globalThis.fetch=originalFetch;}
