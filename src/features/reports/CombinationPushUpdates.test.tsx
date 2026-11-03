import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import CombinationReports from './CombinationReports';
import { combinationFromEvent, mergeCombination } from './combinationUpdates';
import type { Combination } from './reportsApi';
const assert=(value:unknown,message:string):void=>{if(!value)throw new Error(message);};
const originalFetch=globalThis.fetch;
const originalLanguage=i18n.language;
const combination:Combination={comboId:'c',screenerId:'s',screenerName:'Momentum',packageId:1,strategyName:'Frozen',versionLabel:'v6',autoUpdate:false,autoUpdateAvailable:true,revision:3,dataState:'NEW',lifetimeBacktestDays:0,completeDays:0,targetDays:0,historyStart:null,targetDate:null,updatedAt:'2026-10-20T00:00:00Z',days:[],netRealizedPnl:null,grossRealizedPnl:null,fees:null,tradeCount:0,winRate:null,currency:'USD',profitFactor:null};
let reads=0,writes=0,detailReads=0;
let latest=combination;
let finish:((response:Response)=>void)|undefined;
globalThis.fetch=async(input,init)=>{
  if(String(input).includes('/days?')){detailReads++;return new Response(JSON.stringify({items:latest.days??[],page:1,pageSize:10,total:latest.days?.length??0}));}
  if(init?.method==='POST'){writes++;return new Promise<Response>(resolve=>{finish=resolve;});}
  reads++;return new Response(JSON.stringify({items:[combination]}));
};
try{
  await i18n.changeLanguage('en');
  const view=render(<CombinationReports token="test"/>);
  await waitFor(()=>assert(view.queryByText('Momentum'),'Initial list loaded'));
  fireEvent.click(view.getByRole('button',{name:'View report'}));
  fireEvent.click(view.getByRole('button',{name:'Calculate / Update history'}));
  fireEvent.click(view.getByRole('button',{name:'Checking data…'}));
  assert(writes===1,'Double click makes only one business request');
  const updated={...combination,revision:4,dataState:'COMPLETE',netRealizedPnl:'12.5',lifetimeBacktestDays:1,completeDays:1,targetDays:1,days:[{date:'2026-10-30',state:'COMPLETE',reason:null,selectedCount:3,tradeCount:1,netRealizedPnl:'12.5',scanCoverage:{complete:false,archivedScans:1,partialScans:0,missingScans:0,unknownRows:10}}]};
  latest=updated;
  await act(async()=>finish?.(new Response(JSON.stringify({comboId:'c',eligibleDays:1,skipped:[{sessionDate:'2026-10-16',reason:'REPORT_SCAN_ARCHIVE_UNAVAILABLE'}],jobs:[],reused:false,combination:updated}))));
  assert(reads===1,'Calculate response updates summary without a follow-up list GET');
  await waitFor(()=>assert(view.getByRole('dialog').textContent?.includes('2026-10-30'),'Calculation refreshes the open backend page'));
  assert(view.queryByText(/Historical screener candidates are unavailable./) ,'Skip reason is translated');
  assert(!view.getByRole('dialog').textContent?.includes('REPORT_SCAN_ARCHIVE_UNAVAILABLE'),'No raw reason key');
  assert(!/[\u3400-\u9fff]/.test(view.getByRole('dialog').textContent??''),'English dialog contains no hardcoded Chinese labels');
  assert(!/补充字段|enrichment/i.test(view.getByRole('dialog').textContent??''),'Optional fields are not reported as PnL errors');
  const beforePushReads=detailReads;
  let updates:Combination[]=[];
  for(let revision=5;revision<=104;revision++){
    const event={type:'event',event:'strategy_spec.reports',payload:{reportType:'combination',reportId:'c',combination:{...updated,revision,netRealizedPnl:String(revision)}}};
    const pushed=combinationFromEvent(event);assert(pushed,'Snapshot envelope accepted');
    updates=mergeCombination(updates,pushed!);
    view.rerender(<CombinationReports token="test" updates={updates}/>);
  }
  await waitFor(()=>assert(detailReads===beforePushReads+1,'100 publications coalesce into one current-page read'));
  assert(reads===1,'100 day publications trigger no list requests');
  assert(view.getByRole('dialog').textContent?.includes('104.00'),'Latest pushed PnL shown');
  view.rerender(<CombinationReports token="test" updates={[updated]}/>);
  assert(view.getByRole('dialog').textContent?.includes('104.00'),'Stale command/event snapshot cannot overwrite newer results');
  for(const event of ['orders.fill','strategy_spec.metrics'])assert(combinationFromEvent({type:'event',event,payload:{}})===null,'Unrelated trading event ignored');
  assert(combinationFromEvent({type:'event',event:'strategy_spec.reports',payload:{reportType:'combination',reportId:'c'}})===null,'Legacy invalidation does not cause read storm');
  assert(combinationFromEvent({type:'event',event:'strategy_spec.reports',payload:{reportType:'combination',reportId:'other',combination:updated}})===null,'Mismatched report identity rejected');
  await act(async()=>{await i18n.changeLanguage('zh');});
  assert(view.queryByRole('button',{name:'计算 / 更新历史'}),'Open dialog reacts to language switch');
  assert(view.queryByText(/历史筛选候选数据不可用。/) ,'Reason reacts to language switch');
  const changedRevision={...updated,revision:105,days:[{date:'2026-10-30',state:'WAITING_DATA',reason:'REPORT_SCREENER_REVISION_CHANGED',netRealizedPnl:null}]};
  latest=changedRevision;
  view.rerender(<CombinationReports token="test" updates={[changedRevision]}/>);
  await waitFor(()=>assert(view.getByRole('dialog').textContent?.includes('候选来自不同的筛选器版本'),'Frozen-definition mismatch explained in Chinese'));
  assert(view.getByRole('dialog').textContent?.includes('数据待补'),'Changed definition is waiting for data, not failed or a zero result');
  await act(async()=>{await i18n.changeLanguage('en');});
  assert(view.getByRole('dialog').textContent?.includes('Candidates exist for a different screener revision; this combination retains its frozen definition.'),'Frozen-definition mismatch explained in English');
  assert(view.getByRole('dialog').textContent?.includes('The screener definition, published strategy version'),'Frozen screener mode is visible in report details');
  assert(!view.getByRole('dialog').textContent?.includes('REPORT_SCREENER_REVISION_CHANGED'),'No raw revision mismatch key');
  assert(reads===1,'Locale change triggers no request');
  const second={...updated,comboId:'other',revision:2};
  const batched=mergeCombination(mergeCombination([],updated),second);
  assert(batched.length===2,'Batched events for different combinations retain both snapshots');
  assert(mergeCombination(batched,{...updated,revision:1})[0].revision===4,'Stale batch event preserves durable revision');
}finally{cleanup();globalThis.fetch=originalFetch;await i18n.changeLanguage(originalLanguage);}
console.log('Combination push, single request, stale revision and bilingual regressions passed');
