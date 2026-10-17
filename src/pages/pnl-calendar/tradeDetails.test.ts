import { buildTradeDetailRows } from './tradeDetails';
import type { PnLCalendarTrade } from '@services/pnlCalendarApi';
const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const segment = (overrides: Partial<PnLCalendarTrade> = {}): PnLCalendarTrade => ({
  TransactionID: 'exit-1', EntryTransactionID: 'entry-1', RoundTripID: 'opaque-cycle-a',
  RoundTripOpenDateTime: '2026-10-15T14:00:00Z', RoundTripCloseDateTime: '2026-10-15T15:00:00Z', RoundTripCompleted: true,
  Symbol: 'QQQ', TradeDate: '2026-10-15', DateTime: '2026-10-15T15:00:00Z', OpenDateTime: '2026-10-15T14:00:00Z',
  Quantity: 40, FifoPnlRealized: 39, Commission: 1, GrossPnlRealized: 40,
  'Buy/Sell': 'Sell', PositionSide: 'Long', Instrument: 'STK', AttributedStrategyIds: ['owner-a'], AttributedStrategyNames: ['A'],
  ...overrides,
});
const fills = [segment(), segment({TransactionID:'exit-2'}), segment({TransactionID:'exit-3',Quantity:20,FifoPnlRealized:19,GrossPnlRealized:20})];
const before = JSON.stringify(fills);
const [row] = buildTradeDetailRows(fills);
assert(buildTradeDetailRows(fills).length===1 && row.Quantity===100 && row.FifoPnlRealized===97 && row.Commission===3 && row.GrossPnlRealized===100, '40+40+20 is one 100-share row with conserved fees/net/gross');
assert(row.segmentCount===3 && row.detailStatus==='completed' && row.NetRoi===null, 'Completed status and segment evidence; never sum ratios');
assert(JSON.stringify(fills)===before, 'Source accounting rows immutable');
assert(buildTradeDetailRows([...fills,segment({RoundTripID:'opaque-cycle-b'})]).length===2,'Same symbol/time different round never merges');
assert(buildTradeDetailRows([segment({RoundTripID:null}),segment({RoundTripID:null})]).length===2,'Missing identity never guesses; duplicate transaction IDs remain distinct');
const partial=buildTradeDetailRows([segment({RoundTripCompleted:false,RoundTripCloseDateTime:null})])[0];
assert(partial.detailStatus==='partial'&&partial.Quantity===40,'Partial closes stay visible without inventing a completed trade');
const days=buildTradeDetailRows([segment({RoundTripCompleted:false}),segment({TradeDate:'2026-10-16',DateTime:'2026-10-16T15:00:00Z',Quantity:60,FifoPnlRealized:120})]);
assert(days.length===2&&days[0].FifoPnlRealized===39&&days[1].FifoPnlRealized===120,'Cross-day cycle cannot backfill other-day PnL');
const multi=buildTradeDetailRows([segment({EntryTransactionID:'entry-a'}),segment({EntryTransactionID:'entry-b',OpenDateTime:'2026-10-15T14:30:00Z',AttributedStrategyNames:['B'],AttributedStrategyIds:['owner-b']})])[0];
assert(multi.Quantity===80&&multi.OpenDateTime==='2026-10-15T14:00:00Z'&&multi.AttributedStrategyNames?.join(',')==='A,B','Multiple entries retain cycle open and attribution union');
const unknown=buildTradeDetailRows([segment(),segment({Commission:undefined,GrossPnlRealized:undefined})])[0];
assert(unknown.Commission===null&&unknown.GrossPnlRealized===null,'Unknown monetary components must not become invented zero');
assert(buildTradeDetailRows([segment(),segment({PositionSide:'Short'})]).length===2,'Inconsistent direction does not combine');


const invalidDate = buildTradeDetailRows([segment({TradeDate:'bad'}),segment({TradeDate:'bad'})]);
assert(invalidDate.length===2 && invalidDate.every(row=>row.detailStatus==='segment'),'Invalid reporting day cannot prove common daily identity');
const recoveredOpen = buildTradeDetailRows([segment({RoundTripOpenDateTime:'bad',OpenDateTime:'2026-10-15T14:30:00Z'}),segment({RoundTripOpenDateTime:'bad',OpenDateTime:'2026-10-15T14:00:00Z'})])[0];
assert(recoveredOpen.OpenDateTime==='2026-10-15T14:00:00Z','Malformed canonical open time falls back to earliest valid segment open');

console.log('BUG235 round detail grouping: 11 scenarios passed');
