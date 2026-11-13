import {useTranslation} from '@i18n';
import type {ScreenerStrategyContract} from '@services/specApi';
import styles from '../SpecRuntimePage.module.css';

/** Render the saved, versioned execution contract rather than a fixture summary. */
export default function ScreenerStrategyRules({contract}: {contract: ScreenerStrategyContract}) {
  const {i18n} = useTranslation();
  const l = (en: string, zh: string) => (i18n.resolvedLanguage ?? i18n.language).startsWith('en') ? en : zh;
  const {parameters: p, risk: r} = contract;
  const entry = contract.pattern === 'ORB15' ? [
    l('Freeze the high of the first three regular-session bars (09:30–09:45).', '冻结正常交易时段前三根 K 线（09:30–09:45）的最高价。'),
    l('After selection, a completed bar must close above the frozen high and session VWAP.', '入选后，完整 K 线收盘高于冻结高点及当日 VWAP。'),
    l(`Stop: previous completed bar low minus ${p.stopAtrBuffer} ATR.`, `止损：前一根完整 K 线低点减 ${p.stopAtrBuffer} ATR。`)
  ] : contract.pattern === 'VWAP_FIRST_PULLBACK' ? [
    l('The previous three closes must be above their session VWAP; current VWAP must exceed VWAP ten minutes earlier.', '此前三根收盘均在各自 VWAP 上方，当前 VWAP 高于十分钟前。'),
    l('Use the first qualifying VWAP touch after selection. The next one or two bars must close above VWAP and the previous bar high.', '使用入选后第一次合格的 VWAP 回踩；随后一至两根收盘须高于 VWAP 及前一根高点。'),
    l(`Stop: touch-through-recovery low minus ${p.stopAtrBuffer} ATR. Target must fit below the prior session high.`, `止损：回踩至恢复期间最低点减 ${p.stopAtrBuffer} ATR；前高必须提供目标收益空间。`),
    l('An expired first touch consumes the opportunity; later touches are not substituted.', '首次回踩两根内未恢复即耗尽机会，不用后续回踩替代。')
  ] : [
    l(`Three rising bars gain at least ${p.riseAtr} ATR, followed by three consolidation bars within ${p.consolidationAtr} ATR, closing above VWAP.`, `三根上涨幅度至少 ${p.riseAtr} ATR，随后三根整理振幅不超过 ${p.consolidationAtr} ATR，整理收盘在 VWAP 上方。`),
    l(`Freeze the six-bar high and consolidation low. The next two bars must break the high on at least ${p.breakoutVolumeMultiple}× consolidation average volume.`, `冻结这六根的高点与整理低点；随后两根内收盘突破高点，成交量至少为整理均量的 ${p.breakoutVolumeMultiple} 倍。`),
    l(`Stop: frozen consolidation low minus ${p.stopAtrBuffer} ATR. Active ranges never redraw; expired ranges require a new nonoverlapping formation.`, `止损：冻结整理低点减 ${p.stopAtrBuffer} ATR。有效区间不重画；过期后等待新的不重叠形态。`)
  ];
  const values = [
    [l('Entry window · New York', '入场时段 · 纽约'), `[${p.entryStart}, ${p.entryEnd})`],
    [l('Per-trade loss · USD', '单笔预计损失 · USD'), `≤ ${r.perTradeLoss}`],
    [l('Position notional · USD', '持仓金额 · USD'), `≤ ${r.maxNotional}`],
    [l('Account daily loss · USD', '账户日亏损 · USD'), String(r.accountDailyLoss)],
    [l('Concurrent positions', '同时持仓上限'), String(r.maxPositions)],
    [l('Daily entries', '每日入场上限'), String(r.dailyEntries)],
    [l('Loss cooldown · minutes', '亏损冷却 · 分钟'), String(r.cooldownSeconds / 60)],
    [l('Stop after losses', '当日亏损停止次数'), String(r.lossCountStop)]
  ];
  return <section className={styles.subPanel} aria-label={l('Saved trading rules', '已保存交易规则')}>
    <p className={styles.sectionHint}>{l('Screener dedicated · dynamic instruments · ATI Trading System combination backtests', 'Screener 专用 · 动态标的 · ATI交易系统交易组合回测')}</p>
    <dl className={styles.ruleFields}>{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <h3 className={styles.sectionTitle}>{l('Entry and protective stop', '入场与止损')}</h3>
    <ul>{entry.map(rule => <li key={rule}>{rule}</li>)}</ul>
    <p>{l(`Execute at the next five-minute bar open. Skip if chase exceeds ${r.maxChaseAtr} ATR or stop distance exceeds ${r.maxStopAtr} ATR. Target: ${p.targetR}R from actual entry.`, `在下一根 5 分钟 K 线开盘执行。追价超过 ${r.maxChaseAtr} ATR 或止损距离超过 ${r.maxStopAtr} ATR 则放弃；按实际入场价设 ${p.targetR}R 目标。`)}</p>
    <p>{l(`Exit after a completed close below ${contract.pattern === 'VWAP_FIRST_PULLBACK' ? 'current VWAP' : 'the frozen breakout level'}, at protective stop/target, or ${p.flattenMinutesBeforeClose} minutes before the actual session close.`, `完整 K 线收盘跌破${contract.pattern === 'VWAP_FIRST_PULLBACK' ? '当前 VWAP' : '冻结突破位'}后退出；触发止损、止盈或实际收市前 ${p.flattenMinutesBeforeClose} 分钟退出。`)}</p>
    <p className={styles.sectionHint}>{l('Wilder ATR14; regular-session HLC3 VWAP. One proposal per selected instrument per day. Position and daily-entry limits are shared across the binding portfolio. Risk sizing includes fees and slippage; account loss includes unrealized P&L. Saving does not enable trading.', 'Wilder ATR14；正常时段 HLC3 VWAP。每个入选标的每日一次入场提议。仓位及日内次数在绑定组合内共享；风险定仓包含费用与滑点，账户日损包含未实现损益。保存不启用交易。')}</p>
    <details><summary>{l('Execution contract', '执行合同')}</summary><pre className={styles.pre}>{JSON.stringify(contract, null, 2)}</pre></details>
  </section>;
}
