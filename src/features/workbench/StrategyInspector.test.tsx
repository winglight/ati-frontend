import assert from 'node:assert/strict';
import {today} from '@features/reports/period';
import {cleanup, render} from '@testing-library/react';
import i18n from '@i18n';
import StrategyInspector from './StrategyInspector';
import type {SpecStrategyCardView} from '@features/dashboard/components/SpecStrategiesPanel';
import type {OrderItem, PositionItem} from '@features/dashboard/types';
const strategy = {tradingDate:today(),displayName:'Test strategy',symbol:'MNQ',dailyPnl:123.45,deployment:{deploymentId:7,status:'running',versionLabel:'v1',subscriptionBindings:[]}} as unknown as SpecStrategyCardView;
const position = {id:'flat',symbol:'MNQ',quantity:0} as PositionItem;
const orders = ['working','pending','filled','cancelled','inactive','rejected'].map((status,i)=>({id:String(i),deploymentId:7,status})) as OrderItem[];
try {
  await i18n.changeLanguage('en');
  const view = render(<StrategyInspector strategy={strategy} positions={[position]} orders={[...orders,{...orders[0],deploymentId:8}]} onOpenDetail={()=>{}}/>);
  const metric = (label:string) => view.getByText(label).parentElement?.querySelector('dd')?.textContent;
  assert.equal(metric('Today’s net realized PnL'),'+123.45');
  assert.equal(metric('Account positions in symbol'),'0','closed zero-quantity rows are not positions');
  assert.equal(metric('Active orders on page'),'3','includes filled, excludes cancelled/inactive/rejected and other deployments');
  assert.equal(view.queryByText('Working orders on page'),null);
  view.rerender(<StrategyInspector strategy={{...strategy,dailyPnl:null,qualityIssueCodes:['MISSING_OPENING_LOT']}} positions={[position,{...position,id:'short',quantity:-2},{...position,id:'invalid',quantity:NaN},{...position,id:'other',symbol:'MES',quantity:2}]} orders={[]} onOpenDetail={()=>{}}/>);
  assert.equal(metric('Account positions in symbol'),'1','short positions count, invalid and other-symbol rows do not');
  assert.equal(metric('Today’s net realized PnL'),'—');
  assert(view.getByRole('status').textContent?.includes('MISSING_OPENING_LOT'));
  view.rerender(<StrategyInspector strategy={{...strategy,dailyPnl:0}} positions={[]} orders={[]} onOpenDetail={()=>{}}/>);
  assert.equal(metric('Today’s net realized PnL'),'+0.00','a proven zero remains distinguishable from unknown');
  assert.equal(view.queryByRole('status'),null);
} finally {cleanup();}

