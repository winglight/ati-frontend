import { refreshBrowserSession, AuthApiError } from './authApi';
const cases: Array<[number, string, string]> = [
  [401, 'refresh_invalid', '已失效'], [403, 'csrf_rejected', '来源校验'],
  [403, 'secure_transport_required', 'HTTPS'], [404, '', '前后端版本'],
  [405, '', '反向代理'], [429, '', '未被主动注销'], [503, 'auth_unavailable', '未被主动注销'],
  [403, 'unknown-secret-detail', 'HTTP 403']
];
for (const [status, code, expected] of cases) {
  globalThis.fetch = async (_input, init) => {
    if (init?.credentials !== 'include' || new Headers(init.headers).get('X-ATI-CSRF') !== '1') throw new Error('Cookie/CSRF contract changed');
    return new Response(JSON.stringify({ detail: { code, secret: 'DO_NOT_DISPLAY' } }), { status });
  };
  try { await refreshBrowserSession(); throw new Error('Must reject'); }
  catch (error) {
    if (!(error instanceof AuthApiError) || error.status !== status || !error.message.includes(expected) || error.message.includes('DO_NOT_DISPLAY')) throw error;
  }
}
globalThis.fetch = async () => new Response('<html>private proxy error</html>', { status: 502 });
try { await refreshBrowserSession(); throw new Error('Must reject HTML'); }
catch (error) { if (!(error instanceof AuthApiError) || error.status !== 502 || error.message.includes('private')) throw error; }
console.log('Recovery HTTP diagnostics preserve status, security and response privacy');
