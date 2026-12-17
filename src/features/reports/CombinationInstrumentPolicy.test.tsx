import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18n from '@i18n';
import CombinationReports from './CombinationReports';
import type { Combination, CombinationDay } from './reportsApi';
import styles from './Reports.module.css';
const assert=(value:unknown,message:string):void=>{if(!value)throw new Error(message);};
const originalFetch=globalThis.fetch;
const originalLanguage=i18n.language;
let combination:Combination={comboId:'c',screenerId:'s',screenerName:'Momentum',packageId:1,strategyName:'Frozen',versionLabel:'v6',autoUpdate:false,autoUpdateAvailable:true,revision:3,dataState:'COMPLETE',lifetimeBacktestDays:1,completeDays:1,targetDays:1,historyStart:'2026-11-03',targetDate:'2026-11-03',updatedAt:'2026-11-04T00:00:00Z',netRealizedPnl:'1',grossRealizedPnl:'2',fees:'1',tradeCount:1,winRate:null,currency:'USD',profitFactor:null,instrumentSpecPolicy:'historical-only'};
const days: CombinationDay[] = [
  { date: '2026-11-05', state: 'WAITING_DATA', reason: 'REPORT_PORTFOLIO_PREVIOUS_DAY_PENDING' },
  { date: '2026-11-04', state: 'QUEUED', reason: 'REPORT_HISTORY_UNAVAILABLE', jobId: 'history-job' },
  { date: '2026-11-03', state: 'COMPLETE', reason: null, tradeCount: 1, netRealizedPnl: '1',
    instrumentReferences: [{ instrumentId: 'conid:1', symbol: 'SOXL', tickSize: .005,
      observedAt: '2026-11-04T04:00:00+00:00', source: 'broker-contract-details', historicalValidity: 'not-attested' }] },
];
let patches=0,calculations=0;
globalThis.fetch=async(input,init)=>{
  const path=new URL(String(input),'http://localhost').pathname;
  if(init?.method==='PATCH'){
    assert(path.endsWith('/instrument-policy'),'Only the instrument policy is configured');
    const body=JSON.parse(String(init.body));
    assert(body.instrumentSpecPolicy==='verified-current-fallback'&&body.expectedRevision===3,'Explicit policy and revision are submitted');
    patches++;combination={...combination,revision:4,instrumentSpecPolicy:body.instrumentSpecPolicy};
    return new Response(JSON.stringify(combination));
  }
  if(init?.method==='POST'){calculations++;throw new Error('Saving must never start computation');}
  if(path.endsWith('/days'))return new Response(JSON.stringify({items:days,page:1,pageSize:10,total:days.length}));
  return new Response(JSON.stringify({items:[combination]}));
};
try {
  await i18n.changeLanguage('en');
  const view=render(<CombinationReports token="test"/>);
  await waitFor(()=>assert(view.queryByText('Momentum'),'List loaded'));
  fireEvent.click(view.getByRole('button',{name:'View report'}));
  await waitFor(()=>assert(view.queryByText(/SOXL · replay-time broker reference/),'Reference source, query time and minimum increment are displayed'));
  const reference = view.getByText(/SOXL · replay-time broker reference/);
  assert(reference.previousElementSibling?.textContent === 'Complete' && !reference.classList.contains(styles.negative),
    'Broker evidence appears under the completed status without error styling');
  const waiting = view.getByText(/Waiting for an earlier session/);
  assert(waiting.previousElementSibling?.textContent === 'Waiting for data' && !waiting.classList.contains(styles.negative),
    'Capital carry information appears under the waiting status without error styling');
  const error = view.getByText('Historical market data is unavailable.');
  assert(error.classList.contains(styles.negative) && error.parentElement?.textContent?.includes('history-job'),
    'A data outage is red and stays with its job details even while queued for retry');
  const settings=view.getByRole('button',{name:'Contract specification settings'});
  settings.focus();fireEvent.click(settings);
  const select=view.getByRole('combobox',{name:'Specification source'});
  assert((select as HTMLSelectElement).value==='historical-only','Saved strict policy is the initial draft');
  fireEvent.change(select,{target:{value:'verified-current-fallback'}});
  fireEvent.click(view.getByRole('button',{name:'Save settings'}));
  await waitFor(()=>assert(patches===1&&view.queryAllByRole('combobox').length===0,'Settings saved and dialog closed'));
  assert(calculations===0,'Saving settings did not start calculation');
  assert(view.queryByText('Verified broker references when missing'),'Report shows saved reference policy');
  fireEvent.click(view.getByRole('button',{name:'Contract specification settings'}));
  fireEvent.keyDown(document,{key:'Escape'});
  await waitFor(()=>assert(view.queryAllByRole('combobox').length===0,'Escape closes settings'));
  assert(view.getAllByRole('dialog').length===1,'Report remains open after closing settings');
} finally {cleanup();globalThis.fetch=originalFetch;await i18n.changeLanguage(originalLanguage);}
