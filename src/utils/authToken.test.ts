import { getJwtExpirationMs, getJwtPayload, isJwtExpired } from './authToken.js';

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

const buildToken = (payload: Record<string, unknown>): string =>
  [
    encodeBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    encodeBase64Url(JSON.stringify(payload)),
    'signature'
  ].join('.');

const expiredToken = buildToken({ sub: 'chy', exp: 1000 });
const freshToken = buildToken({ sub: 'chy', exp: 2000 });
const noExpirationToken = buildToken({ sub: 'chy' });

assertEqual(
  getJwtPayload(buildToken({ sub: 'chy', roles: ['admin'], exp: 2000 }))?.sub,
  'chy',
  'should decode the JWT payload used to bootstrap the websocket-authenticated session'
);

assertEqual(
  getJwtExpirationMs(expiredToken),
  1000000,
  'should decode JWT exp in seconds to milliseconds'
);

assertEqual(
  isJwtExpired(expiredToken, 1000001, 0),
  true,
  'should treat tokens past exp as expired'
);

assertEqual(
  isJwtExpired(freshToken, 1000001, 0),
  false,
  'should keep tokens whose exp is still in the future'
);

assertEqual(
  isJwtExpired(freshToken, 1970001, 30000),
  true,
  'should account for clock skew before using a token'
);

assertEqual(
  isJwtExpired(noExpirationToken, 1000001, 0),
  false,
  'should leave tokens without an exp claim to server-side validation'
);

assertEqual(
  isJwtExpired('not-a-jwt', 1000001, 0),
  false,
  'should leave malformed tokens to server-side validation'
);
