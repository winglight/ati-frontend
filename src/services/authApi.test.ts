import { mapSessionUserPayload, sessionUserFromToken } from './authApi.js';

const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${expected}\nReceived: ${actual}`);
  }
};

const encodeBase64Url = (value: string): string =>
  globalThis
    .btoa(value)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

const token = [
  encodeBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
  encodeBase64Url(JSON.stringify({ sub: 'admin', roles: ['admin'], exp: 4102444800 })),
  'signature'
].join('.');

const provisional = sessionUserFromToken(token);
assertEqual(provisional.username, 'admin', 'should bootstrap the username without calling /api/auth/me');
assertEqual(provisional.roles[0], 'admin', 'should bootstrap roles from the signed token claims');
assertEqual(provisional.language, null, 'language should wait for the auth.current websocket snapshot');

const pushed = mapSessionUserPayload({
  username: 'admin',
  roles: ['admin'],
  expires_at: '2100-01-01T00:00:00+00:00',
  language: 'zh'
});
assertEqual(pushed?.expiresAt, '2100-01-01T00:00:00+00:00', 'should map pushed snake-case fields');
assertEqual(pushed?.language, 'zh', 'should hydrate language from the websocket snapshot');

console.log('Auth API websocket snapshot tests passed');
