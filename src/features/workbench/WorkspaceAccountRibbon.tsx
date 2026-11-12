import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from 'react-redux';
import type { RootState } from '@store/index';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { refreshAccountSummary } from '@store/thunks/account';
import { AccountRealtimeClient } from '@services/accountRealtime';
import { useAuthenticatedScope } from '../../hooks/useAuthenticatedScope';
import { useWorkspaceTools } from './WorkspaceToolsContext';
import styles from './WorkspaceAccountRibbon.module.css';
import BrokerAdapterSelector from '@components/layout/BrokerAdapterSelector';
import AccountSummaryCard from '@features/dashboard/components/AccountSummaryCard';
import Modal from '@components/modals/Modal';
import WorkspaceIcon from './WorkspaceIcon';
import {resolveRibbonRealizedToday} from './accountRibbonMetrics';
import {formatDashboardCurrency} from '@features/dashboard/utils/currencyFormatting';
export default function WorkspaceAccountRibbon({live=true,details,actions}:{live?:boolean;details?:ReactNode;actions?:ReactNode}) {
  useWorkbenchLocale();
  const dispatch=useAppDispatch(), store=useStore<RootState>();
  const {scopeKey,getToken}=useAuthenticatedScope();
  const account=useAppSelector(state=>state.account.summary);
  const adapter=useAppSelector(state=>state.system.info?.brokerAdapter??null);
  const adapterType=useAppSelector(state=>state.brokerRuntime.profiles.find(profile=>profile.profileId===state.brokerRuntime.activeProfileId)?.adapterType);
  const [detailOpen,setDetailOpen]=useState(false);
  const {openTool}=useWorkspaceTools();
  useEffect(()=>{
    if(!scopeKey||!live)return;
    if(!store.getState().account.summary) void dispatch(refreshAccountSummary());
    const client=new AccountRealtimeClient({dispatch,tokenProvider:getToken,summaryOnly:true});
    void client.connect();
    return()=>{void client.disconnect();};
  },[dispatch,getToken,scopeKey,store,live]);
  const money = (value:number|null|undefined,signed=false) => value == null ? '—' : `${signed && value >= 0 ? '+' : ''}${formatDashboardCurrency(value,account?.currency)}`;
  const today=resolveRibbonRealizedToday(account,adapterType);
  return <>
    <div className={styles.ribbon} data-actions={Boolean(actions)} aria-label={wt("全账户摘要")}>
      <div className={styles.broker}><WorkspaceIcon name="account" size={17}/><BrokerAdapterSelector align="start" fallback={adapter} onManageAccounts={()=>openTool('accounts')}/></div>
      <button type="button" className={styles.metric} onClick={()=>setDetailOpen(true)} title={wt("查看账户余额、估值与资金明细")}><span>{wt("净清算价值 ›")}<small>{account?.currency??'—'}</small></span><strong>{money(account?.equity)}</strong></button>
      <div className={styles.metric}><span>{wt("今日已实现")}</span><strong data-tone={today==null?'unknown':today>=0?'positive':'negative'}>{money(today,true)}</strong></div>
      <div className={styles.metric}><span>{wt("持仓浮盈亏")}</span><strong data-tone={account?.pnlUnrealized==null?'unknown':account.pnlUnrealized>=0?'positive':'negative'}>{money(account?.pnlUnrealized,true)}</strong></div>
      <div className={styles.metric}><span>{wt("可用资金")}</span><strong>{money(account?.available)}</strong></div>
      <div className={styles.metric}><span>{wt("保证金占用")}</span><strong>{money(account?.marginUsed)} <small>{account?.marginRatio==null?'':`${(account.marginRatio*100).toFixed(1)}%`}</small></strong></div>
      {actions&&<div className={styles.ribbonActions}>{actions}</div>}
    </div>
    <Modal open={detailOpen} onClose={()=>setDetailOpen(false)} title={wt("账户总览")} subtitle={wt("当前绑定账户 · 资金与估值明细")} size="lg">{details??(account?<AccountSummaryCard account={account}/>:<p>{wt("当前账户摘要尚不可用。")}</p>)}</Modal>
  </>;
}
