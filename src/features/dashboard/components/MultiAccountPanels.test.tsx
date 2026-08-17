import React from 'react';
import { renderToString } from 'react-dom/server';
import AccountSummaryCard from './AccountSummaryCard.js';
import PositionsPanel from './PositionsPanel.js';
import OrderSummaryCard from '@components/OrderSummaryCard.js';
import type { AccountSummary, OrderItem } from '../types.js';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const account = (
  accountId: string,
  assetClass: AccountSummary['assetClass']
): AccountSummary => ({
  accountId,
  assetClass,
  balance: 100,
  equity: 100,
  available: 100,
  marginUsed: 0,
  pnlRealized: 0,
  pnlUnrealized: 0,
  marginRatio: 0,
  updatedAt: '2026-08-16T13:00:00Z'
});

const spot = account('opaque-account-1', 'CRYPTO_SPOT');
const perpetual = account('opaque-account-2', 'CRYPTO_PERPETUAL');
const accountHtml = renderToString(
  <AccountSummaryCard
    account={spot}
    activeAdapterId="ccxt_crypto"
    accounts={[spot, perpetual]}
    selectedAccountId={spot.accountId}
    onSelectAccount={() => undefined}
  />
);

assert(
  accountHtml.includes('role="tablist"') &&
    accountHtml.includes('title="opaque-account-1"') &&
    accountHtml.includes('title="opaque-account-2"') &&
    />\s*(Spot|现货)\s*<\/button>/.test(accountHtml) &&
    />\s*(Perpetual|永续)\s*<\/button>/.test(accountHtml),
  'Multi-account summary should expose explicit Spot and Perpetual tabs'
);

const positionsHtml = renderToString(
  <PositionsPanel
    positions={[]}
    positionAccounts={[
      { accountId: spot.accountId, label: 'Spot' },
      { accountId: perpetual.accountId, label: 'Perpetual' }
    ]}
    selectedPositionAccountId={spot.accountId}
    onSelectPositionAccount={() => undefined}
    onSelectSymbol={() => undefined}
    onConfigureRiskRule={() => undefined}
  />
);

assert(
  positionsHtml.includes('>Spot</button>') && positionsHtml.includes('>Perpetual</button>'),
  'Positions should expose explicit Spot and Perpetual tabs'
);
assert(
  !positionsHtml.includes('<h3'),
  'Positions panel should not repeat a static Positions heading'
);

const spotOrder: OrderItem = {
  id: 'spot-order',
  adapterId: 'ccxt_crypto',
  symbol: 'BTC/USDT',
  secType: 'CRYPTO_SPOT',
  side: 'buy',
  type: 'market',
  quantity: 0.01,
  filled: 0,
  status: 'working',
  source: 'manual',
  updatedAt: '2026-08-16T13:00:00Z'
};
const orderHtml = renderToString(<OrderSummaryCard order={spotOrder} />);
assert(
  /BTC\/USDT · (Spot|现货)/.test(orderHtml),
  'Crypto order cards should append the Spot or Perpetual product suffix'
);

console.log('multi-account panel rendering tests passed');
