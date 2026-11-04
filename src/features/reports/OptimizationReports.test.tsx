import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import OptimizationReports from './OptimizationReports';
import type {OptimizationTask} from './reportsApi';
const assert=(value:unknown,message:string):void=>{if(!value)throw new Error(message);};
const original=globalThis.fetch;
const preview:OptimizationTask={id:'rp-test',kind:'PREVIEW',name:'Momentum',packageId:1,revision:1,state:'PREVIEW',evidenceHash:'facts',previewHash:'preview-hash',createdAt:'2026-10-20T00:00:00Z',evidence:{scope:{from:'2026-10-01T00:00:00Z',toExclusive:'2026-11-01T00:00:00Z'},ledger:{metrics:{netRealizedPnl:'7.50',grossRealizedPnl:'8.50',fees:'1.00',tradeCount:1,winRate:1,currency:'USD',profitFactor:null},quality:{status:'COMPLETE',issues:[]},ledgerRevision:'ledger-1'},specHash:'frozen-spec',latestVersionId:4,configurations:[]}};
let tasks:OptimizationTask[]=[];const bodies:Array<{url:string;body:Record<string,unknown>}>=[];
globalThis.fetch=async(input,init)=>{
  const url=String(input);const body=init?.body?JSON.parse(String(init.body)) as Record<string,unknown>:undefined;
  if(body){bodies.push({url,body});
    if(url.endsWith('/preview'))return new Response(JSON.stringify(preview));
    if(url.endsWith('/commit_assessment'))tasks=[{...preview,kind:'TASK',state:'ASSESSMENT_READY',revision:2,timeline:[]}];
    if(url.endsWith('/commit_plan'))tasks=[{...tasks[0],revision:3,state:'WAITING_AGENT',plan:{objective:String(body.objective),axis:String(body.axis),economicTolerance:Number(body.economicTolerance),reviewMonths:Number(body.reviewMonths),maxCandidates:null,stopCondition:String(body.stopCondition)}}];
    return new Response(JSON.stringify(tasks[0]));
  }
  if(url.includes('/optimization/rp-test'))return new Response(JSON.stringify(tasks[0]));
  return new Response(JSON.stringify({items:url.endsWith('/strategies')?[{packageId:1,name:'Momentum'}]:tasks}));
};
try{
  const view=render(<OptimizationReports token="test" period={{grain:'month',anchorDate:'2026-10-16'}}/>);
  fireEvent.click(view.getByRole('button',{name:/Cloud Studio 研究/}));
  fireEvent.click(view.getByRole('button',{name:'评估策略'}));
  await waitFor(()=>assert(view.queryByLabelText('Momentum'),'Strategy choices loaded'));
  fireEvent.click(view.getByLabelText('Momentum'));
  fireEvent.click(view.getByRole('button',{name:'预览评估'}));
  await waitFor(()=>assert(view.queryByRole('button',{name:'创建评估任务'}),'Preview ready'));
  assert(bodies.length===1&&!bodies[0].url.includes('studio'),'Preview starts no research');
  assert(view.queryByText('USD')===null,'No fabricated separate trading mode');
  fireEvent.click(view.getByRole('button',{name:'创建评估任务'}));
  await waitFor(()=>assert(view.queryByRole('button',{name:'编辑研究计划'}),'Task committed'));
  fireEvent.click(view.getByRole('button',{name:'编辑研究计划'}));
  assert(bodies[1].body.previewHash==='preview-hash','Exact evidence preview');
  fireEvent.change(view.getByLabelText('优化目标'),{target:{value:'Improve exits'}});
  fireEvent.change(view.getByLabelText('停止条件'),{target:{value:'Stop without meaningful improvement'}});
  await waitFor(()=>assert(!(view.getByRole('button',{name:'保存研究计划'}) as HTMLButtonElement).disabled,'Valid plan enables commit'));
  fireEvent.click(view.getByRole('button',{name:'保存研究计划'}));
  await waitFor(()=>assert(view.queryAllByText('等待后续研究').length>0,'Awaiting further research state'));
  const submitted=bodies[bodies.length-1];
  assert(submitted.body.maxCandidates===null,'No hidden candidate limit');
  assert(submitted.body.expectedRevision===2,'Uses current revision');
  assert(!bodies.some(b=>b.url.includes('combinations')),'Optimization never touches combo snapshots');
  assert(!view.queryByText('已应用'),'Never marks research as applied');
}finally{cleanup();globalThis.fetch=original;}
console.log('Report optimization evidence and agent handoff UI passed');
