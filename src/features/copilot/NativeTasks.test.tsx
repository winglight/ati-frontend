import assert from 'node:assert/strict';
import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import NativeTasks from './NativeTasks';
import type {NativeReceipt} from './nativeAgent';
const calls:Array<{method:string;params:Record<string,unknown>}>=[];
const job={id:'declared-agent-task',title:'Fixture task',text:'Harmless fixture instructions',nextRunAt:Date.now()/1000+3600,intervalSeconds:null,enabled:false,version:1,state:'paused',runs:[]};
const execute=async(method:string,params:Record<string,unknown>={})=>{calls.push({method,params});return {state:'completed',result:method==='task.list'?{items:[job]}:job,session:{id:'fixture',nativeSessionId:'fixture',provider:'codex',deviceKey:'fixture',writerEpoch:1,writerOwned:true}} as NativeReceipt;};
try {
 setLanguage('en');const view=render(<NativeTasks open onClose={()=>undefined} execute={execute} ensureSession={async()=>true} allowed pending={false} sequence={0}/>);
 await waitFor(()=>assert(view.getByText('Fixture task')));
 fireEvent.click(view.getByRole('button',{name:'Create task'}));
 fireEvent.change(view.getByLabelText('Agent instructions'),{target:{value:'Return a harmless message. No tools or trading.'}});
 fireEvent.click(view.getByRole('button',{name:'Save'}));
 await waitFor(()=>assert(calls.some(call=>call.method==='task.create')));
 const saved=calls.find(call=>call.method==='task.create')!;
 assert.equal(saved.params.enabled,undefined,'Saving never enables a schedule');
 assert.equal(saved.params.intervalSeconds,null);assert(Number(saved.params.nextRunAt)>Date.now()/1000);
 await waitFor(()=>assert(view.getByRole('button',{name:'Enable'})));
 fireEvent.click(view.getByRole('button',{name:'Enable'}));
 await waitFor(()=>assert(calls.some(call=>call.method==='task.update')));
 assert.deepEqual(calls.find(call=>call.method==='task.update')?.params,{taskId:job.id,expectedVersion:1,enabled:true});
 assert(calls.every(call=>!call.method.includes('strategy')));
} finally {cleanup();setLanguage('en');}
