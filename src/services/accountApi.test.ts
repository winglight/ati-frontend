const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import { fetchAccountSummary, mapAccountSummary, mapAccountPositions } from './accountApi.js';

type SummaryPayload = Parameters<typeof mapAccountSummary>[0];

const payload: SummaryPayload = {
  account: 'DU123456',
  currency: 'USD',
  updated_at: '2024-05-01T10:00:00Z',
  metrics: {
    NetLiquidation: 100_000,
    AvailableFunds: 62_500,
    TotalCashValue: 81_200,
    InitialMarginRequirement: 37_500
  },
  fields: {
    AssetClass: { value: 'CRYPTO_SPOT', currency: null },
    RealizedPnL: { value: '12,345.67', currency: 'USD' },
    UnrealizedPnL: { value: '(1,234.56)', currency: 'USD' },
    DailyPnL: { value: '999.99', currency: 'USD' },
    RealizedPnLToday: {value: '845.12',currency:'USD'}
  }
};

const summary = mapAccountSummary(payload);

assert(summary.pnlRealized === 12345.67, 'Realized PnL should parse numeric strings from fields');
assert(summary.pnlUnrealized === -1234.56, 'Unrealized PnL should parse negative values wrapped in parentheses');
assert(summary.pnlRealizedToday === 845.12, 'Realized today should parse optional field values when metrics are absent');
assert(summary.assetClass === 'CRYPTO_SPOT', 'Explicit account asset class should be mapped');
const unknownPnl = mapAccountSummary({ ...payload, metrics: { NetLiquidation: 95928.68 }, fields: {} });
assert(unknownPnl.pnlRealized === null && unknownPnl.pnlUnrealized === null,
  'Missing broker PnL must remain unknown rather than display as zero profit/loss');
const zeroPnl = mapAccountSummary({ ...payload, metrics: { RealizedPnL: 0, UnrealizedPnL: 0 }, fields: {} });
assert(zeroPnl.pnlRealized === 0 && zeroPnl.pnlUnrealized === 0, 'Explicit broker zero remains zero');

const ccxtSummary = mapAccountSummary({
  account: 'okx-demo',
  currency: 'USD',
  updated_at: '2026-08-10T04:00:00Z',
  metrics: {
    NetLiquidation: 72_000,
    TotalCashValue: 72_000,
    AvailableFunds: 72_000,
    NetLiquidationUSDT: 72_000,
    TotalCashValueUSDT: 72_000,
    AvailableFundsUSDT: 72_000,
    NetLiquidationUSDC: 72_000,
    TotalCashValueUSDC: 72_000,
    AvailableFundsUSDC: 72_000
  },
  fields: {}
});
assert(ccxtSummary.currency === 'USD', 'CCXT default valuation should be USD');
assert(ccxtSummary.valuations?.USDT?.equity === 72_000, 'USDT valuation should be mapped');
assert(ccxtSummary.valuations?.USDC?.equity === 72_000, 'USDC valuation should be mapped');

console.log('accountApi summary mapping tests passed');

const positionsPayload = {
  account: 'DU123456',
  currency: 'USD',
  updated_at: '2024-05-01T10:00:00Z',
  count: 7,
  positions: [
    {
      account: 'DU123456',
      contract_id: 101,
      symbol: 'M2KZ4',
      sec_type: 'FUT',
      exchange: 'CME',
      currency: 'USD',
      position: 3,
      avg_cost: 1987.5,
      mark_price: 1992.5,
      unrealized_pnl: 30
    },
    {
      account: 'DU123456',
      contract_id: 101,
      symbol: 'M2KZ4',
      sec_type: 'FUT',
      exchange: 'CME',
      currency: 'USD',
      position: 99,
      avg_cost: 1000,
      mark_price: 1000,
      unrealized_pnl: 0
    },
    {
      account: 'DU123456',
      contract_id: null,
      symbol: 'MESZ4',
      sec_type: 'FUT',
      exchange: 'CME',
      currency: 'USD',
      position: -2,
      avg_cost: 4750,
      mark_price: 4749,
      unrealized_pnl: 10
    },
    {
      account: 'du123456',
      contract_id: null,
      symbol: 'mesz4 ',
      sec_type: 'FUT',
      exchange: 'cme',
      currency: 'usd',
      position: -4,
      avg_cost: 4700,
      mark_price: 4700,
      unrealized_pnl: 0
    },
    {
      account: 'DU123456',
      contract_id: 202,
      symbol: 'ESZ4',
      sec_type: 'FUT',
      exchange: 'CME',
      currency: 'USD',
      position: 1,
      avg_cost: 4925,
      mark_price: 4930,
      unrealized_pnl: 25
    },
    {
      account: 'DU123456',
      contract_id: null,
      symbol: 'M2K',
      sec_type: 'FUT',
      exchange: 'CME',
      currency: 'USD',
      position: 0,
      avg_cost: 0,
      mark_price: 2634.5,
      unrealized_pnl: 0
    },
    {
      account: 'DU123456',
      contract_id: null,
      symbol: 'MNQ',
      sec_type: 'FUT',
      exchange: 'CME',
      currency: 'USD',
      position: 0,
      avg_cost: 0,
      mark_price: 25048.75,
      unrealized_pnl: 0
    }
  ]
} as const satisfies Parameters<typeof mapAccountPositions>[0];

const mappedPositions = mapAccountPositions(positionsPayload);

assert(mappedPositions.length === 5, 'Duplicate contract and symbol entries should be removed while preserving zero positions');

const m2k = mappedPositions.find((item) => item.symbol === 'M2KZ4');
assert(m2k, 'Mapped positions should contain the original M2K contract');
assert(m2k?.quantity === 3, 'The first occurrence of a duplicate contract should be retained');
assert(
  m2k?.id === 'contract:101:synthetic:DU123456:M2KZ4:FUT:CME:USD',
  'Position identifiers should include contract ids when available'
);

const mes = mappedPositions.find((item) => item.symbol === 'MESZ4');
assert(mes, 'Mapped positions should contain the MES contract once');
assert(
  mes?.id === 'synthetic:DU123456:MESZ4:FUT:CME:USD',
  'Synthetic identifiers should normalize account and symbol'
);
assert(
  mappedPositions.some((item) => item.symbol === 'M2K' && item.quantity === 0),
  'Zero-quantity rows should be preserved when the backend includes them'
);
assert(
  mappedPositions.some((item) => item.symbol === 'MNQ' && item.quantity === 0),
  'Multiple zero-quantity symbols should remain available to the UI'
);

const normalizedSymbolPayload = {
  account: 'DU123456',
  currency: 'USD',
  updated_at: '2024-05-01T10:00:00Z',
  count: 2,
  positions: [
    {
      account: 'DU123456',
      contract_id: null,
      symbol: ' mes ',
      sec_type: 'FUT',
      exchange: 'CME',
      currency: 'USD',
      position: 1,
      avg_cost: 5000,
      mark_price: 5001,
      unrealized_pnl: 5
    },
    {
      account: 'du123456',
      contract_id: null,
      symbol: 'MES',
      sec_type: 'FUT',
      exchange: 'cme',
      currency: 'usd',
      position: 1,
      avg_cost: 5000,
      mark_price: 5001,
      unrealized_pnl: 5
    }
  ]
} as const satisfies Parameters<typeof mapAccountPositions>[0];

const normalizedMappedPositions = mapAccountPositions(normalizedSymbolPayload);

assert(normalizedMappedPositions.length === 1, 'Normalized symbol/account values should collapse to a single logical position');
assert(
  normalizedMappedPositions[0]?.id === 'synthetic:DU123456:MES:FUT:CME:USD',
  'Normalized logical positions should have stable ids across payload formatting differences'
);
assert(normalizedMappedPositions[0]?.symbol === 'MES', 'Displayed symbols should be trimmed and uppercased');

const contractFlipPayloads = [
  {
    account: 'DU123456',
    currency: 'USD',
    updated_at: '2024-05-01T10:00:00Z',
    count: 1,
    positions: [
      {
        account: 'DU123456',
        contract_id: 5001,
        symbol: 'MESU4',
        sec_type: 'FUT',
        exchange: 'CME',
        currency: 'USD',
        position: 1,
        avg_cost: 5300,
        mark_price: 5301,
        unrealized_pnl: 5
      }
    ]
  },
  {
    account: 'DU123456',
    currency: 'USD',
    updated_at: '2024-05-01T10:00:01Z',
    count: 1,
    positions: [
      {
        account: 'DU123456',
        contract_id: null,
        symbol: 'MESU4',
        sec_type: 'FUT',
        exchange: 'CME',
        currency: 'USD',
        position: 1,
        avg_cost: 5300,
        mark_price: 5301,
        unrealized_pnl: 5
      }
    ]
  }
] as const satisfies Array<Parameters<typeof mapAccountPositions>[0]>;

const contractFlipFirst = mapAccountPositions(contractFlipPayloads[0])[0];
const contractFlipSecond = mapAccountPositions(contractFlipPayloads[1])[0];

assert(
  contractFlipFirst?.id !== contractFlipSecond?.id,
  'Position ids should not collapse contract-specific rows into synthetic rows'
);

const multiContractPayload = {
  account: 'DU123456',
  currency: 'USD',
  updated_at: '2026-06-15T04:00:00Z',
  count: 2,
  positions: [
    {
      account: 'DU123456',
      contract_id: 770561201,
      symbol: 'MNQ',
      sec_type: 'FUT',
      local_symbol: 'MNQM6',
      exchange: 'CME',
      currency: 'USD',
      position: 2,
      avg_cost: 30180.5,
      mark_price: 30214.5,
      unrealized_pnl: 10
    },
    {
      account: 'DU123456',
      contract_id: 793356225,
      symbol: 'MNQ',
      sec_type: 'FUT',
      local_symbol: 'MNQU6',
      exchange: 'CME',
      currency: 'USD',
      position: -6,
      avg_cost: 30490.5,
      mark_price: 30214.5,
      unrealized_pnl: 136
    }
  ]
} as const satisfies Parameters<typeof mapAccountPositions>[0];

const multiContractPositions = mapAccountPositions(multiContractPayload);

assert(multiContractPositions.length === 2, 'Different MNQ futures contracts should remain separate positions');
assert(
  new Set(multiContractPositions.map((position) => position.id)).size === 2,
  'Different MNQ futures contracts should have distinct UI ids'
);
assert(
  multiContractPositions.every((position) => position.localSymbol === 'MNQM6' || position.localSymbol === 'MNQU6'),
  'Mapped positions should preserve local symbols for order selectors'
);

console.log('accountApi positions mapping deduplication tests passed');

const originalFetch = globalThis.fetch;
let requestedUrl: string | null = null;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  requestedUrl = input instanceof URL ? input.toString() : String(input);
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}) as typeof fetch;

try {
  await fetchAccountSummary('token-1', { refresh: true });
  assert(
    String(requestedUrl).endsWith('/account/summary?refresh=true'),
    'Manual account summary refresh should request refresh=true'
  );
} finally {
  globalThis.fetch = originalFetch;
}

console.log('accountApi refresh request tests passed');

const ibMargin = mapAccountSummary({...payload,fields:{},metrics:{NetLiquidation:100000,AvailableFunds:99000,InitMarginReq:1200,FullInitMarginReq:0,MaintMarginReq:800}});
assert(ibMargin.marginUsed === 1200 && ibMargin.marginRatio === .012,'Current IB initial margin wins over full-scope defaults and balance differences');
const maintenance = mapAccountSummary({...payload,fields:{},metrics:{NetLiquidation:100000,MaintMarginReq:800}});
assert(maintenance.marginUsed === 800,'IB maintenance margin remains usable when initial margin is unavailable');
const noMargin = mapAccountSummary({...payload,fields:{},metrics:{NetLiquidation:100000,AvailableFunds:90000}});
assert(noMargin.marginUsed === null && noMargin.marginRatio === null,'Missing margin must not be fabricated from equity minus available funds');
const zeroMargin = mapAccountSummary({...payload,fields:{},metrics:{NetLiquidation:100000,InitMarginReq:0}});
assert(zeroMargin.marginUsed === 0 && zeroMargin.marginRatio === 0,'Explicit zero margin is valid');
const dailyTotalOnly = mapAccountSummary({...payload,fields:{},metrics:{DailyPnL:999}});
assert(dailyTotalOnly.pnlRealizedToday === null,'Total day PnL includes unrealized PnL and cannot be called realized');
