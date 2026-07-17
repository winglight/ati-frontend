import React from 'react';
import { renderToString } from 'react-dom/server';
import OrdersPanel from './OrdersPanel.js';
import type { OrderItem } from '../types';

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const sampleOrder: OrderItem = {
  id: 'order-1',
  adapterId: 'ibkr_paper',
  symbol: 'ES',
  side: 'buy',
  type: 'limit',
  quantity: 1,
  filled: 0,
  status: 'working',
  source: 'manual',
  updatedAt: '2024-06-15T12:34:56Z'
};

// Verify that cancelled orders are hidden when scope is default "active"
const cancelledOrder: OrderItem = {
  ...sampleOrder,
  id: 'order-2',
  symbol: 'CANCEL1',
  status: 'cancelled',
  updatedAt: '2024-06-15T12:35:00Z'
};

const renderedCancelledOnly = renderToString(
  <OrdersPanel
    orders={[cancelledOrder]}
    onSelectSymbol={() => undefined}
    onViewDetail={() => undefined}
    onCreateOrder={() => undefined}
  />
);

const normalizedCancelledOnly = renderedCancelledOnly
  .replace(/<!--.*?-->/gs, '')
  .replace(/<[^>]+>/g, '')
  .replace(/\s+/g, ' ')
  .trim();

assert(
  !normalizedCancelledOnly.includes('已撤销'),
  'Cancelled orders should not appear under the default "有效" filter'
);
assert(
  normalizedCancelledOnly.includes('暂无委托记录'),
  'OrdersPanel should show empty state when only cancelled orders exist under "有效" filter'
);
assert(
  normalizedCancelledOnly.includes('PnL'),
  'OrdersPanel should render the "PnL" scope filter button'
);

const strategyOrderA: OrderItem = {
  ...sampleOrder,
  id: 'order-3',
  strategy: 'mrs',
  strategyName: 'Mrs'
};

const strategyOrderB: OrderItem = {
  ...sampleOrder,
  id: 'order-4',
  strategy: 'alpha',
  strategyName: 'Alpha'
};

const strategyOrderC: OrderItem = {
  ...sampleOrder,
  id: 'order-5',
  strategy: 'mrs',
  strategyName: 'mrs-long-name'
};

const tenCharacterStrategyOrder: OrderItem = {
  ...sampleOrder,
  id: 'order-6',
  strategy: 'ten-chars',
  strategyName: '1234567890'
};

const longStrategyOrder: OrderItem = {
  ...sampleOrder,
  id: 'order-7',
  strategy: 'long-strategy',
  strategyName: '12345678901'
};

const renderStrategyPanelText = (orders: OrderItem[]) =>
  renderToString(
    <OrdersPanel
      orders={orders}
      onSelectSymbol={() => undefined}
      onViewDetail={() => undefined}
      onCreateOrder={() => undefined}
    />
  )
    .replace(/<!--.*?-->/gs, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const renderedStrategyVariantA = renderStrategyPanelText([strategyOrderA, strategyOrderB, strategyOrderC]);
const renderedStrategyVariantB = renderStrategyPanelText([strategyOrderC, strategyOrderB, strategyOrderA]);

const alphaIndexA = renderedStrategyVariantA.indexOf('Alpha');
const mrsIndexA = renderedStrategyVariantA.indexOf('Mrs');
const alphaIndexB = renderedStrategyVariantB.indexOf('Alpha');
const mrsIndexB = renderedStrategyVariantB.indexOf('Mrs');

assert(alphaIndexA !== -1 && mrsIndexA !== -1, 'Strategy tags should include canonical Alpha/Mrs labels');
assert(alphaIndexB !== -1 && mrsIndexB !== -1, 'Strategy tags should be stable across order permutations');
assert(alphaIndexA < mrsIndexA, 'Strategy tags should sort deterministically for the first permutation');
assert(alphaIndexB < mrsIndexB, 'Strategy tags should sort deterministically for the second permutation');
assert(
  !renderedStrategyVariantA.includes('mrs-long-name') && !renderedStrategyVariantB.includes('mrs-long-name'),
  'Strategy tags should prefer the canonical short label for the same strategy id'
);

const renderedStrategyLengthBoundary = renderToString(
  <OrdersPanel
    orders={[tenCharacterStrategyOrder, longStrategyOrder]}
    onSelectSymbol={() => undefined}
    onViewDetail={() => undefined}
    onCreateOrder={() => undefined}
  />
);

assert(
  renderedStrategyLengthBoundary.includes('>1234567890</button>'),
  'Strategy tags with exactly 10 characters should remain unchanged'
);
assert(
  renderedStrategyLengthBoundary.includes('title="12345678901"') &&
    renderedStrategyLengthBoundary.includes('>1234567890...</button>'),
  'Strategy tags longer than 10 characters should be truncated and expose the full name as a hint'
);

console.log('OrdersPanel component test passed');
