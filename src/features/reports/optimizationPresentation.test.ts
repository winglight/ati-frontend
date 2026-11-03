import {optimizationEvent,optimizationEventReason,optimizationNativeState,optimizationQuality,optimizationReason} from './optimizationPresentation';
const equal=(actual:unknown,expected:unknown,label:string):void=>{if(actual!==expected)throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);};
for(const [zh,market,unknown] of [[true,'行情数据暂不可用。','原因详情暂不可用，请稍后核对。'],[false,'Market data is unavailable.','Reason details are unavailable. Check again later.']] as const){
  equal(optimizationReason('MARKET_DATA_UNAVAILABLE',zh),market,'known reason');
  equal(optimizationReason('private-ID-123',zh),unknown,'unknown reason');
  equal(optimizationEventReason({opaque:'private'},{code:'MARKET_DATA_UNAVAILABLE'},zh),market,'second source reason');
  equal(optimizationEventReason({code:'private-ID-123'},{code:'private-hash'},zh),unknown,'both unknown');
  equal(optimizationEvent('private-ID-123',zh),zh?'研究记录':'Research event','unknown event');
  equal(optimizationNativeState('FAILED',zh),zh?'失败':'Failed','failed study');
  equal(optimizationNativeState('PLANNED',zh),zh?'已规划':'Planned','planned study');
  equal(optimizationNativeState('FROZEN',zh),zh?'已冻结':'Frozen','frozen study');
  equal(optimizationNativeState('QUALIFIED',zh),zh?'已达标':'Qualified','qualified study');
  equal(optimizationNativeState('WAITING',zh),zh?'等待中':'Waiting','waiting study');
  equal(optimizationNativeState('private-ID-123',zh),zh?'状态待核对':'Status unavailable','unknown study');
  equal(optimizationQuality('NOT_REQUESTED',zh),zh?'未请求':'Not requested','not requested');
  equal(optimizationQuality(undefined,zh),zh?'状态待核对':'Status unavailable','unknown quality');
}
console.log('Optimization presentation: bilingual allowlist, unknowns, and reason fallback passed');
