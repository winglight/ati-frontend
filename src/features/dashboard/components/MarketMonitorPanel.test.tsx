import { renderToString } from 'react-dom/server';
import MarketMonitorPanel, {
  advanceTrailingSnapshot,
  buildFixedRiskRuleOverlays,
  buildOrderTradeMarkers,
  hasFilledOrderAfterBarRange,
  resolveRiskPrice,
  selectBestTickerPrice,
  type TrailingSnapshot
} from './MarketMonitorPanel';
import { mapRiskRule } from '@services/riskApi';
import { normalizeTimestampToUtc } from '../../../utils/timezone.js';
import type {
  MarketAvailability,
  MarketBar,
  MarketSubscriptionMetadata,
  MarketSubscriptionState,
  MarketTickerSnapshot,
  OrderItem,
  PositionItem,
  RiskRuleItem,
  SymbolInfo,
  TimeframeOption,
  MarketConnectionStatus
} from '../types';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const noop = () => undefined;

const baseSymbols: SymbolInfo[] = [
  { symbol: 'ES', description: 'E-mini S&P 500', exchange: 'CME' },
  { symbol: 'NQ', description: 'E-mini Nasdaq 100', exchange: 'CME' }
];

const baseTimeframes: TimeframeOption[] = [
  { value: '1m', label: '1 分钟' },
  { value: '5m', label: '5 分钟' }
];

const baseBars: MarketBar[] = [
  {
    timestamp: '2024-05-01T00:00:00Z',
    open: 4200,
    high: 4210,
    low: 4195,
    close: 4205,
    volume: 1200
  },
  {
    timestamp: '2024-05-01T00:01:00Z',
    open: 4205,
    high: 4208,
    low: 4202,
    close: 4206,
    volume: 900
  },
  {
    timestamp: '2024-05-01T00:02:00Z',
    open: 4206,
    high: 4212,
    low: 4204,
    close: 4210,
    volume: 1500
  }
];

const baseTicker: MarketTickerSnapshot = {
  symbol: 'ES',
  bid: 4205,
  ask: 4206,
  last: 4205.5,
  lastSize: 12,
  close: 4200,
  change: 5.5,
  changePercent: (5.5 / 4200) * 100,
  midPrice: 4205.5,
  spread: 1,
  updatedAt: '2024-05-01T00:02:00Z'
};

const baseAvailability: MarketAvailability = {
  symbol: 'ES',
  timeframe: '1m',
  fileCount: 12,
  totalSize: 1024,
  start: '2024-04-30T00:00:00Z',
  end: '2024-05-01T00:00:00Z',
  status: 'ready'
};

// DOM 相关测试数据已移除

const baseMetadata: MarketSubscriptionMetadata = {
  id: null,
  symbol: 'ES',
  timeframe: '1m',
  topics: ['market.ticker-ES', 'market.bar-ES']
};

const baseSubscription: MarketSubscriptionState = {
  status: 'pending',
  metadata: baseMetadata,
  error: null,
  connectionStatus: 'connecting'
};

const basePosition: PositionItem | null = null;
const baseRiskRule: RiskRuleItem | null = null;
const baseFilledOrder: OrderItem = {
  id: 'order-marker-1',
  adapterId: 'ibkr_paper',
  symbol: 'ES',
  side: 'buy',
  type: 'market',
  quantity: 1,
  filled: 1,
  price: 4206.25,
  fillPrice: 4206.25,
  status: 'filled',
  source: 'test',
  updatedAt: '2024-05-01T00:01:20Z',
  executedAt: '2024-05-01T00:01:20Z',
  positionEffect: 'OPEN'
};

(() => {
  const markers = buildOrderTradeMarkers(
    [{
      ...baseFilledOrder,
      symbol: 'ESU6',
      executedAt: '2024-05-01 00:01:20'
    }],
    baseBars,
    'ES',
    60
  );
  assert(markers.length === 1, 'chart should include filled orders for the selected futures root');
  assert(
    markers[0]?.timestamp === Date.parse('2024-05-01T00:01:20Z'),
    'chart markers should normalize timezone-less stored timestamps exactly once'
  );
  for (const timeframe of ['1m', '5m', '15m', '30m']) {
    assert(buildOrderTradeMarkers([baseFilledOrder], baseBars, 'ES', 60, timeframe).length === 1,
      `${timeframe} should keep the order marker`);
  }
  for (const timeframe of ['1h', '4h', '1d']) {
    assert(buildOrderTradeMarkers([baseFilledOrder], baseBars, 'ES', 60, timeframe).length === 0,
      `${timeframe} should hide markers even before the new snapshot arrives`);
  }
})();

(() => {
  assert(
    !hasFilledOrderAfterBarRange([baseFilledOrder], baseBars, 'ES', 60),
    'an execution inside the final candle must not request newer bars'
  );
  assert(
    hasFilledOrderAfterBarRange([
      { ...baseFilledOrder, id: 'newer-order', executedAt: '2024-05-01T00:03:01Z' }
    ], baseBars, 'ES', 60),
    'a filled execution after the final candle must request newer bars'
  );
  assert(
    !hasFilledOrderAfterBarRange([
      { ...baseFilledOrder, id: 'other-symbol', symbol: 'NQ', executedAt: '2024-05-01T00:03:01Z' }
    ], baseBars, 'ES', 60),
    'an execution for another symbol must not refresh the selected chart'
  );
})();

const renderPanel = (
  connectionStatus: MarketConnectionStatus,
  subscriptionOverrides: Partial<MarketSubscriptionState>,
  subscriptionNotice?: string | null,
  tickerOverride?: Partial<MarketTickerSnapshot> | null
) => {
  const overrideMetadata = subscriptionOverrides.metadata;
  const metadata: MarketSubscriptionMetadata | null =
    overrideMetadata === undefined
      ? baseSubscription.metadata
      : overrideMetadata === null
        ? null
        : {
            ...baseSubscription.metadata!,
            ...overrideMetadata
          };

  const tickerSnapshot: MarketTickerSnapshot | null =
    tickerOverride === undefined
      ? baseTicker
      : tickerOverride === null
        ? null
        : {
            ...baseTicker,
            ...tickerOverride
          };

  const subscription: MarketSubscriptionState = {
    ...baseSubscription,
    ...subscriptionOverrides,
    metadata,
    connectionStatus
  };

  return renderToString(
    <MarketMonitorPanel
      authToken="fixture"
      symbols={baseSymbols}
      selectedSymbol="ES"
      timeframes={baseTimeframes}
      selectedTimeframe="1m"
      bars={baseBars}
      intervalSeconds={60}
      ticker={tickerSnapshot}
      availability={baseAvailability}
      subscription={subscription}
      connectionStatus={connectionStatus}
      subscriptionNotice={subscriptionNotice ?? null}
      position={basePosition}
      riskRule={baseRiskRule}
      riskRuleSaving={false}
      onSymbolChange={noop}
      onTimeframeChange={noop}
      onRefresh={noop}
      onSaveRiskRule={noop}
      onToggleRiskRule={noop}
      onRetryConnection={noop}
    />
  );
};

(() => {
  const markup = renderPanel('connected', { status: 'ready' });
  assert(
    !markup.includes('>Risk<') && !markup.includes('>风控<'),
    'K-line toolbar should not render the obsolete risk button'
  );
  assert(
    markup.includes('aria-label="指标"') || markup.includes('aria-label="Indicators"'),
    'indicator icon button should always be available'
  );
  assert(!markup.includes('Price Candlestick Chart'), 'obsolete chart title should not render');
  assert(!markup.includes('Coverage:') && !markup.includes('覆盖区间'), 'coverage footer should not render');
  assert(!markup.includes('>Reference<') && !markup.includes('>High / Low<'), 'obsolete chart metric cards should not render');
  assert(markup.includes('data-testid="ohlcv-legend"'), 'chart should render the OHLCV legend');
  assert(markup.includes('data-direction="up"'), 'OHLCV legend color should follow the latest bar direction');
  assert(markup.includes('data-field="close" data-value="4210"'), 'OHLCV legend should default to the latest bar');
  assert(markup.includes('data-field="volume" data-value="1500"'), 'OHLCV legend should include latest-bar volume');
  assert(markup.includes('data-field="change" data-value="4"'), 'OHLCV legend should include close minus open');
  assert(markup.includes('data-field="change-percent"'), 'OHLCV legend should include percent change from open');
  assert(/aria-pressed="true" aria-label="(?:Hide news|关闭新闻列表)"[^>]*>N<\/button>/.test(markup),
    'the authenticated chart starts with the news sidebar open');
  assert(
    markup.includes('aria-label="全屏"') || markup.includes('aria-label="Full screen"'),
    'chart toolbar should expose a full-screen toggle'
  );
  assert(!markup.includes('rangeMarker'), 'obsolete L/C/O/H range strip should not render');
})();


(() => {
  const price = selectBestTickerPrice({
    symbol: 'ES',
    bid: 4_321.75,
    ask: 4_322.25,
    close: 3_900,
    last: null,
    midPrice: null
  });
  assert(price === 4_321.75, 'best price should prioritise bid when mid/last are missing');
})();

(() => {
  const markup = renderPanel('connecting', { status: 'pending', error: null });
  assert(
    markup.includes('data-connection-status="connecting"'),
    'connecting status should render a yellow status icon'
  );
  assert(!markup.includes('正在连接行情 WebSocket…'), 'connecting details should not render as visible text');
})();

(() => {
  const markup = renderToString(
    <MarketMonitorPanel
      symbols={baseSymbols}
      selectedSymbol="ES"
      timeframes={baseTimeframes}
      selectedTimeframe="1m"
      bars={baseBars}
      orders={[baseFilledOrder]}
      intervalSeconds={60}
      ticker={baseTicker}
      availability={baseAvailability}
      subscription={baseSubscription}
      connectionStatus="connected"
      subscriptionNotice={null}
      position={basePosition}
      riskRule={baseRiskRule}
      riskRuleSaving={false}
      onSymbolChange={noop}
      onTimeframeChange={noop}
      onRefresh={noop}
      onSaveRiskRule={noop}
      onToggleRiskRule={noop}
      onRetryConnection={noop}
    />
  );
  assert(
    markup.includes('aria-label="Candlestick Chart"') || markup.includes('aria-label="K线图"'),
    'dashboard should render the standard Lightweight Charts container'
  );
})();

(() => {
  const markup = renderPanel('reconnecting', { status: 'pending', error: null });
  assert(
    markup.includes('data-connection-status="connecting"'),
    'reconnecting status should render the connecting status icon'
  );
  assert(!markup.includes('连接中断，正在尝试重新连接…'), 'reconnecting details should not render as visible text');
})();

(() => {
  const markup = renderPanel('failed', {
    status: 'failed',
    error: '网络错误',
    metadata: { id: null, symbol: 'ES', timeframe: '1m', topics: ['market.ticker-ES'] }
  });
  assert(
    markup.includes('data-connection-status="disconnected"'),
    'failed status should render a red disconnected icon'
  );
  assert(
    markup.includes('网络错误'),
    'failed status should include error reason text'
  );
  assert(
    markup.includes('点击重试连接') || markup.includes('Retry connection'),
    'failed status icon should expose the retry action'
  );
})();

(() => {
  const markup = renderPanel('connected', {
    status: 'ready',
    error: null,
    metadata: { id: 'sub-123', symbol: 'ES', timeframe: '1m', topics: ['market.ticker-ES'] }
  });
  assert(markup.includes('data-connection-status="connected"'), 'ready status should render a green status icon');
  assert(!markup.includes('实时订阅已激活'), 'ready subscription details should not render as visible text');
  assert(!markup.includes('sub-123'), 'subscription identifier should not render in the chart header');
})();

(() => {
  const normalized = normalizeTimestampToUtc('2024-06-12T05:00:00');
  assert(
    normalized === new Date('2024-06-12T05:00:00').toISOString(),
    'naive ISO timestamps should preserve browser-local interpretation before normalising to UTC'
  );
  const normalizedWithSpace = normalizeTimestampToUtc('2024-06-12 05:00:00');
  assert(
    normalizedWithSpace === '2024-06-12T05:00:00.000Z',
    'timestamps using space separator should normalise to UTC'
  );
  const normalizedWithOffset = normalizeTimestampToUtc('2024-06-12T05:00:00+02:00');
  assert(
    normalizedWithOffset === '2024-06-12T03:00:00.000Z',
    'timestamps with offsets should convert to UTC'
  );
  const invalid = normalizeTimestampToUtc('not-a-timestamp');
  assert(invalid === null, 'invalid timestamps should return null');
})();

(() => {
  const markup = renderPanel('connected', {
    status: 'failed',
    error: '权限不足',
    metadata: { id: null, symbol: 'ES', timeframe: '1m', topics: [] }
  });
  assert(
    markup.includes('data-connection-status="disconnected"'),
    'failed subscription with connected socket should render a disconnected icon'
  );
  assert(
    markup.includes('权限不足'),
    'failed subscription message should include the subscription error reason'
  );
})();

(() => {
  const rule: RiskRuleItem = {
    id: 'rule-long',
    dbId: null,
    symbol: 'ES',
    type: 'trailing',
    enabled: true,
    trailingDistance: 0.5,
    trailingPercent: 0.4
  };
  const position: PositionItem = {
    id: 'pos-long',
    symbol: 'ES',
    direction: 'long',
    quantity: 2,
    avgPrice: 100,
    markPrice: null,
    pnl: 0,
    multiplier: 1
  };
  const prices = [100, 101.2, 100.8, 102.5, 101.7, 103, 102.2];
  let snapshot: TrailingSnapshot | null = null;
  let lastStop: number | null = null;
  for (const price of prices) {
    snapshot = advanceTrailingSnapshot(snapshot, position, price);
    const stop = resolveRiskPrice(rule, 'stopLoss', position, price, snapshot);
    const takeProfit = resolveRiskPrice(rule, 'takeProfit', position, price, snapshot);
    if (stop != null) {
      if (lastStop != null) {
        assert(stop >= lastStop - 1e-6, 'long trailing stop should not move downward');
      }
      assert(takeProfit === null, 'take profit should be null for trailing long rules');
      lastStop = stop;
    }
  }
})();

(() => {
  const rule: RiskRuleItem = {
    id: 'rule-short',
    dbId: null,
    symbol: 'ES',
    type: 'trailing',
    enabled: true,
    trailingDistance: 0.75,
    trailingPercent: 0.3
  };
  const position: PositionItem = {
    id: 'pos-short',
    symbol: 'ES',
    direction: 'short',
    quantity: -1,
    avgPrice: 150,
    markPrice: null,
    pnl: 0,
    multiplier: 1
  };
  const prices = [150, 149.2, 150.4, 148.5, 149.1, 147.8, 148.6];
  let snapshot: TrailingSnapshot | null = null;
  let lastStop: number | null = null;
  for (const price of prices) {
    snapshot = advanceTrailingSnapshot(snapshot, position, price);
    const stop = resolveRiskPrice(rule, 'stopLoss', position, price, snapshot);
    const takeProfit = resolveRiskPrice(rule, 'takeProfit', position, price, snapshot);
    if (stop != null) {
      if (lastStop != null) {
        assert(stop <= lastStop + 1e-6, 'short trailing stop should not move upward');
      }
      assert(takeProfit === null, 'take profit should be null for trailing short rules');
      lastStop = stop;
    }
  }
})();

(() => {
  const position: PositionItem = {
    id: 'pos-fixed-short',
    symbol: 'MES',
    direction: 'short',
    quantity: -2,
    avgPrice: 6870,
    markPrice: null,
    pnl: 0,
    multiplier: 1
  };
  const rule: RiskRuleItem = {
    id: 'rule-fixed-short',
    dbId: null,
    symbol: 'MES',
    type: 'fixed',
    enabled: true,
    stopLossOffset: -20,
    takeProfitOffset: -40
  };
  const stop = resolveRiskPrice(rule, 'stopLoss', position, 6860, null);
  const takeProfit = resolveRiskPrice(rule, 'takeProfit', position, 6860, null);
  assert(stop === 6890, 'short stop-loss should use absolute offset and stay above avg price');
  assert(takeProfit === 6830, 'short take-profit should use absolute offset and stay below avg price');
})();

(() => {
  const position: PositionItem = { id: 'mnq-position', symbol: 'MNQ', avgPrice: 26805.25,
    direction: 'long', quantity: 1, markPrice: null, pnl: 0, multiplier: 2 };
  const saved = mapRiskRule({ id: '1', symbol: 'MNQ', rule_type: 'fixed', enabled: false,
    stop_loss_offset: -30, take_profit_offset: 60, stop_loss_price: null, take_profit_price: null }, undefined);
  assert(buildFixedRiskRuleOverlays(saved, position).length === 0, 'disabled rules hide both reference lines');
  const preview = buildFixedRiskRuleOverlays(saved, position, true);
  assert(preview[0]?.price === 26775.25 && preview[1]?.price === 26865.25,
    'the saved disabled rule previews both original reference prices');
  assert(preview.every(line => line.dashed && !line.draggable && /risk disabled|风控停用/.test(line.label)),
    'the disabled preview is read-only and identifies the saved levels as inactive');
  const enabled = { ...saved, enabled: true };
  const references = buildFixedRiskRuleOverlays(enabled, position);
  assert(references[0]?.price === 26775.25 && references[1]?.price === 26865.25,
    'saved offsets should produce the same reference prices as the editor');
  assert(references.every(line => line.dashed && !line.draggable && /Risk reference|风控参考/.test(line.label)),
    'enabled rules draw non-editable reference lines');
  const short = { ...position, direction: 'short' as const, quantity: -1 };
  const virtual = buildFixedRiskRuleOverlays(enabled, short);
  assert(virtual[0]?.price === 26835.25 && virtual[1]?.price === 26745.25,
    'short reference prices should invert the signed offsets');
  const absolute = mapRiskRule({ symbol: 'MNQ', enabled: true, stop_loss_price: 26780, take_profit_price: 26900 }, undefined);
  const explicit = buildFixedRiskRuleOverlays(absolute, position);
  assert(explicit[0]?.price === 26780 && explicit[1]?.price === 26900, 'absolute prices from the API should render directly');
  assert(buildFixedRiskRuleOverlays(enabled, { ...position, symbol: 'MES' }).length === 0, 'another symbol cannot inherit these levels');
  assert(buildFixedRiskRuleOverlays(enabled, { ...position, quantity: 0 }).length === 0, 'a flat position has no fixed reference levels');
})();

console.log('MarketMonitorPanel connection state, risk references and trailing logic tests passed');
