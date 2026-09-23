import { store } from '@store/index';
import { setToken } from '@store/slices/authSlice';
import { clearToasts } from '@store/slices/toastSlice';
import { startStrategy } from './strategies';

const originalFetch = globalThis.fetch;
store.dispatch(setToken('test-token'));
try {
  for (const status of [400, 409, 422, 500, 503]) {
    store.dispatch(clearToasts());
    globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'Broker does not support this strategy' }), {
      status, headers: { 'Content-Type': 'application/json' }
    });
    const result = await store.dispatch(startStrategy({ strategyId: 6 }));
    if (!startStrategy.rejected.match(result)) throw new Error('Rejected start must stay rejected');
    const items = store.getState().toast.items;
    const toast = items[items.length - 1];
    if (toast?.variant !== (status < 500 ? 'warning' : 'error')) throw new Error('Business rejections and server errors must use different popup variants');
    if (toast.statusCode !== status) throw new Error('Popup must preserve error status');
  }
} finally {
  globalThis.fetch = originalFetch;
  store.dispatch(clearToasts());
  store.dispatch(setToken(null));
}
