import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import CombinationReports from './CombinationReports';
import type {Combination} from './reportsApi';

const assert=(value:unknown,message:string)=>{if(!value)throw new Error(message);};
const originalFetch=globalThis.fetch;
let writes=0,receiptReads=0,requestId='';
const item={comboId:'existing-combo',screenerName:'Small Cap',strategyName:'Existing strategy',versionLabel:'v1',
  revision:1831,autoUpdate:false,autoUpdateAvailable:true,lifetimeBacktestDays:0,completeDays:0,targetDays:0,
  tradeCount:0,dataState:'NEW',currency:'USD',netRealizedPnl:null,days:[]} as unknown as Combination;
globalThis.fetch=async(input,init)=>{
  const url=String(input);
  if(init?.method==='POST'){
    writes++;requestId=JSON.parse(String(init.body)).requestId;
    return new Response(JSON.stringify({detail:{code:'STRATEGY_SPEC_UPSTREAM_TIMEOUT',outcome:'UNKNOWN'}}),{status:503});
  }
  if(url.includes('/calculations/')){
    receiptReads++;
    assert(url.endsWith(requestId),'Receipt recovery uses original idempotency identity');
    return new Response(JSON.stringify({state:'COMMITTED',result:{comboId:item.comboId,reused:true,eligibleDays:1,skipped:[],jobs:[]}}));
  }
  if(url.includes('/days?'))return new Response(JSON.stringify({items:[],page:1,pageSize:10,total:0}));
  return new Response(JSON.stringify({items:[item]}));
};
try {
  const view=render(<CombinationReports token="test-token"/>);
  await waitFor(()=>assert(view.queryByText('Small Cap'),'List loaded'));
  fireEvent.click(view.getByRole('button',{name:'查看报告'}));
  fireEvent.click(view.getByRole('button',{name:'计算 / 更新历史'}));
  await waitFor(()=>assert(view.queryByRole('dialog',{name:'历史计算失败'}),'Timeout is visible with unknown result'));
  fireEvent.click(view.getByRole('button',{name:'返回报告'}));
  fireEvent.click(view.getByRole('button',{name:'计算 / 更新历史'}));
  await waitFor(()=>assert(receiptReads===1,'Explicit retry checks the durable receipt'));
  await waitFor(()=>assert(!(view.getByRole('button',{name:'计算 / 更新历史'}) as HTMLButtonElement).disabled,'Recovered receipt releases busy state'));
  assert(writes===1,'Committed timed-out calculation is recovered without a second POST');
  assert(!view.queryByRole('dialog',{name:'历史计算失败'}),'Successful recovery clears the timeout error');
} finally {cleanup();globalThis.fetch=originalFetch;}
