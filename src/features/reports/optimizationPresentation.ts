// Only known codes are translated. Unrecognized backend details may include
// internal identifiers or raw payloads and must not be rendered verbatim.
const reasons:Record<string,[string,string]>={
  BROKER_METADATA_UNAVAILABLE:['经纪商配置资料暂不可用。','Broker configuration data is unavailable.'],
  FORWARD_WARMUP_UNAVAILABLE:['前向验证所需的预热数据暂不可用。','Warm-up data for forward validation is unavailable.'],
  FORWARD_FEED_UNAVAILABLE:['前向验证的行情数据源暂不可用。','The market data feed for forward validation is unavailable.'],
  MARKET_DATA_UNAVAILABLE:['行情数据暂不可用。','Market data is unavailable.'],
  NATIVE_STUDY_REQUIRED:['需要先关联研究记录。','A linked research record is required.'],
  STUDY_BASELINE_DOES_NOT_MATCH_EFFECTIVE_DEPLOYMENT:['研究原版与当前部署配置不一致。','The research baseline does not match the current deployment.'],
};
export function optimizationReason(value:unknown,zh:boolean):string {
  return typeof value==='string'&&Object.prototype.hasOwnProperty.call(reasons,value)?reasons[value][zh?0:1]:zh?'原因详情暂不可用，请稍后核对。':'Reason details are unavailable. Check again later.';
}
const events:Record<string,[string,string]>={
  commit_assessment:['评估已记录','Assessment recorded'],commit_plan:['计划已记录','Plan recorded'],
  bind_study:['研究已关联','Research linked'],operation_failed:['操作未完成','Action did not complete'],
  operation_aborted:['操作已取消','Action cancelled'],decision:['决策已记录','Decision recorded'],
  compare:['对照记录','Comparison event'],start_forward:['前向验证记录','Forward validation event'],
  stop_forward:['前向停止记录','Forward stop event'],apply_configuration:['配置应用记录','Configuration application event'],
};
export function optimizationEvent(value:string,zh:boolean):string {
  return Object.prototype.hasOwnProperty.call(events,value)?events[value][zh?0:1]:zh?'研究记录':'Research event';
}
export function optimizationEventReason(result:unknown,details:unknown,zh:boolean):string {
  for(const value of [result,details]){
    if(!value||typeof value!=='object'||Array.isArray(value))continue;
    const code=(value as Record<string,unknown>).code;
    if(typeof code==='string'&&Object.prototype.hasOwnProperty.call(reasons,code))return optimizationReason(code,zh);
  }
  return optimizationReason(undefined,zh);
}
const nativeStates:Record<string,[string,string]>={
  RUNNING:['运行中','Running'],PENDING:['等待中','Pending'],QUEUED:['等待中','Queued'],
  PLANNED:['已规划','Planned'],FROZEN:['已冻结','Frozen'],QUALIFIED:['已达标','Qualified'],WAITING:['等待中','Waiting'],
  COMPLETED:['已完成','Completed'],FAILED:['失败','Failed'],CANCELLED:['已取消','Cancelled'],
  STOPPED:['已停止','Stopped'],PAUSED:['已暂停','Paused'],
};
export function optimizationNativeState(value:unknown,zh:boolean):string {
  return typeof value==='string'&&Object.prototype.hasOwnProperty.call(nativeStates,value)?nativeStates[value][zh?0:1]:zh?'状态待核对':'Status unavailable';
}

export function optimizationQuality(value:unknown,zh:boolean):string {
  if(value==='COMPLETE')return zh?'完整':'Complete';
  if(value==='INCOMPLETE')return zh?'不完整':'Incomplete';
  if(value==='NOT_REQUESTED')return zh?'未请求':'Not requested';
  return zh?'状态待核对':'Status unavailable';
}
