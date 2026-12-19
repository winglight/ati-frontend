import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import i18n from '@i18n';
import OptimizationLifecycle from './OptimizationLifecycle';
import type {OptimizationTask} from './reportsApi';

const assert=(value:unknown,message:string):void=>{if(!value)throw new Error(message);};
const equal=(actual:unknown,expected:unknown,message:string):void=>assert(JSON.stringify(actual)===JSON.stringify(expected),`${message}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
const evidence:OptimizationTask['evidence']={scope:{from:'2026-10-01',toExclusive:'2026-11-01'},ledger:{metrics:{netRealizedPnl:'7',grossRealizedPnl:'8',fees:'1',tradeCount:2,winRate:1,currency:'USD',profitFactor:null},quality:{status:'COMPLETE',issues:[]},ledgerRevision:'r'},specHash:null,latestVersionId:1,configurations:[{deploymentId:42,deploymentVersion:3,versionId:7}]};
const base:OptimizationTask={id:'task',name:'Strategy',packageId:1,revision:1,state:'STUDY_BOUND',kind:'TASK',evidenceHash:'e',previewHash:'p',createdAt:'2026-10-01',evidence,studyId:'study'};
const comparison:NonNullable<OptimizationTask['comparison']>={status:'COMPLETED',economicGate:'PASSED',actualNetPnl:'1',baselineNetPnl:'2',candidateNetPnl:'3',executionGap:'-1',candidateIncrement:'1',conditions:{market:'same'}};
const forward=(state:string):NonNullable<OptimizationTask['forward']>=>({state,protocol:{minimumSessions:1},sessions:[{date:'2026-10-01',state,observedBars:5,reason:'MARKET_DATA_UNAVAILABLE'}],verdict:{status:state,sessions:1,trades:2,netPnl:'3',maxDrawdown:'1'}});
const calls:Array<{name:string;body:Record<string,unknown>|undefined}>=[];
const command=async(task:OptimizationTask,name:string,body?:Record<string,unknown>)=>{calls.push({name,body});return task;};
const run=async(action:()=>Promise<void>)=>{await action();};
const reviews:string[]=[];
const onReview=(id:string)=>{reviews.push(id);};
const props={busy:false,command,run,onReview};
const change=async(lang:string)=>{await act(async()=>{await i18n.changeLanguage(lang);});};
const click=async(name:string)=>{await act(async()=>{fireEvent.click(screen.getByRole('button',{name}));});};
const enter=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const states:Array<[string,string,string]>=[['PASSED','通过','Passed'],['FAILED','未通过','Failed'],['INSUFFICIENT','证据不足','Insufficient evidence'],['RUNNING','运行中','Running'],['WAITING_SESSION','等待下个交易时段','Waiting for the next trading session'],['COMPLETED','已完成','Completed'],['STOPPED','已停止','Stopped'],['GAP','行情缺口','Market data gap'],['ERROR','错误','Error'],['ENGINE_CHANGED','引擎已变更','Engine changed'],['MISSED_BEFORE_PREPARATION','准备前已开市','Market opened before preparation'],['PRIVATE_ID_JSON','状态待核对','Status unavailable']];
const originalFetch=globalThis.fetch;
globalThis.fetch=async()=>{throw new Error('Unexpected network request');};
try {
  // Each known state appears in the forward heading, verdict, and session row in both languages.
  await change('zh');
  const view=render(<OptimizationLifecycle {...props} task={{...base,candidate:{candidateHash:'h',deploymentId:42},comparison,forward:forward('PASSED')}}/>);
  for(const [state,zh,en] of states){
    view.rerender(<OptimizationLifecycle {...props} task={{...base,candidate:{candidateHash:'h',deploymentId:42},comparison,forward:forward(state)}}/>);
    await change('zh'); assert(screen.getAllByText(zh,{exact:false}).length>=3,`Chinese state ${state}`);
    await change('en'); assert(screen.getAllByText(en,{exact:false}).length>=3,`English state ${state}`);
    assert(!document.body.textContent?.includes('PRIVATE_ID_JSON'),'Unknown state must not be exposed');
  }
  // A real session reason must be translated; unknown values must never echo private data.
  const withReason=(reason:string):OptimizationTask=>({...base,candidate:{candidateHash:'h',deploymentId:42},comparison,forward:{...forward('RUNNING'),sessions:[{date:'2026-10-01',state:'GAP',reason}]}});
  view.rerender(<OptimizationLifecycle {...props} task={withReason('CLOSED_SESSION_FEED_INCOMPLETE')}/>);
  await change('zh');
  assert(screen.getByText('交易时段结束后，行情数据仍不完整。'),'Chinese known session reason');
  assert(!document.body.textContent?.includes('CLOSED_SESSION_FEED_INCOMPLETE'),'Known reason code must not be displayed in Chinese');
  await change('en');
  assert(screen.getByText('Market data remained incomplete after the trading session closed.'),'English known session reason');
  assert(!document.body.textContent?.includes('CLOSED_SESSION_FEED_INCOMPLETE'),'Known reason code must not be displayed in English');
  const privateReason='private-order-ID-123 {"detail":"secret"}';
  view.rerender(<OptimizationLifecycle {...props} task={withReason(privateReason)}/>);
  assert(screen.getByText('Reason details are unavailable. Check again later.'),'English unknown reason fallback');
  assert(!document.body.textContent?.includes(privateReason),'English unknown reason must not expose private data');
  await change('zh');
  assert(screen.getByText('原因详情暂不可用，请稍后核对。'),'Chinese unknown reason fallback');
  assert(!document.body.textContent?.includes(privateReason),'Chinese unknown reason must not expose private data');
  assert(calls.length===0,'Changing language and rendering states must not issue commands');
  cleanup();

  // Candidate freeze, validation and comparison preserve their original command payloads.
  await change('zh');
  const candidate=render(<OptimizationLifecycle {...props} task={base}/>);
  assert((screen.getByRole('button',{name:'核验并冻结候选'}) as HTMLButtonElement).disabled,'Invalid candidate hash blocks submit');
  enter('候选配置哈希','a'.repeat(64));
  fireEvent.change(screen.getByLabelText('对照原版'),{target:{value:'FROZEN_DEPLOYMENT'}});
  await change('en');
  assert((screen.getByLabelText('Candidate configuration hash') as HTMLInputElement).value==='a'.repeat(64),'Candidate input persists');
  await click('Verify and freeze candidate');
  equal(calls.pop(),{name:'adopt_candidate',body:{configurationHash:'a'.repeat(64),deploymentId:42,baselinePolicy:'FROZEN_DEPLOYMENT'}},'Candidate body');
  candidate.rerender(<OptimizationLifecycle {...props} task={{...base,candidate:{candidateHash:'h',deploymentId:42}}}/>);
  await click('Compare baseline and candidate'); equal(calls.pop(),{name:'compare',body:{}},'Compare body');
  candidate.rerender(<OptimizationLifecycle {...props} task={{...base,candidate:{candidateHash:'h',deploymentId:42},comparison}}/>);
  assert(screen.getByText('Baseline replay B'),'Comparison displayed');
  await click('Configure forward thresholds');
  const start=screen.getByRole('button',{name:'Start forward validation'}) as HTMLButtonElement;
  assert(start.disabled,'Empty forward thresholds block submit');
  enter('Minimum trading sessions','253');enter('Minimum complete trades','2');enter('Minimum net PnL','3.5');enter('Maximum drawdown (amount)','4');
  assert(start.disabled,'More than 252 sessions blocked');enter('Minimum trading sessions','3');assert(!start.disabled,'Valid thresholds enable submit');
  await change('zh');
  equal(['最少交易时段','最少完整交易','最低净 PnL','最大回撤（金额）'].map(label=>(screen.getByLabelText(label) as HTMLInputElement).value),['3','2','3.5','4'],'Forward inputs persist');
  assert(calls.length===0,'Language change does not issue commands');
  await click('启动前向验证');
  equal(calls.pop(),{name:'start_forward',body:{protocol:{minimumSessions:3,minimumTrades:2,minimumNetPnl:3.5,maximumDrawdown:4}}},'Forward body');
  candidate.rerender(<OptimizationLifecycle {...props} task={{...base,candidate:{candidateHash:'h',deploymentId:42},comparison,forward:forward('RUNNING')}}/>);
  await click('停止验证');equal(calls.pop(),{name:'stop_forward',body:{}},'Stop body');
  candidate.rerender(<OptimizationLifecycle {...props} task={{...base,candidate:{candidateHash:'h',deploymentId:42},comparison,forward:forward('FAILED')}}/>);
  await click('保留记录并重新验证');equal(calls.pop(),{name:'restart_forward',body:{}},'Restart body');
  cleanup();

  // Application and review inputs survive language changes; operations remain gated.
  const application={id:'app',savedAt:'2026-10-01',runtimeAcknowledgedAt:'2026-10-01',activationAt:null};
  const appliedTask:OptimizationTask={...base,candidate:{candidateHash:'h',deploymentId:42},comparison,forward:forward('PASSED'),application,applyPreview:{previewHash:'preview-secret',deploymentVersion:9,rollback:false},reviews:[{id:'review',from:'2026-10-01',toExclusive:'2026-11-01',reviewTaskId:'review-task'}]};
  render(<OptimizationLifecycle {...props} task={appliedTask}/>);
  await click('预览候选配置');equal(calls.pop(),{name:'preview_apply',body:{rollback:false}},'Preview body');
  await click('预览回滚');equal(calls.pop(),{name:'preview_apply',body:{rollback:true}},'Rollback preview body');
  assert((screen.getByRole('button',{name:'确认应用此配置'}) as HTMLButtonElement).disabled,'Empty authorization blocks application');
  enter('应用授权说明','approved');await click('记录复评意见');
  assert((screen.getByRole('button',{name:'保留配置'}) as HTMLButtonElement).disabled,'Empty review blocks decision');
  enter('复评意见','user rationale');
  assert(screen.getByRole('button',{name:'建议进一步研究'}),'Chinese research recommendation label');
  await change('en');
  assert((screen.getByLabelText('Application authorization') as HTMLTextAreaElement).value==='approved','Authorization persists');
  assert((screen.getByLabelText('Review rationale') as HTMLTextAreaElement).value==='user rationale','Review input persists');
  assert(calls.length===0,'No command on language switch');
  fireEvent.keyDown(document,{key:'Escape'});
  await click('Confirm application of this configuration');equal(calls.pop(),{name:'apply_configuration',body:{previewHash:'preview-secret',authorization:'approved'}},'Apply body');
  await click('Review disposition');await click('Keep configuration');equal(calls.pop(),{name:'review_decision',body:{reviewId:'review',outcome:'KEEP',rationale:'user rationale'}},'Review body');
  await click('Recommend further research');equal(calls.splice(0),[{name:'review_decision',body:{reviewId:'review',outcome:'RESEARCH',rationale:'user rationale'}}],'Further research records only the review decision');
  fireEvent.keyDown(document,{key:'Escape'});
  await click('Refresh effect');equal(calls.pop(),{name:'refresh_effect',body:{}},'Effect body');
  await click('Check review evidence');equal(calls.pop(),{name:'review_effect',body:{}},'Review evidence body');
  await click('Open review task');equal(reviews,['review-task'],'Review task navigation');
  assert(within(screen.getByText('Fixed thresholds and previous attempts').closest('details')!).getByText(/minimumSessions/),'Technical details retained');
  await waitFor(()=>assert(calls.length===0,'No extra commands'));
} finally {cleanup();globalThis.fetch=originalFetch;}
console.log('Optimization lifecycle bilingual states, inputs, gates and command payloads passed');
