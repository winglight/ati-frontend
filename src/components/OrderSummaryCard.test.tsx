import { renderToString } from 'react-dom/server';
import OrderSummaryCard from './OrderSummaryCard.js';
import type { OrderItem } from '../features/dashboard/types';
import { formatLocalDateTime } from '../utils/dateTime.js';
import { resolveOrderStrategyLabel } from '../utils/orderLabels.js';
import i18n from '../i18n/index.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const baseOrder: OrderItem = {
  id: 'order-1',
  adapterId: 'ibkr_paper',
  symbol: 'ES',
  side: 'buy',
  type: 'limit',
  quantity: 2,
  filled: 1,
  status: 'working',
  source: 'manual',
  updatedAt: '2024-06-15T12:34:56Z',
  createdAt: '2024-06-15T11:34:56Z',
  executedAt: null,
  account: 'DU123456',
  exchange: 'CME',
  secType: 'FUT',
  commission: 1.5,
  pnl: 12.34,
  realizedPnl: 5.67,
  unrealizedPnl: 6.67,
  strategy: 'strategy-alpha',
  strategyName: 'Alpha Strategy',
  limitPrice: 4200,
  price: 4200,
  fillPrice: null,
  orderSource: 'dashboard'
};

const makeOrder = (overrides: Partial<OrderItem>): OrderItem => ({
  ...baseOrder,
  ...overrides
});

const renderOrder = (order: OrderItem): string =>
  renderToString(<OrderSummaryCard order={order} onSelectSymbol={() => undefined} />);

await i18n.changeLanguage('zh');

const manualOrder = makeOrder({ source: 'manual', orderSource: 'dashboard' });
const manualRender = renderOrder(manualOrder);
assert(
  manualRender.includes('手动'),
  'Manual orders should display Manual origin label without prefix'
);
assert(
  manualRender.includes('买入 2 / 1 / 1'),
  'Order summary should keep side and quantity breakdown'
);
assert(
  !manualRender.includes('买入 2 / 1 / 1 ES'),
  'Order summary should no longer append the symbol after the quantity breakdown'
);
assert(
  manualRender.includes('@—') && !manualRender.includes('@4200.00'),
  'Partially filled orders with unknown execution prices must not show the limit as a fill'
);
assert(
  !manualRender.includes('LIMIT@4200.00'),
  'Fixed-price orders should no longer display the full order type label'
);

const marketPriceOrder = makeOrder({
  type: 'market',
  status: 'filled',
  fillPrice: 4200
});
const marketPriceRender = renderOrder(marketPriceOrder);
assert(
  marketPriceRender.includes('@4200.00'),
  'Market orders should still display the execution price'
);
assert(
  !marketPriceRender.includes('市价@4200.00'),
  'Market orders should no longer display the 市价 label before the price'
);

const filledStop = makeOrder({ type: 'stop', status: 'filled', quantity: 2, filled: 2,
  stopPrice: 29705.75, price: 29705.75, limitPrice: null, fillPrice: 29691 });
const filledStopRender = renderOrder(filledStop);
assert(filledStopRender.includes('@29691.00') && !filledStopRender.includes('@29705.75'),
  'Filled stop orders must display actual execution average rather than the planned stop threshold');
const unknownFilledPrice = renderOrder({ ...filledStop, fillPrice: null });
assert(!unknownFilledPrice.includes('@29705.75'), 'Missing execution evidence must not fall back to the stop threshold');
const filledLimit = renderOrder(makeOrder({ status: 'filled', filled: 2, fillPrice: 4198.5 }));
assert(filledLimit.includes('@4198.50') && !filledLimit.includes('@4200.00'),
  'Filled limit orders must display actual execution average rather than the opening limit');

const riskOrder = makeOrder({ source: 'risk', orderSource: 'risk', ruleId: 'TP' });
const riskRender = renderOrder(riskOrder);
assert(
  riskRender.includes('风控-止盈'),
  'Risk orders should display 风控 origin label derived from rule ID'
);

const sessionExit = makeOrder({ source: 'risk', orderSource: 'risk',
  ruleId: 'spec-ee:strategy:no_overnight_positions', positionEffect: 'CLOSE',
  exitReasonSemantic: 'session_close', status: 'filled', filled: 2 });
const sessionRender = renderOrder(sessionExit);
assert(sessionRender.includes('交易时段风控平仓') && !sessionRender.includes('止损'),
  'No-overnight liquidation must display its session reason rather than a default stop loss');
await i18n.changeLanguage('en');
assert(resolveOrderStrategyLabel(sessionExit) === 'Risk-Session Risk Exit',
  'Session risk origin should be localized in English');
await i18n.changeLanguage('zh');

const strategyIntentExitOrder = makeOrder({
  source: 'risk',
  orderSource: 'risk',
  ruleId: 'SL',
  strategy: 'brr',
  strategyName: '策略-Brr',
  notes: 'Strategy intent requested exit | market_auto_timeout'
});
const strategyIntentExitRender = renderOrder(strategyIntentExitOrder);
assert(
  strategyIntentExitRender.includes('策略-Brr') && !strategyIntentExitRender.includes('策略-策略-Brr'),
  'Risk-source strategy-intent exits should display the strategy name without duplicating the 策略 prefix'
);

const exitEngineOrder = makeOrder({
  source: 'risk',
  orderSource: 'risk',
  ruleId: 'Exit Rule: Atr',
  notes: 'Exit Rule: Atr | exit_config: {...} | strategy_exit_take_profit'
});
const exitEngineRender = renderOrder(exitEngineOrder);
assert(
  exitEngineRender.includes('EE'),
  'Exit-engine risk orders should display EE origin label'
);
assert(
  exitEngineRender.includes('退出-止盈'),
  'Exit-engine take-profit orders should display 退出-止盈 action label'
);

const exitEngineProfitableStopOrder = makeOrder({
  source: 'risk',
  orderSource: 'risk',
  ruleId: 'Exit Rule: Strategy EE',
  side: 'sell',
  fillPrice: 30693,
  positionEffect: 'CLOSE',
  exitReasonSemantic: 'take_profit',
  notes:
    'Strategy EE strategy_ee requested EXIT_POSITION: current_stop_crossed. LONG market price 30694.25 <= target threshold 30695.75'
});
const exitEngineProfitableStopRender = renderOrder(exitEngineProfitableStopOrder);
assert(resolveOrderStrategyLabel(exitEngineProfitableStopOrder) === '风控-止盈',
  'The execution details label must use the same take-profit classification as the list');
assert(
  exitEngineProfitableStopRender.includes('退出-止盈'),
  'Exit-engine stop-triggered exits above cost should display as take-profit orders'
);

const exitEngineNetLimitOrder = makeOrder({
  source: 'risk',
  orderSource: 'risk',
  ruleId: 'Exit Rule: Fixed Rr',
  notes:
    'Exit Rule: Fixed Rr | exit_config: {"stop_loss_mode":"offset","take_profit_mode":"rr"} | Position 8.00 breaches net limit 4.00 | strategy_exit'
});
const exitEngineNetLimitRender = renderOrder(exitEngineNetLimitOrder);
assert(
  exitEngineNetLimitRender.includes('平仓'),
  'Exit-engine net-limit orders should display 平仓 action label'
);
assert(
  !exitEngineNetLimitRender.includes('止损'),
  'Exit-engine net-limit orders should not be mislabeled as 止损'
);
assert(
  resolveOrderStrategyLabel(exitEngineNetLimitOrder).includes('风控-退出'),
  'Exit-engine risk orders should map strategy/rule label to 风控-退出'
);

const estimatedPnlOrder = makeOrder({ pnl: 12.34, pnlEstimated: true });
const estimatedPnlRender = renderOrder(estimatedPnlOrder);
assert(
  estimatedPnlRender.includes('[+12.34]'),
  'Estimated PnL should be wrapped by square brackets'
);

const strategyOrder = makeOrder({ source: 'strategy', orderSource: 'strategy' });
const strategyRender = renderOrder(strategyOrder);
assert(
  strategyRender.includes('Alpha Strategy') && !strategyRender.includes('策略-Alpha Strategy'),
  'Strategy orders should display the strategy name without the 策略 prefix'
);

const protectiveStopOrder = makeOrder({
  source: 'risk',
  orderSource: 'risk',
  ruleId: 'protective_stop',
  notes: 'auto_stop:loss_breach'
});
const protectiveStopRender = renderOrder(protectiveStopOrder);
assert(
  protectiveStopRender.includes('风控-止损（亏损超限）'),
  'Protective stop orders should append auto stop reason to origin label'
);

const unknownAutoStopOrder = makeOrder({
  source: 'strategy',
  orderSource: 'strategy',
  notes: 'auto_stop:custom_reason'
});
const unknownAutoStopRender = renderOrder(unknownAutoStopOrder);
assert(
  unknownAutoStopRender.includes('Alpha Strategy（自动止损（custom_reason））') &&
    !unknownAutoStopRender.includes('策略-Alpha Strategy（自动止损（custom_reason））'),
  'Orders with unknown auto stop reason should show the strategy name without the 策略 prefix'
);

const expectedTimestamp = formatLocalDateTime(baseOrder.createdAt, 'zh', true);
assert(
  strategyRender.includes(`时间 ${expectedTimestamp}`),
  'OrderSummaryCard should render created timestamp when not filled'
);

const filledTodayOrder = makeOrder({ status: 'filled', executedAt: new Date().toISOString() });
const filledTodayRender = renderOrder(filledTodayOrder);
assert(
  !filledTodayRender.includes('撤单'),
  'Filled orders should not render cancel button'
);
assert(
  filledTodayRender.includes('order-1'),
  'Filled orders should render the order ID tag'
);
assert(
  !filledTodayRender.includes('今天') && !filledTodayRender.includes('Today'),
  'Filled orders should no longer render executed-day tags'
);

const strategyStopLossOrder = makeOrder({
  source: 'strategy',
  orderSource: 'strategy',
  notes: 'buy_the_dip_exit_sl | strategy_exit'
});
const strategyStopLossRender = renderOrder(strategyStopLossOrder);
assert(
  strategyStopLossRender.includes('平仓-止损'),
  'Strategy orders with stop loss notes should display 平仓-止损'
);

const strategyTakeProfitOrder = makeOrder({
  source: 'strategy',
  orderSource: 'strategy',
  notes: 'buy_the_dip_exit_tp | strategy_exit'
});
const strategyTakeProfitRender = renderOrder(strategyTakeProfitOrder);
assert(
  strategyTakeProfitRender.includes('平仓-止盈'),
  'Strategy orders with take profit notes should display 平仓-止盈'
);

const explicitCloseEffectOrder = makeOrder({
  source: 'strategy',
  orderSource: 'strategy',
  notes: null,
  positionEffect: 'CLOSE'
});
const explicitCloseEffectRender = renderOrder(explicitCloseEffectOrder);
assert(
  explicitCloseEffectRender.includes('平仓'),
  'Orders with explicit CLOSE positionEffect should display 平仓'
);

const positionEffectCloseOrder = makeOrder({
  source: 'strategy',
  orderSource: 'strategy',
  notes: null,
  raw: {
    raw_payload: {
      position_effect: 'close'
    }
  }
});
const positionEffectCloseRender = renderOrder(positionEffectCloseOrder);
assert(
  positionEffectCloseRender.includes('平仓'),
  'Orders with explicit close position_effect should display 平仓'
);

console.log('OrderSummaryCard component test passed');

const longStrategyName = '超长策略名称 Long strategy name '.repeat(12).trim();
for (const [order, label] of [
  [makeOrder({ source: 'strategy', orderSource: 'strategy', positionEffect: 'OPEN' }), '开仓'],
  [makeOrder({ source: 'strategy', orderSource: 'strategy', positionEffect: 'CLOSE' }), '平仓'],
  [strategyStopLossOrder, '平仓-止损'],
  [strategyTakeProfitOrder, '平仓-止盈']
] as const) {
  const html = renderOrder({ ...order, strategyName: longStrategyName });
  assert(html.includes(`title="${longStrategyName}"`), 'Long strategy title must retain the full displayed name');
  assert(html.includes(`>${label}</span>`), `Long strategy must preserve the ${label} action`);
}

await i18n.changeLanguage('zh');
const canonicalRender=renderOrder(makeOrder({pnl:406.53,pnlSource:'canonical_ledger',pnlQuality:'AVAILABLE',brokerReportedPnl:813.06,commissionSource:'broker_reported'}));
assert(canonicalRender.includes('盈利 +406.53'),'card displays the canonical ledger value with the concise PnL label');
assert(canonicalRender.includes('费用 1.5') && !canonicalRender.includes('813.06'),'card uses the concise fee label and does not display broker PnL as canonical');
const missingRender=renderOrder(makeOrder({pnl:null,pnlSource:'canonical_ledger',pnlQuality:'UNAVAILABLE',brokerReportedPnl:813.06}));
assert(!missingRender.includes('813.06'),'missing ledger evidence cannot fall back to raw amount');

// BUG-328: compact card labels must not change the numbers, timestamp selection,
// or the more descriptive labels retained in the order detail modal.
for (const language of ['en', 'zh', 'en'] as const) {
  await i18n.changeLanguage(language);
  const labels = language === 'en'
    ? { pnl: 'PnL', fee: 'Fee', time: 'At', ledger: 'Ledger PnL ', brokerFee: 'Broker fee ', executed: 'Executed At', created: 'Created At' }
    : { pnl: '盈利', fee: '费用', time: '时间', ledger: '账本盈亏 ', brokerFee: '券商原始手续费 ', executed: '执行时间', created: '创建时间' };
  const timestamp = '2024-06-15T12:34:56Z';
  const variants: Array<{ order: OrderItem; pnl: string; fee: string; time: string | null | undefined }> = [
    {
      order: makeOrder({ status: 'filled', executedAt: timestamp, pnl: 406.53, pnlSource: 'canonical_ledger', brokerReportedPnl: 813.06, commission: -0.61, commissionSource: 'broker_reported' }),
      pnl: '+406.53', fee: '-0.61', time: timestamp
    },
    {
      order: makeOrder({ status: 'working', pnl: -12.34, pnlEstimated: true, commission: 0.000061 }),
      pnl: '[-12.34]', fee: '0.000061', time: baseOrder.createdAt
    },
    {
      order: makeOrder({ status: 'filled', executedAt: null, pnl: 0, commission: 0 }),
      pnl: '0.00', fee: '0', time: baseOrder.createdAt
    },
    {
      order: makeOrder({ status: 'filled', executedAt: timestamp, pnl: null, pnlSource: 'canonical_ledger', pnlQuality: 'UNAVAILABLE', brokerReportedPnl: 813.06, commission: null, commissionSource: 'broker_reported' }),
      pnl: '—', fee: '—', time: timestamp
    },
    {
      order: makeOrder({ status: 'pending', executedAt: timestamp, createdAt: null, pnl: null, commission: null }),
      pnl: '—', fee: '—', time: null
    }
  ];

  for (const { order, pnl, fee, time } of variants) {
    const html = renderOrder(order);
    assert(html.includes(`>${labels.pnl} ${pnl}</span>`), `${language}: compact PnL label preserves its formatted value`);
    assert(html.includes(`>${labels.fee} ${fee}</span>`), `${language}: compact fee label preserves sign and precision`);
    assert(html.includes(`>${labels.time} ${formatLocalDateTime(time, language, true)}</span>`), `${language}: compact time label preserves timestamp selection and formatting`);
    assert(!html.includes(labels.ledger) && !html.includes(labels.brokerFee), `${language}: verbose source labels are absent from the card`);
    assert(!html.includes(labels.executed) && !html.includes(labels.created), `${language}: verbose timestamp labels are absent from the card`);
    assert(!html.includes('813.06'), `${language}: broker PnL is never substituted for ledger PnL`);
  }

  assert(i18n.t('dashboard.orders.card.canonical_pnl_prefix') === labels.ledger, `${language}: detailed ledger label is unchanged`);
  assert(i18n.t('dashboard.orders.card.broker_commission_prefix') === labels.brokerFee, `${language}: detailed broker fee label is unchanged`);
  assert(i18n.t('modals.order_detail.summary.executed_at') === labels.executed, `${language}: detailed execution label is unchanged`);
  assert(i18n.t('modals.order_detail.summary.created_at') === labels.created, `${language}: detailed creation label is unchanged`);
}

console.log('OrderSummaryCard compact label regressions passed in English and Chinese');

