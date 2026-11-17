import assert from 'node:assert/strict';
import { it } from 'node:test';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { setLanguage } from '@i18n';
import type { SpecDeploymentSummary, SpecRuntimeEventSummary, SpecRuntimeLogGroupsResponse } from '@services/specApi';
import SpecStrategyDetailModal from './SpecStrategyDetailModal';
import {today} from '../../features/reports/period';

class TestSocket extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  readyState = 0; send() {} close() {this.readyState = 3;}
}
const summary = (id: number, versionId = 3): SpecDeploymentSummary => ({
  deploymentId:id, packageId:1, versionId, deploymentVersion:5, packageKey:'test', packageName:`Deployment ${id}`,
  packageType:'STRATEGY_DEFINITION_PACKAGE',versionNo:versionId,versionLabel:`v${versionId}`,runtimeProfileKey:'test',
  status:'running',symbolOverride:'MNQ',runtimeState:{},subscriptionBindings:[],compatibilitySnapshot:{},deploymentValidation:{},requiresDeploymentUpdate:false
});
const detail = (id: number, binding = 'CURRENT', versionId = 3) => ({deployment:{...summary(id,versionId),subscriptionBindings:[{symbol:'MNQ',subscriptionId:binding,timeframe:'5m',stream:'bars'}]},
  runtimeLogGroups:{subscription:[],processing:[],signal:[],risk:[],order:[]},
  performance:{netPnl:42,byDay:[],recentOrders:[],positionGroups:[],ordersTotal:0},riskEESummary:{display:{}},bundle:{normalizedSpec:{},manifest:{},compiledSpec:{},releaseMetadata:{}}
});
type Pending = {id:number; section:string; respond:(body:unknown,status?:number)=>void};
async function harness(run: (context:{pending:Pending[]; view:ReturnType<typeof render>; show:(id:number,open?:boolean,version?:number)=>void})=>Promise<void>, dashboardLogGroups?:SpecRuntimeLogGroupsResponse) {
  const oldFetch=globalThis.fetch, oldSocket=globalThis.WebSocket;
  globalThis.WebSocket=TestSocket as unknown as typeof WebSocket;
  const pending:Pending[]=[];
  globalThis.fetch=async (input,init)=>{
    assert.equal(init?.method ?? 'GET','GET','inspection must remain read-only');
    const url=new URL(String(input));
    const match=url.pathname.match(/\/specs\/deployments\/(\d+)\/view$/);
    assert(match, `unexpected eager query ${url.pathname}`);
    return new Promise<Response>(resolve=>pending.push({id:Number(match[1]),section:url.searchParams.get('section')??'',respond:(body,status=200)=>resolve(new Response(JSON.stringify(body),{status}))}));
  };
  const store=configureStore({reducer:()=>({auth:{token:'test-token'}})});
  const modal=(id:number,open=true,version=3)=><Provider store={store}><SpecStrategyDetailModal dashboardLogGroups={dashboardLogGroups} dailyMetric={{deploymentId:44,tradingDate:today(),dailyPnl:-12}} open={open} strategy={{deployment:dashboardLogGroups?{...detail(id,'CURRENT',version).deployment,runId:'same-run'}:summary(id,version),packageSummary:null,displayName:`Deployment ${id}`,symbol:'MNQ',orderKeys:[]}} onClose={()=>undefined} onRefresh={async()=>undefined} onDeploymentUpdated={()=>undefined} /></Provider>;
  try {
    await setLanguage('en');
    const view=render(modal(44));
    await waitFor(()=>assert.equal(pending.length,1));
    await run({pending,view,show:(id,open=true,version=3)=>view.rerender(modal(id,open,version))});
  } finally {cleanup();globalThis.fetch=oldFetch;globalThis.WebSocket=oldSocket;}
}

it('loads only overview initially; configuration and events are queried when opened',async()=>{
  await harness(async({pending,view})=>{
    assert.equal(pending[0].section,'overview');
    assert(view.getByRole('status').textContent?.includes('Loading deployment details'));
    assert.equal(view.queryByText('This deployment has no subscription bindings.'),null);
    await act(async()=>pending[0].respond(detail(44)));
    await waitFor(()=>assert(view.queryByRole('tab',{name:'Configuration'})));
    assert.equal(pending.length,1,'no background performance, configuration, or file reads');
    fireEvent.click(view.getByRole('tab',{name:'Configuration'}));
    await waitFor(()=>assert.equal(pending.length,2));
    assert.equal(pending[1].section,'configuration');
    await act(async()=>pending[1].respond(detail(44)));
    assert(view.getByText('CURRENT'));
    fireEvent.click(view.getByRole('tab',{name:'Runtime events'}));
    await waitFor(()=>assert.equal(pending.length,3));
    assert.equal(pending[2].section,'events');
    await act(async()=>pending[2].respond(detail(44)));
  });
});
it('keeps failures distinct from empty data and supports explicit retry',async()=>{
  await harness(async({pending,view})=>{
    await act(async()=>pending[0].respond({detail:'Unavailable'},503));
    await waitFor(()=>assert(view.queryByRole('alert')));
    assert.equal(view.queryByText('This deployment has no subscription bindings.'),null);
    fireEvent.click(view.getByRole('button',{name:'Retry'}));
    await waitFor(()=>assert.equal(pending.length,2));
    await act(async()=>pending[1].respond(detail(44)));
    await waitFor(()=>assert(view.queryByRole('tab',{name:'Overview'})));
  });
});
it('keeps configuration accessible when the current account performance read is rejected',async()=>{
  await harness(async({pending,view})=>{
    const response = {...detail(44), performance:undefined,
      performanceError:{status:409,detail:{code:'ACCOUNT_SCOPE_CHANGED'}}};
    await act(async()=>pending[0].respond(response));
    await waitFor(()=>assert(view.queryByRole('tab',{name:'Configuration'})));
    assert(view.getByRole('alert').textContent?.includes('ACCOUNT_SCOPE_CHANGED'));
    assert(view.getAllByText('Current positions unavailable').length > 0);
    assert.equal(view.queryByText('Flat'),null);
    fireEvent.click(view.getByRole('tab',{name:'Performance'}));
    await waitFor(()=>assert.equal(pending.length,2));
    await act(async()=>pending[1].respond({detail:{code:'ACCOUNT_SCOPE_CHANGED'}},409));
    await waitFor(()=>assert(view.queryByRole('tab',{name:'Configuration'})));
    assert.equal(view.queryByText('Unable to load deployment details. Subscription and runtime status are unavailable.'),null);
    fireEvent.click(view.getByRole('tab',{name:'Configuration'}));
    await waitFor(()=>assert.equal(pending.length,3));
    assert.equal(pending[2].section,'configuration');
    await act(async()=>pending[2].respond(detail(44)));
    assert(view.getByText('CURRENT'));
    assert.equal(pending.length,3,'no timer retries or mutation');
  });
});
it('ignores late success and failure after switching deployment or version',async()=>{
  await harness(async({pending,view,show})=>{
    show(45);await waitFor(()=>assert.equal(pending.length,2));
    show(46,true,4);await waitFor(()=>assert.equal(pending.length,3));
    await act(async()=>pending[2].respond(detail(46,'NEW',4)));
    await waitFor(()=>assert(view.queryByRole('tab',{name:'Overview'})));
    await act(async()=>{pending[0].respond(detail(44,'OLD'));pending[1].respond({detail:'Old failure'},503);});
    assert.equal(view.queryByRole('alert'),null);
    assert.equal(view.queryByText('Old failure'),null);
    fireEvent.click(view.getByRole('tab',{name:'Configuration'}));
    await waitFor(()=>assert.equal(pending.length,4));
    assert.equal(pending[3].id,46);
    await act(async()=>pending[3].respond(detail(46,'NEW',4)));
    assert(view.getByText('NEW'));assert.equal(view.queryByText('OLD'),null);
  });
});

const healthEvent = (status:string):SpecRuntimeEventSummary => ({
  id:99, deploymentId:44, versionId:3, runId:'same-run', occurredAt:'2026-11-17T13:00:00Z',
  eventScope:'deployment', eventType:'subscription', eventName:`subscription.${status}`,
  traceType:'subscription_state', severity:'info', payload:{subscriptionId:'CURRENT',symbol:'MNQ',stream:'bars',timeframe:'5m',status}
});
const healthDetail = (status:string|null) => ({...detail(44), deployment:{...detail(44).deployment,runId:'same-run'},
  runtimeLogGroups:{...detail(44).runtimeLogGroups,subscription:status?[healthEvent(status)]:[]}});
for (const [dashboardStatus,detailStatus] of [['active',null],['stale','active']] as const) {
  it(`uses the loaded detail snapshot for both alert and subscription rows when dashboard is ${dashboardStatus}`,async()=>{
    const dashboard = {...detail(44).runtimeLogGroups,subscription:[healthEvent(dashboardStatus)]};
    await harness(async({pending,view})=>{
      await act(async()=>pending[0].respond(healthDetail(detailStatus)));
      await waitFor(()=>assert(view.queryByRole('tab',{name:'Overview'})));
      if(detailStatus===null) {
        assert(view.getByText('Unknown'));
        assert(view.getAllByText('5m market data requires attention').length>0);
        assert(view.getByRole('complementary').textContent?.includes('requires attention'));
        assert.equal(view.queryByText('Healthy'),null);
      } else {
        assert(view.getAllByText('Healthy').length>0);
        assert.equal(view.queryByRole('complementary'),null);
      }
      assert.equal(pending.length,1,'no extra read to reconcile health');
      fireEvent.click(view.getByRole('tab',{name:'Configuration'}));
      fireEvent.click(view.getByRole('tab',{name:'Configuration'}));
      await waitFor(()=>assert.equal(pending.length,2));
      await act(async()=>pending[1].respond(healthDetail(detailStatus)));
      assert(view.getByText('CURRENT'));
      assert.equal(Boolean(view.queryByRole('complementary')),detailStatus===null);
    },dashboard);
  });
}
it('rejects a successful response belonging to another deployment version',async()=>{
  await harness(async({pending,view})=>{
    await act(async()=>pending[0].respond(detail(44,'WRONG',2)));
    await waitFor(()=>assert(view.queryByRole('alert')));
    assert(view.getByRole('alert').textContent?.includes('deployment or version changed'));
    assert.equal(view.queryByText('WRONG'),null);
  });
});
it('retains a compatible tab when switching strategies and ignores responses after close',async()=>{
  await harness(async({pending,view,show})=>{
    await act(async()=>pending[0].respond(detail(44)));
    await waitFor(()=>assert(view.queryByRole('tab',{name:'Configuration'})));
    fireEvent.click(view.getByRole('tab',{name:'Configuration'}));
    await waitFor(()=>assert.equal(pending.length,2));
    await act(async()=>pending[1].respond(detail(44)));
    show(45);await waitFor(()=>assert.equal(pending.length,3));
    assert.equal(pending[2].section,'configuration');
    show(45,false);
    await act(async()=>pending[2].respond(detail(45,'AFTER-CLOSE')));
    assert.equal(view.queryByRole('dialog'),null);
    show(45);await waitFor(()=>assert.equal(pending.length,4));
    await act(async()=>pending[3].respond(detail(45,'REOPENED')));
    await waitFor(()=>assert(view.queryByText('REOPENED')));
  });
});

const historicalOpen = {positionGroupId:10,symbol:'QQQ',status:'open',netQuantity:40,metadata:{entrySide:'buy'}};
const withPositions = (id:number,currentPositions:unknown,currentPositionsQuality:unknown) => {
  const value=detail(id);
  return {...value,performance:{...value.performance,positionGroups:[historicalOpen],currentPositions,currentPositionsQuality}};
};
it('shows proven flat despite stale historical open groups, without extra reads',async()=>{
  await harness(async({pending,view})=>{
    await act(async()=>pending[0].respond(withPositions(44,[],{status:'AVAILABLE'})));
    await waitFor(()=>assert(view.getAllByText('Flat').length>0));
    assert.equal(view.queryByText('Long 40'),null);
    assert.equal(pending.length,1);
  });
});
it('keeps unavailable native positions distinct from flat and localizes the warning',async()=>{
  await harness(async({pending,view})=>{
    await act(async()=>pending[0].respond(withPositions(44,null,{status:'UNAVAILABLE'})));
    await waitFor(()=>assert(view.getAllByText('Current positions unavailable').length>0));
    assert.equal(view.queryByText('Flat'),null);
    assert.equal(view.queryByText('Long 40'),null);
    await act(async()=>{await setLanguage('zh');});
    await waitFor(()=>assert(view.getAllByText('当前持仓数据不可用').length>0));
  });
});
it('uses only current native lots and never retains another deployment position after switching',async()=>{
  await harness(async({pending,view,show})=>{
    const row={positionId:'native-1',ownerId:'spec-deployment:44',deploymentId:44,symbol:'QQQ',side:'SHORT',quantity:'3',avgCost:'10',openedAt:'2026-11-12T10:00:00Z',issues:[]};
    await act(async()=>pending[0].respond(withPositions(44,[row],{status:'AVAILABLE'})));
    await waitFor(()=>assert(view.getByText('Short 3')));
    assert.equal(view.queryByText('Long 40'),null);
    show(45);
    await waitFor(()=>assert.equal(pending.length,2));
    assert.equal(view.queryByText('Short 3'),null);
    await act(async()=>pending[1].respond(withPositions(45,[],{status:'AVAILABLE'})));
    await waitFor(()=>assert(view.getAllByText('Flat').length>0));
  });
});

it('overview uses fixed current-day net realized, never the selected historical range',async()=>{
  await harness(async({pending,view,show})=>{
    await act(async()=>pending[0].respond(detail(44)));
    await waitFor(()=>assert(view.getByText('-12.00')));
    assert(view.getByText('Today’s net realized PnL'));
    assert.equal(view.queryByText('+42.00'),null,'all-range netPnl is not today');
    fireEvent.click(view.getByRole('tab',{name:'Performance'}));
    await waitFor(()=>assert.equal(pending.length,2));
    await act(async()=>pending[1].respond(detail(44)));
    fireEvent.change(view.getByLabelText('Reporting period'),{target:{value:'week'}});
    await waitFor(()=>assert.equal(pending.length,3));
    await act(async()=>pending[2].respond(detail(44)));
    fireEvent.click(view.getByRole('tab',{name:'Overview'}));
    await waitFor(()=>assert.equal(pending.length,4));
    await act(async()=>pending[3].respond(detail(44)));
    assert(view.getByText('-12.00'));
    await act(async()=>{await setLanguage('zh');});
    assert(view.getByText('今日净已实现盈亏'));
    show(45);await waitFor(()=>assert.equal(pending.length,5));
    await act(async()=>pending[4].respond(detail(45)));
    assert.equal(view.queryByText('-12.00'),null,'old owner daily metric cannot leak');
  });
});
