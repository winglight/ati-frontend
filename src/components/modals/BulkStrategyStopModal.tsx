import {wt, useWorkbenchLocale} from '@i18n/workbench';
import {useEffect,useRef,useState} from 'react';
import {useStore} from 'react-redux';
import type {RootState} from '@store/index';
import {useAppSelector} from '@store/hooks';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import {fetchSpecDeployments,stopSpecDeployment,type SpecDeploymentSummary} from '@services/specApi';
import Modal from './Modal';
import styles from './BulkStrategyStopModal.module.css';
function executionTarget(state:RootState){const runtime=state.brokerRuntime;return JSON.stringify([runtime.activeProfileId,runtime.profiles.find(profile=>profile.profileId===runtime.activeProfileId)?.brokerAccountId]);}
export default function BulkStrategyStopModal({open,onClose}:{open:boolean;onClose:()=>void}){
  useWorkbenchLocale();
  const store=useStore<RootState>();const {scopeKey,getToken}=useAuthenticatedScope();
  const demo=useAppSelector(state=>state.system.info?.demoMode===true);
  const [items,setItems]=useState<SpecDeploymentSummary[]>([]),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  const [results,setResults]=useState<Record<number,string>>({});
  const resultsRef=useRef(results);resultsRef.current=results;
  const target=useRef<string|null>(null);const batchScope=useRef<string|null>(null);const inFlight=useRef(false);
  useEffect(()=>{
    if(!open||inFlight.current)return;
    if(batchScope.current===scopeKey && target.current===executionTarget(store.getState()) && Object.keys(resultsRef.current).length) return;
    const token=getToken();if(!token)return;
    let active=true;setLoading(true);setError(null);setResults({});target.current=executionTarget(store.getState());
    void fetchSpecDeployments(token).then(rows=>{if(active)setItems(rows.filter(row=>row.status==='running'||row.status==='starting'));}).catch(reason=>{if(active)setError(reason instanceof Error?reason.message:String(reason));}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[open,scopeKey,getToken,store]);
  const stop=async()=>{
    if(inFlight.current||demo)return;batchScope.current=scopeKey;inFlight.current=true;setBusy(true);setError(null);
    try{for(const item of items){if(results[item.deploymentId]==='stopped')continue;const token=getToken();if(!token||target.current!==executionTarget(store.getState()))throw new Error(wt("登录会话或执行账户已变化，请关闭后重新确认目标。"));try{await stopSpecDeployment(token,item.deploymentId);setResults(current=>({...current,[item.deploymentId]:'stopped'}));}catch(reason){setResults(current=>({...current,[item.deploymentId]:reason instanceof Error?reason.message:String(reason)}));}}}
    catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
    finally{inFlight.current=false;setBusy(false);}
  };
  const remaining=items.filter(item=>results[item.deploymentId]!=='stopped').length;
  return <Modal open={open} onClose={onClose} title={wt("停止全部策略")} subtitle={wt("仅停止运行部署的新信号；已有持仓、挂单与退出保护按现有业务流程处理。")} footer={<><button type="button" className={styles.secondary} onClick={onClose}>{wt("关闭")}</button><button type="button" className={styles.stop} disabled={loading||busy||demo||!remaining} onClick={()=>void stop()}>{busy?wt("正在停止…"):wt('确认停止 {{count}} 个部署',{count:remaining})}</button></>}>
    <p>{wt("请确认以下当前账户的运行部署。关闭弹窗后，在途请求仍会完成；重新打开可查看当前结果。")}</p>{error?<p role="alert">{error}</p>:null}{loading?<p role="status">{wt("正在读取运行部署…")}</p>:<table className={styles.table}><thead><tr><th>{wt("部署")}</th><th>{wt("品种")}</th><th>{wt("状态 / 结果")}</th></tr></thead><tbody>{items.map(item=><tr key={item.deploymentId}><td>{item.packageName} · #{item.deploymentId}</td><td>{item.symbolOverride??item.symbol??'—'}</td><td>{results[item.deploymentId]==='stopped'?wt('已停止'):results[item.deploymentId]??item.status}</td></tr>)}{!items.length?<tr><td colSpan={3}>{wt("当前没有运行中的策略部署。")}</td></tr>:null}</tbody></table>}
  </Modal>;
}
