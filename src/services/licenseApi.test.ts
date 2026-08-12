import {
  hasCloudEnvironmentBinding,
  resolveLicenseStartupAction,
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
