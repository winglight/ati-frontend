import {
  hasCloudEnvironmentBinding,
  resolveLicenseStartupAction,
  syncCloudLicense,
  type LicenseSnapshot
} from './licenseApi';

const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, received ${String(actual)}`);
  }
};

const snapshot = (overrides: Partial<LicenseSnapshot>): LicenseSnapshot => ({
  license_state: 'unbound',
  onboarding_reason: 'cloud_membership_unbound',
  environment_id: null,
  install_id: 'install_test',
  machine_fingerprint_hash: 'fingerprint_test',
  activation_required: true,
  activation_session_id: null,
  allowed_services: [],
  service_policies: {},
  subscription: {
    status: 'inactive',
    plan_code: null,
    billing_interval: 'monthly',
    trial_days: 0,
    trial_ends_at: null,
    current_period_end: null,
    auto_convert_to_billing_interval: 'monthly'
  },
  available_plans: [],
  ...overrides
});

const unbound = snapshot({});
assertEqual(hasCloudEnvironmentBinding(unbound), false, 'A first-run environment is unbound');
assertEqual(resolveLicenseStartupAction(unbound), 'binding', 'Binding must be the first-run action');

const expiredBound = snapshot({
  license_state: 'expired_hard',
  onboarding_reason: 'membership_expired',
  environment_id: 'env_bound',
  runtime_lease: {
    user_id: 'user_bound',
    expires_at: '2026-01-01T00:00:00Z'
  }
});
assertEqual(hasCloudEnvironmentBinding(expiredBound), true, 'An expired lease remains bound');
assertEqual(
  resolveLicenseStartupAction(expiredBound),
  'membership',
  'A bound but expired environment must request membership activation'
);

assertEqual(
  resolveLicenseStartupAction(snapshot({ activation_required: false, environment_id: 'env_active' })),
  null,
  'An active bound environment needs no startup action'
);

const originalFetch = globalThis.fetch;
const capturedRequests: Array<{ url: string; init?: RequestInit }> = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  capturedRequests.push({ url: String(input), init });
  return new Response(JSON.stringify(snapshot({
    license_state: 'active',
    activation_required: false,
    environment_id: 'env_bound',
    runtime_recovery: {
      operation_id: 'recovery_frontend_test',
      status: 'scheduled'
    }
  })), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}) as typeof fetch;

const accepted = await syncCloudLicense('local-token', {
  cloud_session_token: 'cloud-session',
  recovery_operation_id: 'recovery_frontend_test'
});
const capturedRequest = capturedRequests[0];
if (!capturedRequest) {
  throw new Error('Cloud binding request was not sent');
}
assertEqual(
  accepted.runtime_recovery?.status,
  'scheduled',
  'Cloud binding should return after backend recovery is scheduled'
);
assertEqual(
  capturedRequest.url.endsWith('/api/license/cloud/sync'),
  true,
  'Cloud binding should use the short JSON endpoint instead of a long recovery stream'
);
assertEqual(
  JSON.parse(String(capturedRequest.init?.body)).recovery_operation_id,
  'recovery_frontend_test',
  'Cloud binding should correlate subsequent WebSocket recovery events'
);
globalThis.fetch = originalFetch;
