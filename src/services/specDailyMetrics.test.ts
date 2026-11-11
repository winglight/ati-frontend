import assert from 'node:assert/strict';
import {dailyMetricsIssueCodes, fetchSpecDeploymentDailyMetrics} from './specApi';
assert.deepEqual(dailyMetricsIssueCodes({issues:[{code:'MISSING_OPENING_LOT'},{code:'MISSING_OPENING_LOT'},{code:'account-private-value'},{code:42},null]}),['MISSING_OPENING_LOT']);
assert.deepEqual(dailyMetricsIssueCodes(null),[]);
const originalFetch=globalThis.fetch;
try {
 globalThis.fetch=async()=>new Response(JSON.stringify({tradingDate:'2026-11-10',items:[{deploymentId:7,dailyPnl:null,dailyTrades:3,quality:{status:'INCOMPLETE',issues:[{code:'MISSING_OPENING_LOT',account:'not-for-display'}]}}]}));
 const [metrics]=await fetchSpecDeploymentDailyMetrics('synthetic', [7]);
 assert.equal(metrics.dailyPnl,null);assert.equal(metrics.dailyTrades,null);
 assert.deepEqual(metrics.qualityIssueCodes,['MISSING_OPENING_LOT']);
 assert(!JSON.stringify(metrics).includes('not-for-display'));
} finally {globalThis.fetch=originalFetch;}
