import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import i18n, { setLanguage } from './index.js';
import en from './locales/en.json';
import zh from './locales/zh.json';
import AccountSummaryCard from '../features/dashboard/components/AccountSummaryCard.js';
import PositionsPanel from '../features/dashboard/components/PositionsPanel.js';
import SymbolToolbar from '../features/dashboard/components/SymbolToolbar.js';
import OrderSummaryCard from '../components/OrderSummaryCard.js';
import type { AccountSummary, OrderItem, WatchlistGroup } from '../features/dashboard/types.js';
import { displayLogLevel, displayOrderAction, displayOrderStatus } from '../utils/runtimeDisplayLabels.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};
const flatten = (value: Record<string, unknown>, prefix = ''): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (item && typeof item === 'object') Object.assign(result, flatten(item as Record<string, unknown>, path));
    else if (typeof item === 'string') result[path] = item;
  }
  return result;
};
const english = flatten(en);
const chinese = flatten(zh);
assert(JSON.stringify(Object.keys(english).sort()) === JSON.stringify(Object.keys(chinese).sort()), 'Both locales must cover exactly the same resource keys');
for (const key of Object.keys(english)) {
  const placeholders = (text: string): string => (text.match(/\{\{[^}]+\}\}/g) ?? []).sort().join('|');
  assert(placeholders(english[key]) === placeholders(chinese[key]), `Interpolation placeholders must match: ${key}`);
}

// Every literal translation key along the recording paths must exist in both resources.
const recordingSources = [
  'src/components/layout/TopBar.tsx', 'src/components/modals/OrderDetailModal.tsx',
  'src/components/modals/LogsModal.tsx', 'src/components/AddToWatchlistButton.tsx',
  'src/components/OrderSummaryCard.tsx', 'src/pages/DashboardPage.tsx', 'src/pages/OrdersPage.tsx',
  'src/features/dashboard/components/AccountSummaryCard.tsx', 'src/features/dashboard/components/PositionsPanel.tsx',
  'src/features/dashboard/components/MarketMonitorPanel.tsx', 'src/features/dashboard/components/CandlestickChart.tsx',
  'src/features/dashboard/components/PineEnabledMarketChart.tsx',
  'src/pages/pnl-calendar/index.tsx', 'src/pages/pnl-calendar/StatsCards.tsx',
  'src/pages/pnl-calendar/ChartsSection.tsx', 'src/pages/pnl-calendar/LogModal.tsx',
  'src/pages/pnl-calendar/LogSidebar.tsx', 'src/pages/pnl-calendar/PnlShareModal.tsx'
];
for (const file of recordingSources) {
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) {
    assert(typeof english[match[1]] === 'string' && typeof chinese[match[1]] === 'string', `${file}: missing ${match[1]}`);
  }
}

const account: AccountSummary = {
  accountId: 'TEST-ACCOUNT', balance: 1000, equity: 1005, available: 900,
  marginUsed: 100, pnlRealized: 10, pnlUnrealized: -5, marginRatio: 0.1,
  updatedAt: '2026-10-01T12:00:00Z'
};
const group: WatchlistGroup = {
  id: 'group-raw-1', name: 'Custom Alpha Watchlist', groupType: 'manual', strategyId: null, sortOrder: 0,
  items: [{ id: 'item-raw-1', groupId: 'group-raw-1', symbol: 'MNQ', sortOrder: 0 }]
};
let selectedSymbol = '';
let removedItem = '';
let selectedTimeframe = '';

await act(async () => { setLanguage('en'); });
const view = render(<>
  <AccountSummaryCard account={account} />
  <PositionsPanel positions={[]} watchlistGroups={[group]} watchlistStatus="succeeded"
    onSelectSymbol={(symbol) => { selectedSymbol = symbol; }} onConfigureRiskRule={() => undefined}
    onDeleteWatchlistItem={(id) => { removedItem = id; }} onDeleteWatchlistGroup={() => undefined} />
  <SymbolToolbar symbols={[]} selectedSymbol="MNQ" timeframes={[{ value: '5m', label: '5m' }]}
    selectedTimeframe="5m" onTimeframeChange={(timeframe) => { selectedTimeframe = timeframe; }} />
</>);
assert(view.container.textContent?.includes('Realized PnL'), 'English account metrics should render');
assert(view.container.textContent?.includes('Watchlist'), 'English watchlist title should render');
fireEvent.click(view.getByTitle('Columns'));
assert(view.getAllByText('Last').length > 0, 'English column menu should render');

await act(async () => { setLanguage('zh'); });
assert(localStorage.getItem('algotrader.language') === 'zh', 'Chinese selection must persist');
assert(view.container.textContent?.includes('已实现盈亏') && view.container.textContent?.includes('未实现盈亏'), 'Account labels must react to language changes');
assert(view.container.textContent?.includes('自选列表'), 'Watchlist title must react to language changes');
assert(view.getAllByText('最新价').length > 0, 'An already-open column menu must update its locale');
assert(view.container.textContent?.includes(group.name), 'User-created group names must remain untouched');
assert(!view.container.textContent?.includes('Realized PnL'), 'English account labels must not leak into Chinese');
fireEvent.click(view.getByText('MNQ'));
assert(selectedSymbol === 'MNQ', 'Selecting a translated watchlist must preserve the ticker payload');
fireEvent.click(view.getByRole('button', { name: '删除: MNQ' }));
assert(removedItem === 'item-raw-1', 'Delete controls must retain the existing item ID callback');
fireEvent.click(view.getByRole('button', { name: '5分钟' }));
assert(selectedTimeframe === '5m', 'A translated timeframe must preserve the API interval value');
assert(displayOrderStatus('Filled') === '已成交', 'Known closing-order statuses should translate');
assert(displayOrderAction('SELL') === '卖出', 'Known closing-order actions should translate');
assert(displayOrderStatus('broker-custom-state') === 'broker-custom-state', 'Unknown broker status data must remain untouched');
assert(displayOrderAction('custom_signal_42') === 'custom_signal_42', 'Unknown action data must remain untouched');
assert(displayLogLevel('WARNING') === '警告 (WARNING)', 'Log levels should show localized meaning and original code');

const order: OrderItem = {
  id: 'raw-order-id', adapterId: 'ibkr_paper', symbol: 'MNQ', side: 'sell', type: 'market',
  quantity: 2, filled: 2, status: 'filled', source: 'strategy', strategyName: 'Custom Alpha Strategy',
  updatedAt: '2026-10-01T12:00:00Z', pnl: 20
};
const zhOrder = renderToStaticMarkup(<OrderSummaryCard order={order} />);
assert(zhOrder.includes('已成交') && zhOrder.includes('卖出'), 'Chinese order cards should translate side and status');
assert(zhOrder.includes('MNQ') && zhOrder.includes('Custom Alpha Strategy'), 'Order data must retain ticker and user strategy name');

await act(async () => { setLanguage('en'); });
assert(localStorage.getItem('algotrader.language') === 'en', 'English selection must persist');
assert(view.container.textContent?.includes('Realized PnL'), 'Returning to English must update mounted components');
assert(view.getAllByText('Last').length > 0, 'Returning to English must update open controls');
assert(displayOrderStatus('Filled') === 'Filled' && displayOrderAction('SELL') === 'SELL', 'English broker codes should retain their original values');
assert(displayLogLevel('WARNING') === 'WARNING', 'English log level should be unchanged');
cleanup();
await i18n.changeLanguage('zh');
console.log('Runtime recording-path localization regression passed');
