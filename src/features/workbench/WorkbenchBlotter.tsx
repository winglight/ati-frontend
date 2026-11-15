import {useEffect,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {wt,useWorkbenchLocale} from '@i18n/workbench';
import {useTranslation} from '@i18n';
import {fetchSpecWorkspaceEvents,type SpecWorkspaceEvent} from '@services/specApi';
import {subscribeWebSocket} from '@services/websocketHub';
import {formatLocalDateTime} from '@utils/dateTime';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import table from './WorkspaceTable.module.css';
import styles from './WorkbenchBlotter.module.css';
import WorkspaceIcon from './WorkspaceIcon';

export type BlotterTab='overview'|'positions'|'orders'|'fills'|'events';
export type BlotterScope='account'|'strategy';
export default function WorkbenchBlotter({minimized=false,onToggleMinimized,resizeHandle,tab,onTabChange,scope,onScopeChange,deploymentId,strategyName,positionsCount,ordersCount,ordersPage,ordersHasNext,onOrdersPage,ordersLoading,ordersError,positions,orders,onCreateOrder}:{
  minimized?:boolean;onToggleMinimized?:()=>void;resizeHandle?:ReactNode;
  tab:BlotterTab;onTabChange:(tab:BlotterTab)=>void;scope:BlotterScope;onScopeChange:(scope:BlotterScope)=>void;deploymentId?:number;strategyName?:string;positionsCount:number;ordersCount:number;ordersPage:number;ordersHasNext:boolean;onOrdersPage:(page:number)=>void;ordersLoading:boolean;ordersError?:string;positions:ReactNode;orders:ReactNode;onCreateOrder:()=>void;
}){
  useWorkbenchLocale();const {i18n}=useTranslation();const {scopeKey,getToken}=useAuthenticatedScope();
  const [events,setEvents]=useState<SpecWorkspaceEvent[]>([]),[eventsLoading,setEventsLoading]=useState(false),[eventError,setEventError]=useState<string|null>(null);
  const [eventRevision,setEventRevision]=useState(0);
  const selectedDeployment=scope==='strategy'?deploymentId:undefined;
  useEffect(()=>{
    setEvents([]);setEventError(null);
    if(tab!=='events'||!scopeKey||(scope==='strategy'&&selectedDeployment==null))return;
    const token=getToken();if(!token)return;
    let active=true;setEventsLoading(true);
    void fetchSpecWorkspaceEvents(token,selectedDeployment).then(items=>{if(active)setEvents(items);}).catch(reason=>{if(active)setEventError(reason instanceof Error?reason.message:String(reason));}).finally(()=>{if(active)setEventsLoading(false);});
    return()=>{active=false;};
  },[tab,scope,selectedDeployment,scopeKey,getToken,eventRevision]);
  useEffect(()=>{
    if(tab!=='events'||!scopeKey)return;
    let opened=false;let pending:ReturnType<typeof setTimeout>|undefined;
    const topic=selectedDeployment==null?'strategy_spec.runtime':`strategy_spec.runtime.deployment.${selectedDeployment}`;
    const socket=subscribeWebSocket({name:'desk-blotter-events',path:'/ws/events',tokenProvider:getToken,
      onOpen:()=>{socket.send({action:'subscribe',topics:[topic]});if(opened)setEventRevision(v=>v+1);opened=true;},
      onMessage:raw=>{try{const event=JSON.parse(raw);if(event.type==='event'&&event.event===topic&&event.payload?.reason!=='subscription_snapshot'){
        if(pending)clearTimeout(pending);
        pending=setTimeout(()=>setEventRevision(v=>v+1),250);
      }}catch{/* Other topics use the shared connection. */}}});
    return()=>{if(pending)clearTimeout(pending);socket.dispose();};
  },[tab,selectedDeployment,scopeKey,getToken]);
  const tabs:Array<[BlotterTab,string,number|null]>=[['overview',wt('持仓与订单'),null],['positions',wt('持仓'),positionsCount],['orders',wt('活动订单'),!ordersLoading&&(tab==='overview'||tab==='orders')?ordersCount:null],['fills',wt('成交'),!ordersLoading&&tab==='fills'?ordersCount:null],['events',wt('事件'),tab==='events'&&!eventsLoading?events.length:null]];
  return <section className={styles.blotter} data-workbench-blotter data-minimized={minimized} aria-label={wt('全账户持仓与订单')}>
    {!minimized?resizeHandle:null}
    <header className={styles.header}>
      {onToggleMinimized?<button type="button" className={styles.layoutButton} aria-label={minimized?wt('恢复持仓面板'):wt('最小化持仓面板')} title={minimized?wt('恢复持仓面板'):wt('最小化持仓面板')} aria-expanded={!minimized} onClick={onToggleMinimized}><WorkspaceIcon name={minimized?'orders':'minimize'} size={16}/></button>:null}
      <div className={styles.tabs} role="tablist" aria-label={wt('持仓与订单标签')}>{tabs.map(([key,label,count])=><button type="button" role="tab" aria-selected={key===tab} aria-controls={`blotter-${key}`} id={`blotter-tab-${key}`} key={key} onClick={()=>onTabChange(key)}>{label}{count==null?null:<span>{count}</span>}</button>)}</div>
      <div className={styles.actions}><div className={styles.scope} role="group" aria-label={wt('持仓订单范围')}><button type="button" aria-pressed={scope==='account'} onClick={()=>onScopeChange('account')}>{wt('全账户')}</button><button type="button" aria-pressed={scope==='strategy'} disabled={deploymentId==null} onClick={()=>onScopeChange('strategy')}>{wt('当前策略')}</button></div><button type="button" className={styles.manual} onClick={onCreateOrder}>＋ {wt('手动委托')}</button></div>
    </header>
    <div hidden={minimized} className={styles.body} role="tabpanel" id={`blotter-${tab}`} aria-labelledby={`blotter-tab-${tab}`}>
      {tab==='overview'?<div className={styles.split}>
        <section className={styles.section}><div className={styles.heading}><span>{wt('当前持仓')} <b>{positionsCount}</b></span><button type="button" onClick={()=>onTabChange('positions')}>{wt('完整列表')} ›</button></div><div className={styles.scroll}>{positions}</div></section>
        <section className={styles.section}><div className={styles.heading}><span>{wt('活动订单')} <b>{ordersLoading?'—':ordersCount}</b></span><button type="button" onClick={()=>onTabChange('orders')}>{wt('完整列表')} ›</button></div><div className={styles.scroll}>{ordersLoading?<p className={styles.notice} role="status">{wt('加载中…')}</p>:ordersError?<p className={styles.notice} role="alert">{ordersError}</p>:orders}</div></section>
      </div>:tab==='positions'?<div className={styles.scroll}>{positions}</div>:tab==='events'?<div className={styles.scroll}>
        {eventsLoading?<p className={styles.notice} role="status">{wt('加载中…')}</p>:eventError?<p role="alert" className={styles.notice}>{eventError}<button type="button" onClick={()=>setEventRevision(v=>v+1)}>{wt('重试')}</button></p>:!events.length?<p className={table.empty}>{wt('暂无运行事件')}</p>:<table className={table.table}><thead><tr><th>{wt('时间')}</th><th>{wt('策略')}</th><th>{wt('事件')}</th><th>{wt('级别')}</th></tr></thead><tbody>{events.map(event=><tr key={event.id}><td>{formatLocalDateTime(event.occurredAt,i18n.language,true)}</td><td>{event.deploymentId==null?'—':`#${event.deploymentId}`}</td><td>{event.eventName}</td><td>{event.severity}</td></tr>)}</tbody></table>}
      </div>:<div className={styles.scroll}>{ordersLoading?<p role="status" className={styles.notice}>{wt('加载中…')}</p>:ordersError?<p role="alert" className={styles.notice}>{ordersError}</p>:orders}</div>}
    </div>
    <footer hidden={minimized} className={styles.footer}><span>{wt('范围')}：{scope==='strategy'?strategyName:wt('全账户')} · {positionsCount} {wt('个持仓')}</span>{(tab==='orders'||tab==='fills')?<div><button type="button" disabled={ordersPage<=1||ordersLoading} onClick={()=>onOrdersPage(ordersPage-1)}>{wt('上一页')}</button><span>{ordersPage}</span><button type="button" disabled={!ordersHasNext||ordersLoading} onClick={()=>onOrdersPage(ordersPage+1)}>{wt('下一页')}</button></div>:null}<Link to="/orders">{wt('全部交易记录 →')}</Link></footer>
  </section>;
}

