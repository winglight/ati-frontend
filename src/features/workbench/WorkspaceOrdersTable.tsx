import {useTranslation} from '@i18n';
import {wt,useWorkbenchLocale} from '@i18n/workbench';
import type {OrderItem} from '@features/dashboard/types';
import {resolveOrderActionStatus,resolveOrderSourceLabel} from '@utils/orderLabels';
import {formatLocalDateTime} from '@utils/dateTime';
import styles from './WorkspaceTable.module.css';

export function orderActionLabel(order:OrderItem){
  const effect=order.positionEffect?.trim().toLowerCase();
  const reason=order.exitReasonSemantic?.trim().toLowerCase();
  const knownEffect=['open','entry','close','reduce','reverse','exit'].includes(effect??'')||['intent','exit'].includes(order.executionKind??'');
  const knownReason=['take_profit','take-profit','stop_loss','stop-loss','timeout','time','session_close'].includes(reason??'');
  return reason&&!knownReason?order.exitReasonSemantic:knownEffect||knownReason?resolveOrderActionStatus(order):order.positionEffect||'—';
}

export default function WorkspaceOrdersTable({orders,onSelectSymbol,onViewDetail,onCancel,selectedDeploymentId}:{orders:OrderItem[];onSelectSymbol:(symbol:string)=>void;onViewDetail:(order:OrderItem)=>void;onCancel?:(order:OrderItem)=>void;selectedDeploymentId?:number}){
  useWorkbenchLocale();const {t,i18n}=useTranslation();
  if(!orders.length)return <div className={styles.empty}>{t('dashboard.orders.empty')}</div>;
  return <table className={styles.table} aria-label={wt('账户订单')}><thead><tr>
    <th>{wt('品种 / 方向')}</th><th>{wt('状态')}</th><th className={styles.numeric}>{wt('成交 / 委托')}</th><th className={styles.numeric}>{wt('价格')}</th><th>{wt('类型')}</th><th className={styles.numeric}>PnL</th><th className={styles.numeric}>{wt('手续费')}</th><th>{wt('开平仓 / 退出原因')}</th><th>{wt('策略')}</th><th>{wt('时间')}</th><th>{wt('操作')}</th>
  </tr></thead><tbody>{orders.map(order=>{
    const pnl=order.pnl,price=order.fillPrice??order.limitPrice??order.stopPrice??order.price;
    const time=order.status==='filled'?order.executedAt??order.createdAt??order.updatedAt:order.createdAt??order.updatedAt;
    const source=order.strategyName?.trim()||order.strategy?.trim()||resolveOrderSourceLabel(order)||'—';
    return <tr key={order.id} className={selectedDeploymentId!=null&&order.deploymentId===selectedDeploymentId?styles.linked:undefined}>
      <td><button type="button" className={styles.symbol} onClick={()=>onSelectSymbol(order.symbol)}>{order.symbol}</button><span className={styles.badge} data-tone={order.side==='buy'?'positive':'negative'}>{order.side==='buy'?wt('买'):wt('卖')}</span></td>
      <td title={`#${order.id}`}>{t(`orders.status.${order.status}`)}</td>
      <td className={styles.numeric}>{order.filled} / {order.quantity}</td><td className={styles.numeric}>{price==null?'—':price.toLocaleString(i18n.language,{maximumFractionDigits:6})}</td><td>{order.type==='market'?'MKT':order.type==='stop'?'STP':'LMT'}</td>
      <td className={`${styles.numeric} ${pnl!=null&&pnl>0?styles.positive:pnl!=null&&pnl<0?styles.negative:''}`}>{pnl==null?'—':`${order.pnlEstimated?'≈':''}${pnl>0?'+':''}${pnl.toFixed(2)}`}</td>
      <td className={styles.numeric}>{order.commission==null?'—':(order.commission===0?0:order.commission).toLocaleString(i18n.language,{maximumFractionDigits:8})}</td>
      <td>{orderActionLabel(order)}</td><td title={source} className={styles.strategy}>{source}</td>
      <td><time dateTime={time??undefined}>{formatLocalDateTime(time,i18n.language,true)}</time></td>
      <td><button type="button" onClick={()=>onViewDetail(order)}>{wt('详情')}</button>{onCancel&&(order.status==='working'||order.status==='pending')?<button type="button" onClick={()=>onCancel(order)}>{wt('撤单')}</button>:null}</td>
    </tr>;
  })}</tbody></table>;
}
