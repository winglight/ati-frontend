import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@i18n';
import Modal from '@components/modals/Modal';
import { resolveLicenseStartupAction } from '@services/licenseApi';
import {
  buildStudioMembershipPurchaseUrl,
  LOCAL_MEMBERSHIP_PURCHASE_EVENT,
  type MembershipPurchaseRequest
} from '@services/membershipPurchase';
import { useAppSelector } from '@store/hooks';

const reasonText = (
  request: MembershipPurchaseRequest,
  chinese: boolean
): { title: string; message: string } => {
  if (request.reason === 'credits_required') {
    return {
      title: chinese ? 'Credits 不足' : 'Not enough credits',
      message: chinese
        ? `${request.feature} 所需 Credits 超过当前余额。请前往 Studio 会员中心购买 Credits。`
        : `${request.feature} needs more credits than your current balance. Open the Studio Member Center to purchase credits.`
    };
  }
  if (request.reason === 'membership_expired') {
    return {
      title: chinese ? '会员已过期' : 'Membership expired',
      message: chinese
        ? '当前绑定会员已经过期。请前往 Studio 会员中心续费或选择新的会员套餐。'
        : 'The bound membership has expired. Open the Studio Member Center to renew or choose another plan.'
    };
  }
  if (request.reason === 'membership_required') {
    return {
      title: chinese ? '需要有效会员' : 'Active membership required',
      message: chinese
        ? '此本地环境需要绑定有效会员。请前往 Studio 会员中心选择套餐。'
        : 'This local environment needs an active membership. Open the Studio Member Center to choose a plan.'
    };
  }
  const plan = request.requiredPlan === 'pro' ? 'ATI Pro' : 'ATI Research';
  return {
    title: chinese ? '需要升级会员' : 'Membership upgrade required',
    message: chinese
      ? `${request.feature} 需要 ${plan} 或更高套餐。请前往 Studio 会员中心查看。`
      : `${request.feature} requires ${plan} or a higher plan. Open the Studio Member Center to continue.`
  };
};

export default function MembershipPurchasePrompt() {
  const { i18n } = useTranslation();
  const [request, setRequest] = useState<MembershipPurchaseRequest | null>(null);
  const license = useAppSelector((state) => state.license.snapshot);
  const automaticPromptKeyRef = useRef<string | null>(null);
  const chinese = i18n.language.toLowerCase().startsWith('zh');

  useEffect(() => {
    const handleRequest = (event: Event) => {
      const detail = (event as CustomEvent<MembershipPurchaseRequest>).detail;
      if (detail?.reason && detail.feature) {
        setRequest(detail);
      }
    };
    window.addEventListener(LOCAL_MEMBERSHIP_PURCHASE_EVENT, handleRequest);
    return () => window.removeEventListener(LOCAL_MEMBERSHIP_PURCHASE_EVENT, handleRequest);
  }, []);

  useEffect(() => {
    if (resolveLicenseStartupAction(license) !== 'membership') {
      automaticPromptKeyRef.current = null;
      return;
    }
    const promptKey = license?.environment_id || license?.install_id || 'bound-membership-invalid';
    if (automaticPromptKeyRef.current === promptKey) return;
    automaticPromptKeyRef.current = promptKey;
    setRequest({
      reason: 'membership_expired',
      feature: 'Local trading system'
    });
  }, [license]);

  if (!request) return null;
  const copy = reasonText(request, chinese);
  const close = () => {
    const shouldReturn = request.returnOnCancel === true;
    setRequest(null);
    if (shouldReturn) {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        window.location.assign('/');
      }
    }
  };
  const openMemberCenter = () => {
    const url = buildStudioMembershipPurchaseUrl(request);
    window.open(url, '_blank', 'noopener,noreferrer');
    setRequest(null);
  };

  return (
    <Modal
      open
      onClose={close}
      title={copy.title}
      subtitle={copy.message}
      size="md"
      actions={[
        {
          label: chinese ? '暂不前往' : 'Not now',
          onClick: close,
          variant: 'secondary'
        },
        {
          label: chinese ? '打开 Studio 会员中心' : 'Open Studio Member Center',
          onClick: openMemberCenter,
          // Modal automatically invokes onClose for non-secondary actions.
          // Checkout confirmation already closes explicitly and must not run
          // the cancel navigation path.
          variant: 'secondary'
        }
      ]}
    >
      <p>
        {chinese
          ? '本地交易系统不会直接处理会员或 Credits 购买。确认后将打开云端 Studio，并自动显示对应的会员购买弹窗。'
          : 'The local trading system does not process memberships or credit purchases. After confirmation, Cloud Studio will open the appropriate purchase dialog automatically.'}
      </p>
      {request.message?.trim() && request.message.trim() !== copy.message ? (
        <p>{request.message.trim()}</p>
      ) : null}
    </Modal>
  );
}
