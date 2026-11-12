import assert from 'node:assert/strict';
import {useState} from 'react';
import StrategyInspector from '@features/workbench/StrategyInspector';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {MemoryRouter} from 'react-router-dom';
import {cleanup,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {today} from '@features/reports/period';
import type {PositionItem} from '../types';
import type {StrategyPositionExitSummary} from '@services/riskApi';
import SpecStrategiesPanel, {type SpecStrategyCardView} from './SpecStrategiesPanel';

class Socket extends EventTarget {static OPEN=1;static CONNECTING=0;readyState=1;send(){}close(){this.readyState=3;}}
const oldFetch=globalThis.fetch,oldSocket=globalThis.WebSocket;
const store=configureStore({reducer:()=>({auth:{token:'test'},license:{snapshot:null}})});
const position={id:'MNQ',symbol:'MNQ',localSymbol:'MNQZ6',contractId:1,secType:'FUT',quantity:3,avgPrice:28000,markPrice:28050,multiplier:2,pnl:300} as PositionItem;
const owner={position_id:'lot1',owner_id:'spec-deployment:1',deployment_id:1,position_qty:1,avg_cost:28010,contract_id:1,local_symbol:'MNQZ6'} as StrategyPositionExitSummary;
const targets={'CONTRACT:1':{sl:null,tp:null,strategyPositions:[owner,{...owner,position_id:'lot2',owner_id:'spec-deployment:2',deployment_id:2,position_qty:2}]}};
try {
 globalThis.WebSocket=Socket as unknown as typeof WebSocket;
 globalThis.fetch=async input=>{
  const url=String(input);
  if(url.includes('/specs/deployments')) return new Response(JSON.stringify({items:[{deploymentId:1,packageId:1,versionId:1,packageName:'Owned strategy',status:'running',subscriptionBindings:[{symbol:'MNQ',timeframe:'5m'}]}]}));
  assert(url.includes('/orders/spec-daily-metrics'));
  return new Response(JSON.stringify({tradingDate:today(),items:[{deploymentId:1,dailyPnl:-12,dailyTrades:3}]}));
 };
 for(const language of (['en','zh'] as const)) for(const mode of [{compact:true},{table:true},{}]) {
  await setLanguage(language);
  let selected: SpecStrategyCardView | null = null;
  const capture = (value: SpecStrategyCardView | null) => {selected=value;};
  const view=render(<Provider store={store}><MemoryRouter><SpecStrategiesPanel selectedId={1} onSelectionUpdated={capture} {...mode} positions={[position]} exitTargets={targets}/></MemoryRouter></Provider>);
  await waitFor(()=>{assert.equal(selected?.dailyPnl,-12);assert.equal(selected?.tradingDate,today());});
  assert(view.getByText(mode.compact?'+80.00':'80.00'));
  assert.equal(view.queryByText('68.00'),null,'never add daily -12 to unrealized 80');
  assert.equal(view.queryByText('-12.00'),null,'daily realized is not the list metric');
  assert.equal(view.queryByText('300.00'),null,'account PnL is not strategy PnL');
  const label=language==='en'?'Unrealized PnL':'持仓浮盈亏';
  assert(mode.compact?view.getByTitle(label):view.getByText(label));
  cleanup();
 }
 await setLanguage('en');
 function LinkedWorkspace() {
  const [selected,setSelected]=useState<SpecStrategyCardView|null>(null);
  return <><SpecStrategiesPanel compact selectedId={1} onSelectionUpdated={setSelected} positions={[position]} exitTargets={targets}/><StrategyInspector strategy={selected} positions={[position]} orders={[]} onOpenDetail={()=>undefined}/></>;
 }
 const linked=render(<Provider store={store}><MemoryRouter><LinkedWorkspace/></MemoryRouter></Provider>);
 await waitFor(()=>assert(linked.getByRole('complementary',{name:'Current strategy summary'}).textContent?.includes('-12.00')));
 assert.equal(linked.getByTitle('Unrealized PnL').textContent,'+80.00','left and right independent metrics coexist');
 assert.equal(linked.queryByText('68.00'),null);
 cleanup();
 await setLanguage('en');
 const view=render(<Provider store={store}><MemoryRouter><SpecStrategiesPanel compact positions={[{...position,markPrice:null}]} exitTargets={targets}/></MemoryRouter></Provider>);
 await waitFor(()=>assert(view.getByTitle('Unrealized PnL')));
 assert.equal(view.getByTitle('Unrealized PnL').textContent,'—');
 assert.equal(view.queryByText('-12.00'),null);
} finally {cleanup();globalThis.fetch=oldFetch;globalThis.WebSocket=oldSocket;}
