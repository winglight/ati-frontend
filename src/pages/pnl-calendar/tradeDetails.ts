import type { PnLCalendarTrade } from '@services/pnlCalendarApi';

export interface TradeDetailRow extends PnLCalendarTrade {
  detailKey: string;
  segmentCount: number;
  detailStatus: 'completed' | 'partial' | 'segment';
}

const validTime = (value: string | null | undefined): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));
const validDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const hasIdentity = (trade: PnLCalendarTrade) => Boolean(trade.RoundTripID?.trim() && validDay(trade.TradeDate));
const sumKnown = (rows: PnLCalendarTrade[], key: 'Commission' | 'GrossPnlRealized' | 'TradeAmount'): number | null =>
  rows.every(row => typeof row[key] === 'number' && Number.isFinite(row[key]))
    ? rows.reduce((total, row) => total + (row[key] as number), 0) : null;
const union = (rows: PnLCalendarTrade[], key: 'AttributedStrategyIds' | 'AttributedStrategyNames') =>
  [...new Set(rows.flatMap(row => row[key] ?? []))];

/** Presentation only: combine allocations from the same canonical cycle and reporting day.
 * Missing identity stays an explicit segment; never guess from symbol or timestamps.
 * Partial realization remains visible and no other day's amounts enter a daily row.
 */
export function buildTradeDetailRows(trades: PnLCalendarTrade[]): TradeDetailRow[] {
  const groups = new Map<string, PnLCalendarTrade[]>();
  trades.forEach((trade, index) => {
    const identity = trade.RoundTripID?.trim();
    const key = hasIdentity(trade)
      ? JSON.stringify(['round', identity, trade.TradeDate, trade.Symbol, trade.Instrument, trade.PositionSide])
      : JSON.stringify(['segment', index, trade.TransactionID, trade.EntryTransactionID]);
    const group = groups.get(key);
    if (group) group.push(trade); else groups.set(key, [trade]);
  });
  return [...groups].map(([detailKey, rows]) => {
    const first = rows[0];
    const identified = hasIdentity(first);
    const closes = rows.map(row => row.DateTime).filter(validTime).sort((a, b) => Date.parse(a) - Date.parse(b));
    const opens = rows.map(row => validTime(row.RoundTripOpenDateTime) ? row.RoundTripOpenDateTime : row.OpenDateTime).filter(validTime).sort((a, b) => Date.parse(a) - Date.parse(b));
    return {
      ...first,
      detailKey,
      segmentCount: rows.length,
      detailStatus: !identified ? 'segment' : rows.every(row => row.RoundTripCompleted === true) ? 'completed' : 'partial',
      TransactionID: identified ? first.RoundTripID! : first.TransactionID,
      OpenDateTime: opens[0] ?? first.OpenDateTime,
      DateTime: closes[closes.length - 1] ?? first.DateTime,
      Quantity: rows.reduce((total, row) => total + row.Quantity, 0),
      FifoPnlRealized: rows.reduce((total, row) => total + row.FifoPnlRealized, 0),
      Commission: sumKnown(rows, 'Commission'),
      GrossPnlRealized: sumKnown(rows, 'GrossPnlRealized'),
      TradeAmount: sumKnown(rows, 'TradeAmount'),
      // Segment ROI ratios cannot be added or averaged without a common capital basis.
      NetRoi: rows.length === 1 ? first.NetRoi : null,
      AttributedStrategyIds: union(rows, 'AttributedStrategyIds'),
      AttributedStrategyNames: union(rows, 'AttributedStrategyNames'),
      PnlAllocation: rows.some(row => row.PnlAllocation === 'quantity') ? 'quantity' : first.PnlAllocation,
    };
  });
}
