import assert from 'node:assert/strict';
import { specPerformanceHint } from './specPerformanceHint';
assert.equal(specPerformanceHint(null, true), undefined);
assert.equal(specPerformanceHint({quality:{status:'COMPLETE'}}, true), undefined);
assert.match(specPerformanceHint({quality:{status:'INCOMPLETE'}},true)!, /incomplete/);
assert.match(specPerformanceHint({reportingScope:{policy:'paper_matched_only',hasMatchedTrades:false}},true)!, /No matched closed/);
assert.match(specPerformanceHint({quality:{status:'PARTIAL'},reportingScope:{policy:'paper_matched_only',hasMatchedTrades:true}},false)!, /不含未配对/);
