import {
  isCloudBindingRequiredFailure,
  shouldIgnoreRequestFailure,
  shouldRecoverSessionFromUnauthorized
} from './fetchGuard';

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

assertEqual(
  shouldIgnoreRequestFailure('https://www.google-analytics.com/g/collect?v=2&tid=G-TEST'),
  true,
  'Google Analytics browser collection failures should be ignored'
);

assertEqual(
  shouldIgnoreRequestFailure('https://region1.google-analytics.com/g/collect?v=2&tid=G-TEST'),
  true,
  'Google Analytics regional collection failures should be ignored'
);

assertEqual(
  shouldIgnoreRequestFailure('https://stats.g.doubleclick.net/g/collect?v=2&tid=G-TEST'),
  true,
  'Google Analytics DoubleClick collection failures should be ignored'
);

assertEqual(
  shouldIgnoreRequestFailure('https://www.google-analytics.com/debug'),
  false,
  'Only known analytics collection endpoints should be ignored'
);

assertEqual(
  shouldIgnoreRequestFailure('/api/orders'),
  false,
  'Trading-system API failures must still be handled'
);

assertEqual(
  isCloudBindingRequiredFailure('cloud_binding_required'),
  true,
  'A dedicated binding error must open the binding flow instead of membership purchase'
);

assertEqual(
  isCloudBindingRequiredFailure('cloud_membership_required', 'cloud_membership_unbound'),
  true,
  'A legacy unbound membership response must not open membership purchase'
);

assertEqual(
  isCloudBindingRequiredFailure('cloud_membership_expired', 'membership_expired'),
  false,
  'An expired bound membership must still open membership purchase'
);
