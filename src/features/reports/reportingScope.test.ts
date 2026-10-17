import assert from 'node:assert/strict';
import { reportMetricsAvailable } from './reportingScope';
import type { ReportingScope } from './reportsApi';
const scope: ReportingScope = {policy:'paper_matched_only', mode:'PAPER', hasMatchedTrades:true,
  matchedExecutionCount:1, excludedExecutionCount:2, excludedQuantity:'3', exclusions:[]};
assert.equal(reportMetricsAvailable({status:'PARTIAL',metricStatus:'AVAILABLE'},scope),true);
assert.equal(reportMetricsAvailable({status:'COMPLETE',metricStatus:'AVAILABLE'},scope),true);
assert.equal(reportMetricsAvailable({status:'EMPTY',metricStatus:'UNAVAILABLE'},{...scope,hasMatchedTrades:false}),false);
assert.equal(reportMetricsAvailable({status:'INCOMPLETE',metricStatus:'AVAILABLE'},scope),false);
assert.equal(reportMetricsAvailable({status:'PARTIAL'},scope),false);
assert.equal(reportMetricsAvailable({status:'PARTIAL',metricStatus:'AVAILABLE'}),false);
assert.equal(reportMetricsAvailable({status:'COMPLETE'}),true);
