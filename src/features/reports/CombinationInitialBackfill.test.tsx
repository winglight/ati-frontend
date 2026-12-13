import { act,cleanup,fireEvent,render,waitFor } from '@testing-library/react';
import CombinationReports from './CombinationReports';
import type { Combination } from './reportsApi';
const assert=(value:unknown,message:string):void=>{if(!value)throw new Error(message);};
const originalFetch=globalThis.fetch;
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
let combination:Combination={comboId:'c',screenerId:'s',screenerName:'Momentum',packageId:1,strategyName:'Frozen',versionLabel:'v6',autoUpdate:false,autoUpdateAvailable:true,revision:3,dataState:'NEW',lifetimeBacktestDays:0,completeDays:0,targetDays:0,historyStart:null,targetDate:null,updatedAt:'2026-10-20T00:00:00Z',days:[],netRealizedPnl:null,grossRealizedPnl:null,fees:null,tradeCount:0,winRate:null,currency:'USD',profitFactor:null};
const pending:Array<{url:string;body:Record<string,unknown>;finish:(r:Response)=>void}>=[];
const receiptReads:string[]=[];
globalThis.fetch=async(input,init)=>{
  if (String(input).includes('/calculations/')) {
    receiptReads.push(String(input));
    return response({state:'UNKNOWN',result:null});
  }
  if (String(input).includes('/days?')) return new Response(JSON.stringify({items:combination.days??[],page:1,pageSize:10,total:combination.days?.length??0}));
  if(init?.method==='POST')return new Promise<Response>(finish=>pending.push({url:String(input),body:JSON.parse(String(init.body)),finish}));
  return response({items:[combination]});
};
const result={comboId:'c',eligibleDays:1,skipped:[{sessionDate:'2026-10-16',reason:'REPORT_SCAN_ARCHIVE_UNAVAILABLE'},{sessionDate:'2026-10-19',reason:'SCAN_PARTIAL'}],jobs:[{jobId:'actual-job',sessionDate:'2026-10-15',state:'QUEUED'}],historyStart:'2026-10-15',reused:false};
try{
  const view=render(<CombinationReports token="test"/>);
  await waitFor(()=>assert(view.queryByText('Momentum'),'Loads'));
  fireEvent.click(view.getByRole('button',{name:'查看报告'}));
  assert(!view.container.ownerDocument.querySelector('input[type="date"]'),'No date-range inputs');
  assert(!view.queryByRole('button',{name:'重新检查输入'}),'No per-day actions');
  const calculate=view.getByRole('button',{name:'计算 / 更新历史'});
  fireEvent.click(calculate);fireEvent.click(calculate);
  assert(pending.length===1,'One intent despite double click');
  assert(pending[0].url.endsWith('/combinations/c/calculate'),'Unified endpoint');
  assert(!('startDate' in pending[0].body)&&!('endDate' in pending[0].body),'Backend discovers dates');
  assert(pending[0].body.expectedRevision===3,'CAS revision included');
  await act(async()=>pending[0].finish(response({detail:'Temporary failure'},503)));
  assert(view.queryByRole('dialog',{name:'历史计算失败'}),'Error dialog');
  fireEvent.click(view.getByRole('button',{name:'返回报告'}));
  fireEvent.click(view.getByRole('button',{name:'计算 / 更新历史'}));
  await waitFor(()=>assert(pending.length===2,'An unknown durable receipt permits resubmission'));
  assert(receiptReads.length===1&&receiptReads[0].endsWith(String(pending[0].body.requestId)),'Transport retry checks its original receipt');
  assert(pending[1].body.requestId===pending[0].body.requestId,'Transport retry keeps idempotency identity');
  combination={...combination,revision:4,dataState:'PENDING',targetDays:1,historyStart:'2026-10-15',targetDate:'2026-10-15',days:[{date:'2026-10-15',state:'QUEUED',reason:null,jobId:'actual-job'}]};
  await act(async()=>pending[1].finish(response({...result,combination})));
  await waitFor(()=>assert(view.queryByText('actual-job'),'Shows actual authoritative job'));
  assert(view.queryByText(/本次可计算 1 日，跳过 2 日/),'Coverage feedback');
  fireEvent.click(view.getByText('查看跳过原因'));
  assert(view.queryByText(/2026-10-19 · 历史筛选记录不完整。/),'Partial evidence reason retained');
  assert(view.queryByText(/2026-10-16 · 历史筛选候选数据不可用。/),'Missing evidence reason retained');
  assert(!(view.getByRole('checkbox') as HTMLInputElement).checked,'Manual calculation preserves auto-update off');
  const again=view.getByRole('button',{name:'计算 / 更新历史'});
  await waitFor(()=>assert(!(again as HTMLButtonElement).disabled,'Unified action remains for existing history'));
  fireEvent.click(again);
  assert(pending[2].body.requestId!==pending[1].body.requestId,'New intent after accepted calculation');
  assert(pending[2].body.expectedRevision===4,'Uses refreshed revision');
  await act(async()=>pending[2].finish(response({...result,reused:true,combination})));
}finally{cleanup();globalThis.fetch=originalFetch;}
console.log('Unified automatic history calculation lifecycle passed');

