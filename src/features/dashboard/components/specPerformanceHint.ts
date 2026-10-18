interface PerformanceEvidence {
  quality?: { status: string };
  reportingScope?: { policy: string; hasMatchedTrades: boolean } | null;
}

export function specPerformanceHint(value: PerformanceEvidence | null, english: boolean): string | undefined {
  if (!value) return undefined;
  if (value.quality?.status === 'INCOMPLETE') {
    return english ? 'Unavailable: incomplete execution or fee data.' : '成交或费用数据不完整，暂无法计算。';
  }
  if (value.reportingScope?.policy === 'paper_matched_only') {
    if (!value.reportingScope.hasMatchedTrades) return english ? 'No matched closed trades in this range.' : '此期间没有可配对的已平仓交易。';
    return english ? 'PAPER realized PnL from matched quantities and allocated fees; excludes unmatched quantities and open positions.' : 'PAPER 已实现盈亏按已配对数量及分摊费用计算，不含未配对数量和未平仓持仓。';
  }
  return undefined;
}
