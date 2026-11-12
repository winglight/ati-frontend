import assert from 'node:assert/strict';
import {act,cleanup,render} from '@testing-library/react';
import {setLanguage} from '@i18n';
import {today} from '@features/reports/period';
import type {SpecStrategyCardView} from '@features/dashboard/components/SpecStrategiesPanel';
import StrategyInspector from './StrategyInspector';
const base={deployment:{deploymentId:1,status:'running',runtimeState:{},subscriptionBindings:[]},displayName:'Strategy 1',symbol:'MNQ',dailyPnl:-12,tradingDate:today()} as unknown as SpecStrategyCardView;
const app=(strategy:SpecStrategyCardView)=><StrategyInspector strategy={strategy} positions={[]} orders={[]} onOpenDetail={()=>undefined}/>;
try {
 await setLanguage('en');
 const view=render(app(base));
 assert(view.getByText('Today’s net realized PnL'));assert(view.getByText('-12.00'));
 assert(view.getByText(/New York market day · includes fees/));
 for(const tradingDate of ['2000-01-01','2999-01-01',undefined]) {view.rerender(app({...base,tradingDate}));assert.equal(view.queryByText('-12.00'),null);assert(view.getByRole('status'));}
 view.rerender(app({...base,deployment:{...base.deployment,deploymentId:2},displayName:'Strategy 2',dailyPnl:null}));
 assert.equal(view.queryByText('-12.00'),null);
 view.rerender(app({...base,dailyPnl:80}));assert(view.getByText('+80.00'));
 await act(async()=>{await setLanguage('zh');});assert(view.getByText('今日净已实现盈亏'));
} finally {cleanup();}
