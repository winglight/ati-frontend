import { useEffect } from 'react';
import { useStore } from 'react-redux';
import type { RootState } from '@store/index';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { refreshAccountSummary } from '@store/thunks/account';
import { AccountRealtimeClient } from '@services/accountRealtime';
import { useAuthenticatedScope } from '../../hooks/useAuthenticatedScope';
import { useWorkspaceTools } from './WorkspaceToolsContext';
import styles from './WorkspaceAccountRibbon.module.css';
const amount = (value: number | null | undefined) => value == null ? '—' : value.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
export default function WorkspaceAccountRibbon() {
  const dispatch=useAppDispatch(), store=useStore<RootState>();
  const {scopeKey,getToken}=useAuthenticatedScope();
  const account=useAppSelector(state=>state.account.summary);
  const {openTool}=useWorkspaceTools();
  useEffect(()=>{
    if(!scopeKey)return;
    if(!store.getState().account.summary) void dispatch(refreshAccountSummary());
    const client=new AccountRealtimeClient({dispatch,tokenProvider:getToken,summaryOnly:true});
    void client.connect();
    return()=>{void client.disconnect();};
  },[dispatch,getToken,scopeKey,store]);
  return <div className={styles.ribbon} aria-label="全账户摘要"><button type="button" onClick={()=>openTool('accounts')}>账户 {account?.accountId ? `${account.accountId.slice(0,2)}···` : '未就绪'}</button><span>净值 <strong>{amount(account?.equity)}</strong></span><span>已实现 <strong>{amount(account?.pnlRealized)}</strong></span><span>浮动 <strong>{amount(account?.pnlUnrealized)}</strong></span><span>可用 <strong>{amount(account?.available)}</strong></span><span>保证金 <strong>{amount(account?.marginUsed)}</strong></span></div>;
}
