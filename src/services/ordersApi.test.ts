const normalize = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(normalize);
  }
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = normalize((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }
  return value;
};

const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const assertDeepEqual = (left: unknown, right: unknown, message: string): void => {
  const leftJson = JSON.stringify(normalize(left));
  const rightJson = JSON.stringify(normalize(right));
  if (leftJson !== rightJson) {
    throw new Error(`${message}\nExpected: ${rightJson}\nReceived: ${leftJson}`);
  }
};

import { closePosition, reversePosition, OrdersApiError, createOrder, mapOrderEventToChanges, mapOrderRecord } from './ordersApi.js';

const record = {
  id: 42,
  symbol: 'ESM4',
  side: 'Long',
  order_type: 'STOP LIMIT',
  quantity: '10',
  filled_quantity: '5',
  status: 'cancelled - partial',
  price: '4221.75',
  timestamp: '2024-04-01T12:00:00Z',
  metadata: { source: 'strategy-alpha' }
};

const normalized = mapOrderRecord(record);

for (const status of ['PendingCancel', 'PendingCxl', 'CancelSubmitted', 'unrecognized', '', null]) {
  const pending = mapOrderRecord({ ...record, filled_quantity: '0', remaining_quantity: '10', status });
  assert(pending.status === 'pending', `Unconfirmed state ${status} must remain pending`);
}
assert(mapOrderRecord({ ...record, order_type: 'STP LMT' }).type === 'stop',
  'Native stop-limit orders must retain their stop type');

assert(normalized.id === '42', 'mapOrderRecord should expose normalized id');
assert(normalized.symbol === 'ESM4', 'mapOrderRecord should preserve symbol');
assert(normalized.side === 'buy', 'mapOrderRecord should normalize order side');
assert(normalized.type === 'stop', 'mapOrderRecord should normalize order type');
assert(normalized.quantity === 10, 'mapOrderRecord should parse quantity as number');
assert(normalized.filled === 5, 'mapOrderRecord should parse filled quantity as number');
assert(normalized.status === 'cancelled', 'mapOrderRecord should map composite statuses');
assert(normalized.rawStatus === 'cancelled - partial', 'mapOrderRecord should preserve raw status text');
assert(normalized.price === 4221.75, 'mapOrderRecord should parse primary price field');
assert(normalized.source === 'strategy-alpha', 'mapOrderRecord should infer source from metadata');
assert(normalized.updatedAt === '2024-04-01T12:00:00Z', 'mapOrderRecord should resolve timestamp');
assert(normalized.remaining === 5, 'mapOrderRecord should compute remaining quantity');
assert(normalized.raw && normalized.raw.symbol === 'ESM4', 'mapOrderRecord should retain raw payload');

const avgPreferredRecord = mapOrderRecord({
  ...record,
  id: 43,
  avg_fill_price: 29107.5,
  fill_price: 29093,
  last_fill_price: 29093,
  exit_reason_semantic: 'take_profit'
});

assert(
  avgPreferredRecord.fillPrice === 29107.5,
  'mapOrderRecord should prefer avg_fill_price over fill_price for order-level execution display'
);
assert(
  avgPreferredRecord.exitReasonSemantic === 'take_profit',
  'mapOrderRecord should expose backend exit reason semantics'
);

const event = {
  order_id: 'A1',
  side: 'S',
  filled_quantity: '3',
  status: 'executed',
  order_type: 'market',
  timestamp: '2024-04-02T08:00:00Z',
  metadata: { source: 'desk' }
};

const eventResult = mapOrderEventToChanges(event);

assert(eventResult !== null, 'mapOrderEventToChanges should return change set');
assert(eventResult?.id === 'A1', 'mapOrderEventToChanges should use identifier fields');
assert(eventResult?.changes.side === 'sell', 'mapOrderEventToChanges should normalize side');
assert(eventResult?.changes.type === 'market', 'mapOrderEventToChanges should normalize order type');
assert(eventResult?.changes.filled === 3, 'mapOrderEventToChanges should parse filled quantity');
assert(eventResult?.changes.status === 'filled', 'mapOrderEventToChanges should map status');
assert(eventResult?.changes.rawStatus === 'executed', 'mapOrderEventToChanges should preserve raw status');
assert(eventResult?.changes.source === 'desk', 'mapOrderEventToChanges should propagate source metadata');
assert(eventResult?.changes.updatedAt === '2024-04-02T08:00:00Z', 'mapOrderEventToChanges should propagate timestamps');

const fillPriceEvent = mapOrderEventToChanges({
  order_id: 'A2',
  avg_fill_price: 29107.5,
  fill_price: 29093,
  last_fill_price: 29093,
  exit_reason_semantic: 'stop_loss'
});

assert(fillPriceEvent, 'mapOrderEventToChanges should return changes for fill price updates');
assert(
  fillPriceEvent?.changes.fillPrice === 29107.5,
  'mapOrderEventToChanges should prefer avg_fill_price over fill_price for order-level execution display'
);
assert(
  fillPriceEvent?.changes.exitReasonSemantic === 'stop_loss',
  'mapOrderEventToChanges should propagate backend exit reason semantics'
);

const missingIdentifier = mapOrderEventToChanges({ status: 'pending' });
assert(missingIdentifier === null, 'mapOrderEventToChanges should return null when identifier missing');

const inactiveRecord = mapOrderRecord({
  ...record,
  id: 99,
  status: 'Inactive'
});

assert(inactiveRecord.status === 'inactive', 'mapOrderRecord should classify inactive orders');
assert(inactiveRecord.rawStatus === 'Inactive', 'mapOrderRecord should retain inactive raw status');

const inactiveFilledRecord = mapOrderRecord({
  ...record,
  id: 100,
  status: 'Inactive',
  quantity: 1,
  filled_quantity: 1,
  remaining_quantity: 0
});

assert(
  inactiveFilledRecord.status === 'filled',
  'mapOrderRecord should promote inactive orders with a full fill snapshot to filled'
);

const cancelledEvent = mapOrderEventToChanges({ order_id: 'B2', status: 'ApiCancelled' });

assert(cancelledEvent, 'mapOrderEventToChanges should handle ApiCancelled status');
assert(cancelledEvent?.changes.status === 'cancelled', 'mapOrderEventToChanges should map ApiCancelled to cancelled');
assert(cancelledEvent?.changes.rawStatus === 'ApiCancelled', 'mapOrderEventToChanges should expose raw ApiCancelled status');

const originalFetch = globalThis.fetch;
const issuedRequests: Array<{ input: unknown; body: Record<string, unknown> }> = [];

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const rawBody = init?.body && typeof init.body === 'string' ? init.body : '';
  const parsedBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
  issuedRequests.push({ input, body: parsedBody });
  return new Response(
    JSON.stringify({
      order: {
        id: 101,
        symbol: 'ES',
        side: 'BUY',
        status: 'PendingSubmit',
        quantity: 1,
        order_type: 'LMT',
        price: 4221.75,
        limit_price: 4221.75,
        filled_quantity: 0,
        ...(parsedBody.manualProtection ? {manual_protection:{state:'pending_activation'}} : {}),
      }
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }
  );
}) as typeof fetch;

try {
  const createdOrder = await createOrder('test-token', {
    symbol: 'ES',
    side: 'buy',
    type: 'limit',
    quantity: 1,
    price: 4221.75
  });

  assert(issuedRequests.length === 1, 'createOrder should send a single request');
  const [{ body: requestBody }] = issuedRequests;
  assertDeepEqual(
    requestBody.limit_price,
    4221.75,
    'createOrder should include limit_price when submitting limit orders'
  );
  assertDeepEqual(
    requestBody.price,
    4221.75,
    'createOrder should preserve the price field for limit orders'
  );
  assert(createdOrder.limitPrice === 4221.75, 'createOrder should return normalized limit price');
  assert(!('manualProtection' in requestBody), 'Unprotected entry keeps the exact prior wire shape');
  const protectedOrder=await createOrder('test-token', {
    symbol: 'MNQ', secType:'FUT', side:'sell', type:'stop', quantity:1, stopPrice:26014.75,
    manualProtection:{stopLossPrice:26076.75,takeProfitPrice:25948.25},
  });
  assertDeepEqual(protectedOrder.manualProtection,{state:'pending_activation'},'POST acceptance is pending, not protected');
  assert(!createdOrder.manualProtection,'Legacy entry receipt is not interpreted as paired');
  assert(!mapOrderRecord({...record,manual_protection:{state:'active'}}).manualProtection,'An order is not a scoped proof of active position protection');
  assert(!mapOrderRecord({...record,status:'Rejected',manual_protection:{state:'entry_not_accepted'}}).manualProtection,'A rejected entry must not be read as a pending paired protection receipt');
  assert(issuedRequests.length === 2, 'A paired entry sends exactly one new order request');
  assertDeepEqual(issuedRequests[1].body.manualProtection,{stopLossPrice:26076.75,takeProfitPrice:25948.25},
    'Both exact confirmed protective prices are passed together on the existing /orders request');
  assertDeepEqual(issuedRequests[1].body.stop_price,26014.75,'The distinct STP entry trigger remains unmodified');
  assert(!('stop_loss_execution' in issuedRequests[1].body),'The ticket never selects a risk execution mode');
  let rejected=false;
  try {
    await createOrder('test-token', {symbol:'MNQ', side:'sell', type:'market',quantity:1,
      manualProtection:{stopLossPrice:26076.75,takeProfitPrice:NaN}});
  } catch (error) {
    rejected=error instanceof OrdersApiError;
  }
  assert(rejected && issuedRequests.length===2,'A partial/invalid link must be rejected before any order request');

} finally {
  globalThis.fetch = originalFetch;
}

const retries: Array<Record<string,unknown>> = [];
const paired = {symbol:'MNQ',secType:'FUT',side:'sell',type:'market',quantity:1,
  manualProtection:{stopLossPrice:26078.25,takeProfitPrice:25947.75},manualProtectionConfirmationId:'d7d9bc27-4dca-4029-bcb8-b85a00a9b5ab'} as const;
try {
  globalThis.fetch = async (_input,init) => {
    const body=JSON.parse(String(init?.body)) as Record<string,unknown>;
    retries.push(body);
    const headers=new Headers(init?.headers);
    assert(headers.get('X-Request-ID')===body.command_id,'The transport keeps the original idempotency ID');
    if (retries.length===1) throw new TypeError('offline unknown response');
    return new Response(JSON.stringify({order:{id:203,symbol:'MNQ',side:'SELL',status:'PendingSubmit',quantity:1,order_type:'MKT'}}),{status:200});
  };
  try { await createOrder('test-token',paired); } catch { /* explicitly retry the exact prior reviewed intent */ }
  assert(retries.length===1,'An unknown response does not cause an automatic duplicate');
  await createOrder('refreshed-test-token',paired);
  assertDeepEqual(retries[1],retries[0],'An explicit retry, even across credential refresh, sends the same pair with the same command ID');
  assert(retries[1].command_id===paired.manualProtectionConfirmationId,'The review UUID is the only ID transmitted for this protected entry');
  assert(!('manualProtectionConfirmationId' in retries[1]),'The review ID is not a new order payload field');
} finally {
  globalThis.fetch=originalFetch;
}

console.log('ordersApi mapping helpers tests passed');

const canonical = mapOrderRecord({id:416,pnl:406.53,realized_pnl:406.53,pnl_source:'canonical_ledger',pnl_quality:'AVAILABLE',broker_reported_pnl:813.06,commission_source:'broker_reported'});
assert(canonical.pnl===406.53 && canonical.brokerReportedPnl===813.06,'canonical amount and broker evidence remain distinct');
assert(canonical.pnlSource==='canonical_ledger' && canonical.commissionSource==='broker_reported','amount provenance survives REST mapping');
const unavailable=mapOrderEventToChanges({id:416,pnl:null,realized_pnl:null,pnl_source:'canonical_ledger',pnl_quality:'UNAVAILABLE',broker_reported_pnl:813.06});
assert(unavailable?.changes.pnl===null && unavailable.changes.brokerReportedPnl===813.06,'unavailable canonical event never falls back to broker');

try {
  for (const command of [closePosition, reversePosition]) {
    for (const status of ['Rejected', 'Inactive', 'ApiCancelled']) {
      let sends = 0;
      globalThis.fetch = async () => {
        sends += 1;
        return new Response(JSON.stringify({order: {id: 102, symbol: 'QQQ', status,
          quantity: 2, filled_quantity: 0, rejection_reason: 'fixture native rejection'}}));
      };
      let rejected = false;
      try { await command('test-token', {symbol: 'QQQ', contractId: 42}); }
      catch (error) { rejected = error instanceof OrdersApiError && error.message === 'fixture native rejection'; }
      assert(rejected, `${status} must surface the native reason instead of a successful position action`);
      assert(sends === 1, 'A rejected position command must not retry');
    }
    for (const status of ['PendingSubmit', 'Submitted', 'Filled']) {
      globalThis.fetch = async () => new Response(JSON.stringify({order: {id: 103, symbol: 'QQQ', status,
        quantity: 2, filled_quantity: status === 'Filled' ? 2 : 0}}));
      const order = await command('test-token', {symbol: 'QQQ'});
      assert(order.id === '103', `${status} must retain the native order response`);
    }
  }
} finally { globalThis.fetch = originalFetch; }
