import {useEffect, useState} from 'react';
import {useTranslation} from '@i18n';
import {wt,useWorkbenchLocale} from '@i18n/workbench';
import type {OrderItem} from '@features/dashboard/types';
import {resolveOrderActionStatus,resolveOrderSourceLabel} from '@utils/orderLabels';
import {formatLocalDateTime} from '@utils/dateTime';
import styles from './WorkspaceTable.module.css';
import {formatOrderAge, formatOrderNumber, orderDeploymentId, orderExecutionTime, orderStrategyName, type OrderDeploymentNames} from './orderTablePresentation';

export function orderActionLabel(order:OrderItem){
  return resolveOrderActionStatus(order, '—');
}

export default function WorkspaceOrdersTable({orders,onSelectSymbol,onViewDetail,onCancel,selectedDeploymentId,deploymentNames={}}:{orders:OrderItem[];onSelectSymbol:(symbol:string)=>void;onViewDetail:(order:OrderItem)=>void;onCancel?:(order:OrderItem)=>void;selectedDeploymentId?:number;deploymentNames?:OrderDeploymentNames}){
  useWorkbenchLocale();const {t,i18n}=useTranslation();
  const [now, setNow] = useState(Date.now);
  const hasOrders = orders.length > 0;
  useEffect(() => {
    if (!hasOrders) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasOrders]);
  if(!orders.length)return <div className={styles.empty}>{t('dashboard.orders.empty')}</div>;
  return <table className={`${styles.table} ${styles.ordersTable}`} aria-label={wt('账户订单')}><thead><tr>
    <th>ID</th><th>{wt('已下单时间')}</th><th>{wt('品种/方向')}</th><th>{wt('状态')}</th><th className={styles.numeric}>{wt('成交/数量')}</th><th className={styles.numeric}>{wt('价格')}</th><th>{wt('类型')}</th><th className={styles.numeric}>PnL</th><th className={styles.numeric}>{wt('费用')}</th><th>{wt('动作/原因')}</th><th>{wt('成交时间')}</th><th>{wt('订单策略')}</th><th>{wt('委托时间')}</th><th>{wt('操作')}</th>
  </tr></thead><tbody>{orders.map(order=>{
    const pnl=order.pnl,price=order.fillPrice??order.limitPrice??order.stopPrice??order.price;
    const executedAt=orderExecutionTime(order),createdAt=order.createdAt;
    const deploymentId=orderDeploymentId(order);
    const name=orderStrategyName(order)||(deploymentId==null?null:deploymentNames[deploymentId]);
    const source=name||(deploymentId==null?resolveOrderSourceLabel(order):wt('未知策略'));
    const sourceTitle=deploymentId==null?source:`${source} #${deploymentId}`;
    return <tr key={order.id} className={selectedDeploymentId!=null&&deploymentId===selectedDeploymentId?styles.linked:undefined}>
      <td className={styles.orderId} title={order.id}>{order.id}</td>
      <td title={formatLocalDateTime(createdAt,i18n.language,true)}>{formatOrderAge(createdAt, now, i18n.language)}</td>
      <td><button type="button" className={styles.symbol} onClick={()=>onSelectSymbol(order.symbol)}>{order.symbol}</button><span className={styles.badge} data-tone={order.side==='buy'?'positive':'negative'}>{order.side==='buy'?wt('买'):wt('卖')}</span></td>
      <td title={`#${order.id}`}>{t(`orders.status.${order.status}`)}</td>
      <td className={styles.numeric}>{formatOrderNumber(order.filled,i18n.language,true)} / {formatOrderNumber(order.quantity,i18n.language,true)}</td><td className={styles.numeric}>{formatOrderNumber(price,i18n.language)}</td><td>{order.type==='market'?'MKT':order.type==='stop'?'STP':'LMT'}</td>
      <td className={`${styles.numeric} ${pnl!=null&&pnl>0?styles.positive:pnl!=null&&pnl<0?styles.negative:''}`}>{pnl==null||!Number.isFinite(pnl)?'—':`${order.pnlEstimated?'≈':''}${pnl>=0.0005?'+':''}${formatOrderNumber(pnl,i18n.language)}`}</td>
      <td className={styles.numeric}>{formatOrderNumber(order.commission,i18n.language)}</td>
      <td>{orderActionLabel(order)}</td>
      <td className={styles.orderTime}><time dateTime={executedAt??undefined}>{formatLocalDateTime(executedAt,i18n.language,true)}</time></td>
      <td title={sourceTitle}><span className={styles.orderStrategy}><span className={styles.orderStrategyName}>{source}</span>{deploymentId==null?null:<span className={styles.orderDeployment}>#{deploymentId}</span>}</span></td>
      <td className={styles.orderTime}><time dateTime={createdAt??undefined}>{formatLocalDateTime(createdAt,i18n.language,true)}</time></td>
      <td><button type="button" onClick={()=>onViewDetail(order)}>{wt('详情')}</button>{onCancel&&(order.status==='working'||order.status==='pending')?<button type="button" onClick={()=>onCancel(order)}>{wt('撤单')}</button>:null}</td>
    </tr>;
  })}</tbody></table>;
}



