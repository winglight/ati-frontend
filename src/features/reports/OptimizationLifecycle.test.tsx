import {useState} from 'react';
import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import OptimizationLifecycle from './OptimizationLifecycle';
import type {OptimizationTask} from './reportsApi';
const assert=(value:unknown,message:string):void=>{if(!value)throw new Error(message);};
const calls:Array<{name:string;body:Record<string,unknown>}>=[];
const initial={id:'rp-loop',kind:'TASK',name:'QQQ',packageId:1,revision:5,state:'STUDY_BOUND',studyId:'native-1',evidence:{configurations:[{deploymentId:8,versionId:4,deploymentVersion:2}]}} as OptimizationTask;
function Harness(){
 const [task,setTask]=useState(initial);
 async function command(current:OptimizationTask,name:string,body:Record<string,unknown>={}){
  calls.push({name,body});let next={...current,revision:current.revision+1};
  if(name==='adopt_candidate')next={...next,candidate:{candidateHash:'candidate',deploymentId:8}};
  if(name==='compare')next={...next,comparison:{status:'COMPLETE',economicGate:'PASSED',actualNetPnl:'7',baselineNetPnl:'8',candidateNetPnl:'10',executionGap:'-1',candidateIncrement:'2',conditions:{sameSource:true}}};
  if(name==='start_forward')next={...next,forward:{state:'COMPLETED',protocol:body.protocol,sessions:[{date:'2026-10-20',state:'COMPLETED',observedBars:78}],verdict:{status:'PASSED',sessions:1,trades:2,netPnl:'10',maxDrawdown:'2'}}};
  if(name==='preview_apply')next={...next,applyPreview:{previewHash:'exact-preview',deploymentVersion:2,rollback:body.rollback===true}};
  if(name==='apply_configuration')next={...next,applicationWaiting:{openPositionCount:1,pendingOrderCount:1}};
  if(name==='refresh_effect')next={...next,application:{id:'application',savedAt:'saved',runtimeAcknowledgedAt:'ack',activationAt:'entry',reviewDueAt:'due'},effect:{snapshot:{metrics:{netRealizedPnl:'11'} as OptimizationTask['evidence']['ledger']['metrics']}},reviews:[{id:'review',from:'entry',toExclusive:'due',reviewTaskId:'review-task'}]};
  setTask(next);return next;
 }
 return <><OptimizationLifecycle task={task} busy={false} command={command} run={a=>a()} onReview={id=>calls.push({name:'open-review',body:{id}})}/>{task.applicationWaiting&&<button onClick={()=>void command(task,'refresh_effect')}>模拟收到运行时与成交证据</button>}</>;
}
try{
 const view=render(<Harness/>);
 assert((view.getByRole('button',{name:'核验并冻结候选'}) as HTMLButtonElement).disabled,'No unqualified candidate shortcut');
 fireEvent.change(view.getByLabelText('候选配置哈希'),{target:{value:'c'.repeat(64)}});
 fireEvent.click(view.getByRole('button',{name:'核验并冻结候选'}));
 await waitFor(()=>assert(view.queryByRole('button',{name:'计算原版与候选对照'}),'Candidate frozen'));
 fireEvent.click(view.getByRole('button',{name:'计算原版与候选对照'}));
 fireEvent.click(await view.findByRole('button',{name:'设定前向门槛'}));
 await waitFor(()=>assert(view.queryByLabelText('最少交易时段'),'Full comparison exposed'));
 for(const [label,value] of [['最少交易时段','1'],['最少完整交易','2'],['最低净 PnL','0'],['最大回撤（金额）','10']])fireEvent.change(view.getByLabelText(label),{target:{value}});
 fireEvent.click(view.getByRole('button',{name:'启动前向验证'}));
 await waitFor(()=>assert(view.queryByRole('button',{name:'预览候选配置'}),'Forward complete'));
 const protocol=calls.find(c=>c.name==='start_forward')!.body.protocol as Record<string,number>;
 assert(protocol.minimumSessions===1&&protocol.minimumTrades===2,'Exact preregistered gates');
 fireEvent.click(view.getByRole('button',{name:'预览候选配置'}));
 await waitFor(()=>assert(view.queryByLabelText('应用授权说明'),'Application preview required'));
 assert((view.getByRole('button',{name:'确认应用此配置'}) as HTMLButtonElement).disabled,'Authorization required');
 fireEvent.change(view.getByLabelText('应用授权说明'),{target:{value:'Authorized fixture configuration'}});
 fireEvent.click(view.getByRole('button',{name:'确认应用此配置'}));
 await waitFor(()=>assert(view.queryByText(/等待 1 个旧持仓/),'Positions and pending entries remain visible'));
 assert(calls.find(c=>c.name==='apply_configuration')?.body.previewHash==='exact-preview','Exact preview CAS target');
 fireEvent.click(view.getByRole('button',{name:'模拟收到运行时与成交证据'}));
 await waitFor(()=>assert(view.queryByRole('button',{name:'打开复评任务'}),'Actual effect creates separate review'));
 fireEvent.click(view.getByRole('button',{name:'打开复评任务'}));
 assert(calls[calls.length-1]?.body.id==='review-task','Review opens independent assessment');
 assert(!view.queryByText('LIVE')&&!view.queryByText('PAPER'),'No trading mode split');
}finally{cleanup();}
console.log('Desktop optimization comparison, forward protocol, application and review UI passed');
