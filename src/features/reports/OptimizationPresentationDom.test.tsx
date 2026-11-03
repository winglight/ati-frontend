import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import i18n from '@i18n';
import OptimizationReports from './OptimizationReports';
import type {OptimizationTask} from './reportsApi';
const assert=(condition:unknown,message:string):void=>{if(!condition)throw new Error(message);};
const originalFetch=globalThis.fetch;
const id='task-internal-secret-987',studyId='study-internal-secret-654',pendingId='request-internal-secret-321',hash='f'.repeat(64),secret='RAW_PRIVATE_JSON_SECRET';
const evidence:OptimizationTask['evidence']={scope:{from:'2026-10-01T00:00:00Z',toExclusive:'2026-11-01T00:00:00Z'},ledger:{metrics:{netRealizedPnl:'7.50',grossRealizedPnl:'8.50',fees:'1.00',tradeCount:1,winRate:1,currency:'USD',profitFactor:null},quality:{status:'COMPLETE',issues:[]},ledgerRevision:'internal-ledger-revision'},specHash:'internal-spec-hash',latestVersionId:81423,configurations:[]};
const task:OptimizationTask={id,kind:'TASK',name:'Momentum',packageId:1,revision:1,state:'ASSESSMENT_READY',evidenceHash:hash,previewHash:'internal-preview-hash',createdAt:'2026-10-20T00:00:00Z',evidence,studyId,pendingNative:{tool:secret,requestId:pendingId},nativeStudy:{study:{state:'FAILED'},executionReady:false,blockedReason:'MARKET_DATA_UNAVAILABLE',secret},operationError:{code:'BROKER_METADATA_UNAVAILABLE'},timeline:[{event:'operation_failed',at:'2026-10-20T00:00:00Z',result:{opaque:secret},details:{code:'FORWARD_FEED_UNAVAILABLE',secret}}]};
const calls:Array<{url:string;method:string;body:unknown}>=[];
globalThis.fetch=async(input,init)=>{const parsed=new URL(String(input),'http://localhost'),url=parsed.pathname+parsed.search,method=init?.method??'GET',body=init?.body?JSON.parse(String(init.body)) as unknown:undefined;calls.push({url,method,body});let data:unknown;if(method==='GET'&&url==='/spec/reports/v2/optimization/strategies')data={items:[{packageId:1,name:'Momentum'}]};else if(method==='GET'&&url==='/spec/reports/v2/optimization')data={items:[task]};else if(method==='POST'&&url==='/spec/reports/v2/optimization/assessment/preview')data={...task,kind:'PREVIEW'};else if(method==='GET'&&url===`/spec/reports/v2/optimization/${encodeURIComponent(id)}`)data=task;else throw new Error('Unexpected mock request');return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});};
const noSecrets=(text:string):void=>{for(const value of [id,studyId,pendingId,hash,secret,'internal-ledger-revision','internal-spec-hash','81423'])assert(!text.includes(value),'Technical identity or raw payload was displayed');};
try{
  await i18n.changeLanguage('zh');
  render(<OptimizationReports token="fake" period={{grain:'month',anchorDate:'2026-10-16'}}/>);
  await screen.findByText('Momentum');noSecrets(document.body.textContent??'');
  fireEvent.click(screen.getByRole('button',{name:'评估策略'}));fireEvent.click(await screen.findByLabelText('Momentum'));fireEvent.click(screen.getByRole('button',{name:'预览评估'}));
  const preview=await screen.findByRole('dialog',{name:'评估策略'});await within(preview).findByRole('button',{name:'创建评估任务'});noSecrets(preview.textContent??'');
  const posts=calls.filter(call=>call.method==='POST');assert(posts.length===1,'Preview must make one request');assert(JSON.stringify(posts[0].body)===JSON.stringify({packageId:1,grain:'month',anchorDate:'2026-10-16'}),'Preview request must remain unchanged');
  fireEvent.keyDown(window,{key:'Escape'});fireEvent.click(screen.getByRole('button',{name:'查看任务'}));
  const detail=await screen.findByRole('dialog',{name:'Momentum'});const facts=within(detail).getByRole('heading',{name:'冻结的成交事实'}).closest('section');assert(facts,'Facts section exists');assert(within(facts!).getAllByRole('term').length===4,'Four facts shown');assert(!facts!.querySelector('pre'),'No raw fact JSON');
  assert(within(detail).queryByText('行情数据暂不可用。'),'Known blocked reason retained');assert(within(detail).queryByText('经纪商配置资料暂不可用。'),'Known operation reason retained');
  const history=within(detail).getByText(/研究记录（1）/).closest('details');assert(history,'History is available');assert(within(history!).queryByText('前向验证的行情数据源暂不可用。'),'Known second-source failure reason retained');assert(!history!.querySelector('pre'),'No raw history JSON');noSecrets(detail.textContent??'');
  await act(async()=>{await i18n.changeLanguage('en');});await waitFor(()=>assert(within(detail).queryByText('Market data is unavailable.'),'English reason shown'));assert(within(detail).queryByText('Broker configuration data is unavailable.'),'English operation reason shown');assert(within(history!).queryByText('The market data feed for forward validation is unavailable.'),'English history reason shown');noSecrets(detail.textContent??'');
  const expectedRequests=['GET /spec/reports/v2/optimization','GET /spec/reports/v2/optimization/strategies','POST /spec/reports/v2/optimization/assessment/preview',`GET /spec/reports/v2/optimization/${encodeURIComponent(id)}`,`GET /spec/reports/v2/optimization/${encodeURIComponent(id)}`].sort();
  await waitFor(()=>assert(calls.length===expectedRequests.length,'Expected detail synchronization requests'));assert(JSON.stringify(calls.map(call=>`${call.method} ${call.url}`).sort())===JSON.stringify(expectedRequests),'No implicit reconcile, command, or other request');
}finally{cleanup();globalThis.fetch=originalFetch;}
console.log('Optimization presentation: real Modal, mocked requests, safe bilingual history passed');
