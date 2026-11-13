import {useEffect,useState} from 'react';
import {fetchSpecPackages, type SpecPackageSummary} from '@services/specApi';
import {resolveRequestUrl} from '@services/config';
import styles from './screeners.module.css';
import Modal from '@components/modals/Modal';

interface Binding {bindingId:string;packageId:number;versionId:number;strategyName:string;versionLabel:string;enabled:boolean;revision:number}
async function request<T>(token:string,path:string,signal?:AbortSignal,body?:unknown):Promise<T> {
  const response=await fetch(resolveRequestUrl(`/spec/screener-bindings${path}`),{signal,
    method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined});
  if(!response.ok){const error=await response.json();throw new Error(String(error.detail??'绑定请求失败'));}
  return response.json() as Promise<T>;
}

export default function ScreenerStrategyBindings({token,screenerId,initialPackageId}:{token:string;screenerId:string;initialPackageId?:number}) {
  const [items,setItems]=useState<Binding[]>([]),[packages,setPackages]=useState<SpecPackageSummary[]>([]);
  const [selected,setSelected]=useState<number[]>(initialPackageId?[initialPackageId]:[]),[editing,setEditing]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  const [message,setMessage]=useState('');
  useEffect(()=>{const controller=new AbortController();setError(null);
    request<{items:Binding[]}>(token,`?${new URLSearchParams({screenerId})}`,controller.signal)
      .then(response=>{if(!controller.signal.aborted)setItems(response.items);})
      .catch(reason=>{if(!controller.signal.aborted)setError(String(reason.message));});
    return()=>controller.abort();
  },[token,screenerId]);
  useEffect(()=>{if(!editing)return;const controller=new AbortController();
    fetchSpecPackages(token).then(response=>{if(!controller.signal.aborted)setPackages(response.filter(p=>p.usage==='SCREENER'&&p.latestVersionId));})
      .catch(reason=>{if(!controller.signal.aborted)setError(String(reason.message));});
    return()=>controller.abort();
  },[editing,token]);
  async function save(){if(busy||!selected.length)return;setBusy(true);setError(null);setMessage('');
    try {for(const id of selected){const pkg=packages.find(p=>p.id===id);if(!pkg?.latestVersionId)throw new Error('策略版本不可用，请重新读取');
      const response=await request<{items:Binding[]}>(token,'',undefined,{screenerId,packageId:id,versionId:pkg.latestVersionId});setItems(response.items);}
      setMessage('绑定已保存；自动交易保持关闭。');setEditing(false);
    } catch(reason){setError(reason instanceof Error?reason.message:String(reason));}finally{setBusy(false);}}
  return <div className={styles.actionPanel}>
    <section className={styles.actionCard}><strong>交易策略</strong>
      <p>绑定数量不限。每个绑定固定策略版本，选股规则与交易组合回测一致；保存绑定不会启动自动交易。</p>
      {items.map(item=><div key={item.bindingId}><strong>{item.strategyName} · {item.versionLabel}</strong><span> · {item.enabled?'已启用':'自动交易关闭'}</span></div>)}
      {!items.length&&<p>尚未绑定 Screener 专用策略。</p>}
      <button type="button" className={styles.primaryButton} onClick={()=>setEditing(true)}>设置交易策略</button>
      <Modal open={editing} onClose={()=>setEditing(false)} title="设置交易策略" subtitle="保存绑定不会启用自动交易，绑定策略数量不限。" size="lg">
        <p id="screener-binding-help">选择已生成的 Screener 专用策略。普通策略需先转换为动态标的模板。新版本不会覆盖已有绑定。</p>
        <div><button type="button" onClick={()=>setSelected(packages.map(p=>p.id))}>全选</button><button type="button" onClick={()=>setSelected([])}>清空</button><span>已选 {selected.length} 项</span></div>
        {packages.map(pkg=><label key={pkg.id}><input type="checkbox" aria-describedby="screener-binding-help" checked={selected.includes(pkg.id)} onChange={event=>setSelected(event.target.checked?[...selected,pkg.id]:selected.filter(id=>id!==pkg.id))}/>{pkg.name} · {pkg.latestVersionLabel}</label>)}
        {!packages.length&&<p>暂无可绑定的专用策略版本。请在 Copilot 中生成并采用策略。</p>}
        <button type="button" className={styles.primaryButton} disabled={busy||!selected.length} onClick={()=>void save()}>{busy?'正在保存':'保存绑定（不启用交易）'}</button>
      </Modal>
    </section>
    <section className={styles.actionCard}><strong>共享选股规则</strong><p>正常交易时段开盘起每20分钟检查；同日不同轮次出现至少3次，且当前轮仍可见；按排名和标的标识排序，每天最多3只，名额不回收。</p><p>3只限制属于选股规则，不限制绑定策略数量。状态为待补字段的候选按现有报表口径处理，真实交易还须通过行情与风险检查。</p></section>
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
  </div>;
}
