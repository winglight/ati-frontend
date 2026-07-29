import { shouldRecoverSessionFromUnauthorized } from './fetchGuard';

const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, received ${String(actual)}`);
  }
};

const verifiedHeaders = new Headers({
  'X-Auth-Token-Verified': 'true',
  'X-Auth-User-Present': 'true',
  'X-Auth-Error': 'none'
});

assertEqual(
  shouldRecoverSessionFromUnauthorized(
    { status: 401, headers: verifiedHeaders },
    '/orders/pnl-calendar/overview'
  ),
  false,
  'A downstream PnL 401 with a verified session must not trigger auto-login'
);

assertEqual(
  shouldRecoverSessionFromUnauthorized(
    { status: 401, headers: new Headers({ 'X-Auth-Token-Verified': 'false' }) },
    '/orders/pnl-calendar/overview'
  ),
  true,
  'An unverified session 401 should trigger session recovery'
);

assertEqual(
  shouldRecoverSessionFromUnauthorized(
    { status: 401, headers: new Headers() },
    '/api/auth/me'
  ),
  false,
  'The auth session probe must handle its own 401 without recursive recovery'
);
