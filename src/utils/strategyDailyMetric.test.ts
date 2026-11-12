import assert from 'node:assert/strict';
import {today} from '../features/reports/period';
import {todayRealizedPnl} from './strategyDailyMetric';
const metric={deploymentId:4,tradingDate:today(),dailyPnl:-12};
assert.equal(todayRealizedPnl(metric,4),-12);
for(const bad of [null,{...metric,deploymentId:5},{...metric,tradingDate:'2000-01-01'},{...metric,tradingDate:null},{...metric,dailyPnl:null},{...metric,dailyPnl:NaN},{...metric,dailyPnl:Infinity}]) assert.equal(todayRealizedPnl(bad,4),null);
assert.equal(todayRealizedPnl({...metric,dailyPnl:0},4),0);
