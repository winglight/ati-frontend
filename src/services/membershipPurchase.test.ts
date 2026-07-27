import { buildStudioMembershipPurchaseUrl } from './membershipPurchase.js';

const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${expected}\nReceived: ${actual}`);
  }
};

const capabilityUrl = new URL(buildStudioMembershipPurchaseUrl({
  reason: 'capability_required',
  feature: 'Runtime simulation',
  requiredPlan: 'pro',
  message: 'Runtime simulation requires ATI Pro.'
}));

assertEqual(
  capabilityUrl.origin,
  'https://ati-studio.broyustudio.com',
  'local purchase confirmation should open Cloud Studio'
);
assertEqual(
  capabilityUrl.searchParams.get('purchaseReason'),
  'capability_required',
  'Studio should receive the purchase reason'
);
assertEqual(
  capabilityUrl.searchParams.get('requiredPlan'),
  'pro',
  'Studio should receive the backend-required plan'
);
assertEqual(
  capabilityUrl.searchParams.get('feature'),
  'Runtime simulation',
  'Studio should receive the blocked feature'
);

const creditsUrl = new URL(buildStudioMembershipPurchaseUrl({
  reason: 'credits_required',
  feature: 'AI strategy creation'
}));

assertEqual(
  creditsUrl.searchParams.get('purchaseReason'),
  'credits_required',
  'credit failures should open the credit-aware Studio dialog'
);
assertEqual(
  creditsUrl.searchParams.has('requiredPlan'),
  false,
  'credit purchase should not imply a membership plan change'
);
