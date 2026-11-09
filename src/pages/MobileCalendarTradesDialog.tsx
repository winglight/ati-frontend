import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useEffect, useState } from 'react';
import Modal from '@components/modals/Modal';
import { useTranslation } from '@i18n';
import { getPnLCalendarTrades, type PnLCalendarDayAggregate, type PnLCalendarTrade } from '@services/pnlCalendarApi';
import { buildTradeDetailRows } from './pnl-calendar/tradeDetails';
import styles from './MobileMonitorPage.module.css';

export default function MobileCalendarTradesDialog({ date, day, token, onClose }: {
  date: string; day?: PnLCalendarDayAggregate; token: string; onClose: () => void;
}) {
  useWorkbenchLocale();
  const { i18n } = useTranslation();
  const zh = (i18n.resolvedLanguage ?? i18n.language).startsWith('zh');
  const L = (en: string, cn: string) => zh ? cn : en;
  const [trades, setTrades] = useState<PnLCalendarTrade[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setTrades(null); setError(null);
    const load = async () => {
      const symbols = [...new Set(day?.groups.map(group => group.symbol) ?? [])];
      if (!symbols.length) return day?.trades ?? [];
      const pages = await Promise.all(symbols.map(symbol => getPnLCalendarTrades(token, { date, symbol }, controller.signal)));
      return pages.flatMap(page => page.trades);
    };
    void load().then(rows => { if (!controller.signal.aborted) setTrades(rows); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => controller.abort();
  }, [date, day, token]);
  const rows = buildTradeDetailRows((trades ?? []).filter(trade => trade.TradeDate === date));
  return <Modal open title={`${date} · ${L('Daily trades', wt("当日交易"))}`} onClose={onClose} size="lg">
    <p>{L('New York trading date. Entry and exit allocations from the same identified trading cycle appear once. Partial exits retain their realized PnL for this day.', wt("按纽约交易日显示。同一已识别交易轮次的开平仓合并为一条；部分平仓只计入当日已实现 PnL。"))}</p>
    {error ? <p role="alert">{error}</p> : trades === null ? <p role="status">{L('Loading daily trades…', wt("正在加载当日交易…"))}</p> : !rows.length ? <p>{L('No matched realized trades on this date.', wt("该日期没有已匹配的已实现交易。"))}</p> : <div className={styles.dailyTradesTable}><table><thead><tr><th>Symbol</th><th>{L('Quantity', wt("数量"))}</th><th>{L('Strategy', wt("策略"))}</th><th>PnL</th></tr></thead><tbody>{rows.map(row => <tr key={row.detailKey}><td>{row.Symbol}{row.detailStatus !== 'completed' && <small>{row.detailStatus === 'partial' ? L('Partial exit', wt("部分平仓")) : L('Matched segment', wt("成交片段"))}</small>}</td><td>{row.Quantity}</td><td>{row.AttributedStrategyNames?.join(' · ') || row.StrategyName || row.Strategy || '—'}</td><td className={row.FifoPnlRealized >= 0 ? styles.positive : styles.negative}>{row.FifoPnlRealized.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>)}</tbody></table></div>}
  </Modal>;
}
