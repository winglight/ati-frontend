import {useState,type ReactNode} from 'react';
import {wt,useWorkbenchLocale} from '@i18n/workbench';
import {displayedPositionStop,manualProtectionNotAppliedReason,readManualProtectionActivation} from '@pages/dashboardExitTargets';
import {useTranslation} from '@i18n';
import type {PositionItem,SymbolInfo} from '@features/dashboard/types';
import type {StrategyPositionExitSummary} from '@services/riskApi';
import {formatPriceWithTick} from '@features/dashboard/utils/priceFormatting';
import Modal from './Modal';
import PositionProtectionEditor,{type SavePositionProtection} from './PositionProtectionEditor';
import styles from './PositionDetailModal.module.css';
type Target={sl:number|null;tp:number|null;strategyPositions?:StrategyPositionExitSummary[]};
export default function PositionDetailModal({position,symbols,target,atr,onClose,actions,onSaveProtection,onRefreshProtection}:{position:PositionItem;symbols:SymbolInfo[];target:Target|null;atr:number|null;onClose:()=>void;actions:ReactNode;onSaveProtection?:SavePositionProtection;onRefreshProtection?:()=>void}){
  useWorkbenchLocale();
  const {t}=useTranslation();
  const [tab,setTab]=useState<'overview'|'risk'|'context'>('overview');
  const price=(value:number|null|undefined)=>value==null?'—':formatPriceWithTick(value,position.symbol,{tickSize:symbols.find(item=>item.symbol===position.symbol)?.tickSize});
  const owners=target?.strategyPositions??[];
  const editableOwners=onSaveProtection?owners.filter(row=>row.price_editable===true):[];
  const stop=displayedPositionStop(target?.sl,owners.length===1?owners[0]:null);
  return <Modal open onClose={onClose} title={wt('{{symbol}} · 持仓详情',{symbol:position.localSymbol??position.symbol})} subtitle={`${position.direction==='long'?wt('多'):wt('空')} · ${position.secType??'—'}`} size="default" footer={<><a className={styles.link} href={`/orders?symbol=${encodeURIComponent(position.symbol)}`}>{wt('查看品种委托')}</a><button type="button" className={styles.button} onClick={onClose}>{wt('关闭')}</button></>}>
    <div className={styles.tabs} role="tablist" aria-label={wt('持仓详情栏目')}>{(['overview','risk','context'] as const).map((id,index)=><button type="button" role="tab" aria-selected={tab===id} key={id} onClick={()=>setTab(id)}>{[wt('持仓概览'),wt('风险与退出'),wt('归属与诊断')][index]}</button>)}</div>
    {tab==='overview'?<>
      <div className={styles.pnl}><span>{wt('持仓浮盈亏')}</span><strong data-tone={position.pnl>=0?'positive':'negative'}>{position.pnl>=0?'+':''}{position.pnl.toFixed(2)}</strong></div>
      <div className={styles.metrics}><div><span>{wt('数量')}</span><strong>{Math.abs(position.quantity)}</strong></div><div><span>{wt('均价')}</span><strong>{price(position.avgPrice)}</strong></div><div><span>{wt('价格')}</span><strong>{price(position.markPrice)}</strong></div><div><span>{wt('合约乘数')}</span><strong>{position.multiplier??'—'}</strong></div></div>
      <dl className={styles.facts}><dt>{stop.source==='recorded'?t('dashboard.positions.sl_last_recorded'):wt('止损')}</dt><dd>{price(stop.price)}</dd>{stop.pending!=null?<><dt>{t('dashboard.positions.sl_saved_pending')}</dt><dd>{price(stop.pending)}</dd></>:null}<dt>{wt('止盈')}</dt><dd>{price(target?.tp)}</dd><dt>ATR</dt><dd>{price(atr)}</dd><dt>{wt('行情时间')}</dt><dd>{position.marketPriceUpdatedAt??'—'}</dd><dt>{wt('开仓时间')}</dt><dd>{position.positionOpenedAt??'—'}</dd></dl>
      <section className={styles.section}><h3>{wt('持仓归属')}</h3>{owners.length?owners.map(owner=><div className={styles.row} key={owner.position_id}><strong>{owner.strategy_name}</strong><span>{owner.position_qty} · {price(owner.avg_cost)}</span></div>):<p>{wt('账户净持仓不代表策略归属；当前没有已验证的策略持仓分配。')}</p>}</section>
    </>:tab==='risk'?<section className={styles.legacyActions}>{actions}</section>:<dl className={styles.facts}><dt>{wt('当前账户')}</dt><dd>{position.accountId??'—'}</dd><dt>{wt('合约')}</dt><dd>{position.localSymbol??position.symbol}</dd><dt>{wt('合约 ID')}</dt><dd>{position.contractId??'—'}</dd><dt>{wt('持仓 ID')}</dt><dd>{position.id}</dd><dt>{wt('数量')}</dt><dd>{position.quantity}</dd></dl>}
    {tab!=='context'&&owners.map(row=>{
      const reason=manualProtectionNotAppliedReason(row);
      const status=readManualProtectionActivation(row.manual_protection_activation);
      return reason||status?.state==='active'?<p key={row.position_id} role="status">
        {owners.length>1&&row.strategy_name+' · '}{t(reason??'dashboard.positions.manual_protection.active')}
      </p>:null;
    })}
    {onSaveProtection&&tab!=='context'&&<section className={styles.section} aria-label={t('dashboard.positions.protection_title')}>
      <h3>{t('dashboard.positions.protection_title')}</h3>
      {onRefreshProtection&&<button className={styles.button} type="button" onClick={onRefreshProtection}>
        {t('dashboard.positions.protection_refresh')}
      </button>}
      {editableOwners.length ? editableOwners.map(row=><div key={row.position_id}>
        {owners.length>1&&<p>{row.strategy_name} · {row.position_qty}</p>}
        <PositionProtectionEditor row={row} onSave={onSaveProtection}/>
      </div>) : <p>{t('dashboard.positions.protection_unavailable')}</p>}
    </section>}
  </Modal>;
}
