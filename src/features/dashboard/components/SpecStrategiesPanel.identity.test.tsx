import assert from 'node:assert/strict';
import {useCallback,useState} from 'react';
import StrategyInspector from '@features/workbench/StrategyInspector';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {MemoryRouter} from 'react-router-dom';
import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {today} from '@features/reports/period';
import SpecStrategiesPanel, {type SpecStrategyCardView} from './SpecStrategiesPanel';
class Socket extends EventTarget {static OPEN=1;static CONNECTING=0;readyState=1;send(){}close(){this.readyState=3;}}
const oldFetch=globalThis.fetch,oldSocket=globalThis.WebSocket;
const store=configureStore({reducer:()=>({auth:{token:'test'},license:{snapshot:null}})});
const longSymbol='VERY-LONG-SYMBOL-FOR-NARROW-LAYOUT';
const longVersion='v2026.11.12-long-strategy-version';
const deployments=[
 {deploymentId:44,packageId:1,versionId:4,versionLabel:'v4',assignedSymbol:'MNQ',packageName:'Alpha',status:'running',subscriptionBindings:[{symbol:'QQQ',timeframe:'15m'},{symbol:'MNQ',timeframe:'1m'},{symbol:'MNQ',timeframe:'5m'}]},
 {deploymentId:45,packageId:2,versionId:9,versionLabel:'',assignedSymbol:'QQQ',packageName:'Beta',status:'running',subscriptionBindings:[{symbol:'QQQ',stream:'bars'}]},
 {deploymentId:46,packageId:3,versionId:10,versionLabel:longVersion,assignedSymbol:longSymbol,packageName:'Gamma',status:'running',subscriptionBindings:[{symbol:longSymbol,timeframe:'5m'}]},
];
function LinkedWorkspace(){
 const [id,setId]=useState(44);
 const select=useCallback((item:SpecStrategyCardView)=>setId(item.deployment.deploymentId),[]);
 const [selected,setSelected]=useState<SpecStrategyCardView|null>(null);
 return <><SpecStrategiesPanel compact selectedId={id} onSelectionUpdated={setSelected} onSelect={select}/><StrategyInspector strategy={selected} positions={[]} orders={[]} onOpenDetail={()=>undefined}/></>;
}
try{
 globalThis.WebSocket=Socket as unknown as typeof WebSocket;
 globalThis.fetch=async input=>new Response(JSON.stringify(String(input).includes('/specs/deployments')?{items:deployments}:{tradingDate:today(),items:[]}));
 for(const lang of ['en','zh'] as const){
  await setLanguage(lang);
  const view=render(<Provider store={store}><MemoryRouter><LinkedWorkspace/></MemoryRouter></Provider>);
  const identities=()=>Array.from(view.container.querySelectorAll('[data-strategy-identity]'));
  await waitFor(()=>assert.equal(identities().filter(el=>el.textContent==='MNQ · 1m / 5m · #44 · v4').length,2));
  assert(!identities().some(el=>el.textContent?.includes('15m')));
  fireEvent.click(view.getByTitle('Beta'));
  await waitFor(()=>assert.equal(identities().filter(el=>el.getAttribute('data-strategy-identity')==='45').length,2));
  const beta=identities().filter(el=>el.getAttribute('data-strategy-identity')==='45');
  assert(beta.every(el=>el.textContent==='QQQ · — · #45 · —'));
  fireEvent.click(view.getByTitle('Gamma'));
  await waitFor(()=>assert.equal(identities().filter(el=>el.getAttribute('data-strategy-identity')==='46').length,2));
  const expected=`${longSymbol} · 5m · #46 · ${longVersion}`;
  assert(identities().filter(el=>el.getAttribute('data-strategy-identity')==='46').every(el=>el.textContent===expected&&el.getAttribute('title')===expected));
  cleanup();
  for(const mode of [{table:true},{}]) {
   const listing=render(<Provider store={store}><MemoryRouter><SpecStrategiesPanel {...mode}/></MemoryRouter></Provider>);
   await waitFor(()=>assert(listing.getByTitle('MNQ · 1m / 5m · #44 · v4')));
   assert(listing.getByTitle('QQQ · — · #45 · —'));
   assert(listing.getByTitle(expected));
   cleanup();
  }
 }
}finally{cleanup();globalThis.fetch=oldFetch;globalThis.WebSocket=oldSocket;}
