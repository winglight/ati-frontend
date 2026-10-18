interface LogDay {
  tradeCount: number;
  netPnl: number;
  trades: Array<{ TransactionID: string }>;
}

export const buildDailyLogDefaults = (
  date: string,
  day: LogDay | null | undefined,
  performanceAvailable: boolean,
  deriveOverallFeeling: (netPnl: number, tradeCount: number) => string
) => {
  // An unavailable overview must leave journal fields blank, not seed a
  // zero-trade/flat day. Existing saved values and manual edits remain usable.
  if (!performanceAvailable) {
    return { date, tradesCount: null, overallFeeling: '', associatedTrades: [] as string[] };
  }
  const tradeCount = day?.tradeCount ?? 0;
  const netPnl = day?.netPnl ?? 0;
  return {
    date,
    tradesCount: tradeCount,
    overallFeeling: deriveOverallFeeling(netPnl, tradeCount),
    associatedTrades: day?.trades.map((trade) => trade.TransactionID) ?? []
  };
};
