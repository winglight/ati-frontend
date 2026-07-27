import { CLOUD_STUDIO_URL } from '../config/cloudEndpoints';

export type MembershipPurchaseReason =
  | 'membership_required'
  | 'membership_expired'
  | 'capability_required'
  | 'credits_required';

export interface MembershipPurchaseRequest {
  reason: MembershipPurchaseReason;
  feature: string;
  message?: string;
  requiredPlan?: 'research' | 'pro';
  returnOnCancel?: boolean;
}

export const LOCAL_MEMBERSHIP_PURCHASE_EVENT = 'ati:local-membership-purchase-required';

export const buildStudioMembershipPurchaseUrl = (
  request: MembershipPurchaseRequest
): string => {
  const studio = new URL('/workflows', CLOUD_STUDIO_URL);
  studio.searchParams.set('purchaseReason', request.reason);
  studio.searchParams.set('feature', request.feature);
  if (request.requiredPlan) {
    studio.searchParams.set('requiredPlan', request.requiredPlan);
  }
  if (request.message?.trim()) {
    studio.searchParams.set('message', request.message.trim());
  }
  return studio.toString();
};

export const requestMembershipPurchase = (
  request: MembershipPurchaseRequest
): void => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<MembershipPurchaseRequest>(
    LOCAL_MEMBERSHIP_PURCHASE_EVENT,
    { detail: request }
  ));
};
