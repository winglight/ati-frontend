import { login, AuthApiError } from './authApi';

const cases: Array<[number, unknown, string]> = [
  [401, { detail: 'Invalid username or password' }, '账号密码'],
  [403, { detail: 'Invalid username or password' }, '账号密码'],
  [403, { detail: { code: 'csrf_rejected', message: 'DO_NOT_DISPLAY' } }, '来源校验'],
  [403, { detail: { code: 'secure_transport_required' } }, 'HTTPS'],
  [403, { detail: { code: 'DO_NOT_DISPLAY' } }, '访问限制'],
  [403, { detail: 'DO_NOT_DISPLAY' }, 'HTTP 403'],
  [403, null, 'HTTP 403'],
  [403, [], 'HTTP 403'],
  [404, {}, '前后端版本'], [405, {}, '反向代理路由'],
  [429, {}, 'HTTP 429'], [503, {}, 'HTTP 503'], [422, {}, 'HTTP 422'],
  [500, { detail: { code: 'csrf_rejected' } }, '服务暂时不可用']
];

for (const [status, payload, expected] of cases) {
  globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (!String(input).endsWith('/api/login') || init?.method !== 'POST' || init.credentials !== 'include'
      || headers.get('X-ATI-CSRF') !== '1' || headers.get('X-ATI-Client') !== 'browser'
      || init.body !== JSON.stringify({ username: 'synthetic-user', password: 'synthetic-password' })) {
      throw new Error('Interactive login request contract changed');
    }
    return new Response(JSON.stringify(payload), { status });
  };
  try { await login('synthetic-user', 'synthetic-password'); throw new Error('Must reject'); }
  catch (error) {
    if (!(error instanceof AuthApiError) || error.status !== status || !error.message.includes(expected)
      || error.message.includes('DO_NOT_DISPLAY')) throw error;
  }
}
for (const body of ['<html>DO_NOT_DISPLAY</html>', 'error code: 1010 DO_NOT_DISPLAY', '']) {
  globalThis.fetch = async () => new Response(body, { status: 403 });
  try { await login('synthetic-user', 'synthetic-password'); throw new Error('Must reject'); }
  catch (error) {
    if (!(error instanceof AuthApiError) || error.status !== 403 || !error.message.includes('HTTP 403')
      || error.message.includes('DO_NOT_DISPLAY') || error.message.includes('账号密码')) throw error;
  }
}
console.log('Login diagnostics distinguish known errors without exposing raw responses or changing auth requests');
