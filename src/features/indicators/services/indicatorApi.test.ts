import { createIndicator, deleteIndicator, getIndicator, IndicatorApiError, listIndicators, updateIndicator } from './indicatorApi';

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const originalFetch = globalThis.fetch;
let status = 404;
let payload: unknown = { detail: 'Not Found' };
const calls: Array<{ url: string; init?: RequestInit }> = [];
globalThis.fetch = async (input, init) => {
  calls.push({ url: String(input), init });
  return new Response(status === 204 ? null : JSON.stringify(payload), { status });
};

try {
  const items = await listIndicators(null, 'a & b');
  assert(items.length === 0, 'a404 from the list endpoint means an empty library');
  const url = new URL(calls[0].url);
  assert(url.searchParams.get('limit') === '10' && url.searchParams.get('q') === 'a & b', 'list encodes query and limits results');
  let detailError: unknown;
  try { await getIndicator('fixture-token', 'missing'); } catch (error) { detailError = error; }
  assert(detailError instanceof IndicatorApiError && detailError.response.status === 404, 'detail404 remains an error');

  status = 409; payload = { detail: { code: 'duplicate', existingId: 'existing' } };
  let conflict: unknown;
  try { await createIndicator('fixture-token', { name: 'Fixture', sourceCode: 'plot(close)' }); } catch (error) { conflict = error; }
  assert(conflict instanceof IndicatorApiError && conflict.response.status === 409, 'conflicts preserve their status');
  assert(JSON.stringify(conflict.response.data) === JSON.stringify(payload), 'UI duplicate detail fields are preserved');

  status = 200; payload = { id: 'saved' };
  await updateIndicator('fixture-token', 'a/b', 7, { name: 'Fixture', sourceCode: 'plot(close)' });
  const update = calls[calls.length - 1];
  assert(update.url.endsWith('/api/indicators/a%2Fb'), 'definition ids are encoded');
  assert(new Headers(update.init?.headers).get('If-Match') === '7', 'optimistic-concurrency header is preserved');
  assert(new Headers(update.init?.headers).get('Authorization') === 'Bearer fixture-token', 'explicit session token is forwarded');
  assert(update.init?.method === 'PUT' && JSON.parse(String(update.init.body)).name === 'Fixture', 'update method and body are preserved');
  status = 204; await deleteIndicator('fixture-token', 'saved');
  assert(calls[calls.length - 1].init?.method === 'DELETE', 'empty204 deletion succeeds');
} finally { globalThis.fetch = originalFetch; }
console.log('Indicator guarded transport and error compatibility tests passed');
