// Only known codes are translated. Unrecognized backend details may include
// internal identifiers or raw payloads and must not be rendered verbatim.
const reasons:Record<string,[string,string]>={
  BROKER_METADATA_UNAVAILABLE:['经纪商配置资料暂不可用。','Broker configuration data is unavailable.'],
  FORWARD_WARMUP_UNAVAILABLE:['前向验证所需的预热数据暂不可用。','Warm-up data for forward validation is unavailable.'],
  FORWARD_FEED_UNAVAILABLE:['前向验证的行情数据源暂不可用。','The market data feed for forward validation is unavailable.'],
  CLOSED_SESSION_FEED_INCOMPLETE:['交易时段结束后，行情数据仍不完整。','Market data remained incomplete after the trading session closed.'],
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

// Only documented optimization API codes receive a specific diagnosis.
const requestReasons:Record<string,[string,string]>={
  cloud_binding_required:['需要绑定 Cloud 账号以核验会员。','Bind a Cloud account to verify membership.'],
  cloud_membership_expired:['Cloud 会员已过期或无效。','Cloud membership has expired or is invalid.'],
  cloud_subscription_upgrade_required:['当前会员套餐不包含此功能。','This feature is not included in the current membership plan.'],
  ASSESSMENT_PREVIEW_EXPIRED:['评估预览已过期，请重新预览。','The assessment preview expired. Preview again.'],
  ASSESSMENT_PREVIEW_MISMATCH:['评估预览不一致，请重新核对。','The assessment preview does not match. Check it again.'],
  SAME_CONDITION_COMPARISON_REQUIRED:['需要先完成同条件对照。','A like-for-like comparison must be completed first.'],
  NEW_MARKET_FORWARD_GATE_REQUIRED:['需要先通过新行情前向验证。','Forward validation on new market data must pass first.'],
  APPLY_PREVIEW_EXPIRED_OR_CHANGED:['应用预览已过期或发生变化，请重新预览。','The application preview expired or changed. Preview again.'],
  OPERATION_CONFLICT:['记录版本已变更，请核对最新状态。','The record revision changed. Check the latest state.'],
  IDEMPOTENCY_KEY_CONFLICT:['请求标识冲突，请核对原有操作状态。','The request identifier conflicts. Check the original action status.'],
  OPTIMIZATION_NOT_FOUND:['优化任务不存在或已不可用。','The optimization task was not found or is unavailable.'],
  STRATEGY_NOT_FOUND:['策略不存在或已不可用。','The strategy was not found or is unavailable.'],
  DEPLOYMENT_NOT_FOUND:['目标部署不存在或已不可用。','The target deployment was not found or is unavailable.'],
  REPORT_OPTIMIZATION_UNAVAILABLE:['策略优化服务暂不可用。','The optimization service is unavailable.'],
  BROKER_METADATA_UNAVAILABLE:reasons.BROKER_METADATA_UNAVAILABLE,
  FORWARD_WARMUP_UNAVAILABLE:reasons.FORWARD_WARMUP_UNAVAILABLE,
  FORWARD_FEED_UNAVAILABLE:reasons.FORWARD_FEED_UNAVAILABLE,
  MARKET_DATA_UNAVAILABLE:reasons.MARKET_DATA_UNAVAILABLE,
  NATIVE_STUDY_REQUIRED:reasons.NATIVE_STUDY_REQUIRED,
  STUDY_BASELINE_DOES_NOT_MATCH_EFFECTIVE_DEPLOYMENT:reasons.STUDY_BASELINE_DOES_NOT_MATCH_EFFECTIVE_DEPLOYMENT,
};
export function optimizationRequestReason(code:string|undefined,zh:boolean):string|null {
  return code&&Object.prototype.hasOwnProperty.call(requestReasons,code)?requestReasons[code][zh?0:1]:null;
}
