import { buildDailyLogDefaults } from './dailyLogDefaults.js';

const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) throw new Error(`${message}: expected ${expected}, received ${actual}`);
};
let feelingCalls = 0;
const deriveFeeling = () => { feelingCalls += 1; return 'derived'; };
const staleDay = { tradeCount: 3, netPnl: 25, trades: [{ TransactionID: 'fill-1' }] };
for (const day of [undefined, staleDay]) {
  const unavailable = buildDailyLogDefaults('2026-10-01', day, false, deriveFeeling);
  assertEqual(unavailable.tradesCount, null, 'Loading/incomplete/failed overview must leave daily count unavailable');
  assertEqual(unavailable.overallFeeling, '', 'Unavailable data must not infer flat/empty-day sentiment');
  assertEqual(unavailable.associatedTrades.length, 0, 'Stale trades must not populate a new daily log');
}
assertEqual(feelingCalls, 0, 'Unavailable data must never derive a journal feeling from zero or stale PnL');
const empty = buildDailyLogDefaults('2026-10-01', undefined, true, deriveFeeling);
assertEqual(empty.tradesCount, 0, 'A complete period may retain a genuine zero-trade day');
const complete = buildDailyLogDefaults('2026-10-01', staleDay, true, deriveFeeling);
assertEqual(complete.tradesCount, 3, 'Available daily trade count must be preserved');
assertEqual(complete.overallFeeling, 'derived', 'Available data may derive daily feeling');
assertEqual(complete.associatedTrades[0], 'fill-1', 'Available associated trade IDs must be preserved');
console.log('Daily journal availability defaults tests passed');
