import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import CombinationReports from './CombinationReports';
import { newerCombination } from './combinationUpdates';
import type { Combination } from './reportsApi';
const assert=(value:unknown,message:string):void=>{if(!value)throw new Error(message);};
const originalFetch=globalThis.fetch;
const pending:Array<(response:Response)=>void>=[];
const row:Combination={comboId:'c',screenerId:'s',screenerName:'Listed',packageId:1,strategyName:'Frozen',versionLabel:'v6',autoUpdate:false,autoUpdateAvailable:true,revision:3,dataState:'COMPLETE',lifetimeBacktestDays:1,completeDays:1,targetDays:1,historyStart:null,targetDate:null,updatedAt:'2026-10-20T00:00:00Z',days:[],netRealizedPnl:'3',grossRealizedPnl:'3',fees:'0',tradeCount:0,winRate:null,currency:'USD',profitFactor:null};
const response=(items:Combination[])=>new Response(JSON.stringify({items}));
globalThis.fetch=async(input)=>String(input).includes('/days?')?new Response(JSON.stringify({items:[],page:1,pageSize:10,total:0})):new Promise<Response>(resolve=>pending.push(resolve));
try{
  const view=render(<CombinationReports token="test"/>);
  const pushed={...row,revision:4,netRealizedPnl:'4'};
  const newRow={...row,comboId:'new',screenerName:'Pushed after request',revision:1};
  view.rerender(<CombinationReports token="test" updates={[pushed,newRow]}/>);
  await act(async()=>pending[0](response([row])));
  await waitFor(()=>assert(view.queryByText('Listed'),'Initial response reconciled'));
  assert(view.queryByText('Pushed after request'),'Initial list race preserves newly pushed member');
  assert(view.container.textContent?.includes('4.00'),'Initial stale response does not regress latest pushed revision');
  fireEvent.click(view.getAllByRole('button',{name:'查看报告'})[0]);
  view.rerender(<CombinationReports token="test" refreshVersion={1} updates={[pushed,newRow]}/>);
  await act(async()=>pending[1](response([])));
  await waitFor(()=>assert(view.queryByText('尚未创建组合'),'Authoritative refresh removes absent old members'));
  assert(!view.queryByRole('dialog'),'Removed selected report closes');
  assert(!view.queryByText('Pushed after request'),'Old push cache cannot resurrect removed member');
  view.rerender(<CombinationReports token="test" refreshVersion={2}/>);
  const newer={...newRow,revision:2};
  view.rerender(<CombinationReports token="test" refreshVersion={2} updates={[newer]}/>);
  await act(async()=>pending[2](response([])));
  await waitFor(()=>assert(view.queryByText('Pushed after request'),'Push after explicit request survives missing old list snapshot'));
  assert(newerCombination(pushed,{...pushed,days:undefined})===pushed,'Equal revision never overwrites existing full detail with partial duplicate');
  cleanup();
  const remounted=render(<CombinationReports token="test" updates={[newer]}/>);
  await act(async()=>pending[3](response([])));
  await waitFor(()=>assert(remounted.queryByText('尚未创建组合'),'Cached pre-mount push cannot resurrect an absent member after authoritative initial read'));

}finally{cleanup();globalThis.fetch=originalFetch;}
console.log('Authoritative combination membership and initial/refresh push races passed');
