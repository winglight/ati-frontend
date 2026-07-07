import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  acceptCurrentEula,
  fetchCurrentEula,
  joinLicenseWaitingList,
  type EulaPayload
} from '@services/licenseApi';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import {
  completeLicenseOnboarding,
  loadLicenseSnapshot,
  runLicenseCheckout,
  startLicenseOnboarding,
  syncCloudLicenseFromCallback
} from '@store/thunks/license';
import { isAnonymousAccessAllowed } from '@store/publicSession';
import styles from './OnboardingPage.module.css';

function OnboardingPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const authUser = useAppSelector((state) => state.auth.user);
  const license = useAppSelector((state) => state.license.snapshot);
  const licenseStatus = useAppSelector((state) => state.license.status);
  const onboardingStatus = useAppSelector((state) => state.license.onboardingStatus);
  const checkoutStatus = useAppSelector((state) => state.license.checkoutStatus);
  const error = useAppSelector((state) => state.license.error);
  const allowAnonymous = isAnonymousAccessAllowed();
  const isAuthenticated = allowAnonymous || (authStatus === 'authenticated' && Boolean(authToken));
  const bindingGraceExpired = Boolean(license?.activation_required);

  const [planCode, setPlanCode] = useState<'starter' | 'pro'>('pro');
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'yearly'>('monthly');
  const [eula, setEula] = useState<EulaPayload | null>(null);
  const [eulaAccepted, setEulaAccepted] = useState(false);
  const [showEula, setShowEula] = useState(false);
  const [waitingEmail, setWaitingEmail] = useState('');
  const [waitingNote, setWaitingNote] = useState('');
  const [waitingMessage, setWaitingMessage] = useState<string | null>(null);
  const [handledCloudCallback, setHandledCloudCallback] = useState(false);

  useEffect(() => {
    if (licenseStatus === 'idle') {
      void dispatch(loadLicenseSnapshot());
    }
  }, [dispatch, licenseStatus]);

  useEffect(() => {
    let active = true;
    void fetchCurrentEula()
      .then((payload) => {
        if (active) {
          setEula(payload);
        }
      })
      .catch(() => {
        if (active) {
          setEula(null);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!license) {
      return;
    }
    const currentPlanCode = license.subscription?.plan_code;
    if (currentPlanCode === 'starter' || currentPlanCode === 'pro') {
      setPlanCode(currentPlanCode);
    }
    const interval = license.subscription?.billing_interval;
    if (interval === 'monthly' || interval === 'yearly') {
      setBillingInterval(interval);
    }
  }, [license]);

  useEffect(() => {
    if (license?.activation_required === false && license.license_state !== 'unbound') {
      navigate('/', { replace: true });
    }
  }, [license, navigate]);

  useEffect(() => {
    if (handledCloudCallback || !authToken) {
      return;
    }
    const params = new URLSearchParams(location.search);
    const cloudSessionToken =
      params.get('cloud_session_token') ?? params.get('ati_cloud_session') ?? '';
    const cloudRuntimeToken = params.get('cloud_runtime_token') ?? params.get('runtime_token') ?? '';
    const cloudRuntimeTokenExpiresAt =
      params.get('cloud_runtime_token_expires_at') ?? params.get('runtime_token_expires_at') ?? null;
    if (!cloudSessionToken.trim()) {
      return;
    }
    const cloudGatewayUrl = params.get('cloud_gateway_url') ?? params.get('cloud_gateway') ?? null;
    setHandledCloudCallback(true);
    void dispatch(
      syncCloudLicenseFromCallback({
        cloudSessionToken: cloudSessionToken.trim(),
        cloudGatewayUrl,
        cloudRuntimeToken: cloudRuntimeToken.trim() || null,
        cloudRuntimeTokenExpiresAt
      })
    ).then((action) => {
      if (syncCloudLicenseFromCallback.fulfilled.match(action)) {
        const cleaned = `${location.pathname}${location.hash ?? ''}`;
        navigate(cleaned, { replace: true });
      }
    });
  }, [authToken, dispatch, handledCloudCallback, location.hash, location.pathname, location.search, navigate]);

  const selectedPlan = useMemo(
    () => license?.available_plans?.find((item) => item.code === planCode) ?? null,
    [license?.available_plans, planCode]
  );

  const startFlow = async (useTrial: boolean) => {
    if (!eulaAccepted) {
      return;
    }
    const returnUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${location.pathname}`
        : '/onboarding';
    const onboardingAction = await dispatch(
      startLicenseOnboarding({
        selectedPlanCode: planCode,
        selectedBillingInterval: billingInterval,
        returnUrl
      })
    );
    if (!startLicenseOnboarding.fulfilled.match(onboardingAction)) {
      return;
    }
    if (!isAuthenticated) {
      navigate('/login', { state: { from: '/onboarding' } });
      return;
    }
    if (!authToken) {
      return;
    }
    try {
      await acceptCurrentEula(authToken);
    } catch {
      return;
    }
    const checkoutAction = await dispatch(
      runLicenseCheckout({
        planCode,
        billingInterval,
        useTrial
      })
    );
    if (!runLicenseCheckout.fulfilled.match(checkoutAction)) {
      return;
    }
    const completeAction = await dispatch(completeLicenseOnboarding());
    if (completeLicenseOnboarding.fulfilled.match(completeAction)) {
      void dispatch(loadLicenseSnapshot());
      navigate('/', { replace: true });
    }
  };

  const submitWaitingList = async () => {
    if (!waitingEmail.trim()) {
      return;
    }
    try {
      await joinLicenseWaitingList({
        email: waitingEmail.trim(),
        requested_plan_code: planCode,
        note: waitingNote.trim() || undefined
      });
      setWaitingMessage('已加入 Waiting List，并已排入 Cloudflare 邮件通知队列。');
      setWaitingNote('');
    } catch (error) {
      const message = error instanceof Error ? error.message : '加入 Waiting List 失败';
      setWaitingMessage(message);
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <div className={styles.eyebrow}>ATI Local Onboarding</div>
        <h1 className={styles.title}>本地环境尚未授权</h1>
        <p className={styles.lead}>
          完成初始安装后，需要先登录云端账号，再选择试用或订阅并激活当前本地环境。
        </p>
        {bindingGraceExpired ? (
          <div className={styles.error}>
            新安装 24 小时绑定宽限期已结束，系统基础功能和后台服务已禁用。当前仅保留主程序与云端绑定能力，请先完成绑定。
          </div>
        ) : null}
        <div className={styles.notice}>
          ATI 仅允许运行在 IB Paper 账号下，严禁连接或使用 IB Live。系统中的策略、信号和交易流程仅用于教育与研究，不构成任何投资建议。
        </div>

        <div className={styles.metaGrid}>
          <div>
            <div className={styles.metaLabel}>License State</div>
            <div className={styles.metaValue}>{license?.license_state ?? 'detecting'}</div>
          </div>
          <div>
            <div className={styles.metaLabel}>Environment</div>
            <div className={styles.metaValue}>{license?.environment_id ?? 'unbound'}</div>
          </div>
          <div>
            <div className={styles.metaLabel}>Fingerprint</div>
            <div className={styles.metaValue}>{license?.machine_fingerprint_hash ?? 'n/a'}</div>
          </div>
        </div>

        <div className={styles.controls}>
          <div className={styles.sectionTitle}>选择订阅等级</div>
          <div className={styles.planRow}>
            <button
              type="button"
              className={planCode === 'starter' ? styles.planButtonActive : styles.planButton}
              onClick={() => setPlanCode('starter')}
            >
              Starter
            </button>
            <button
              type="button"
              className={planCode === 'pro' ? styles.planButtonActive : styles.planButton}
              onClick={() => setPlanCode('pro')}
            >
              Pro
            </button>
          </div>

          <div className={styles.sectionTitle}>计费周期</div>
          <div className={styles.planRow}>
            <button
              type="button"
              className={billingInterval === 'monthly' ? styles.planButtonActive : styles.planButton}
              onClick={() => setBillingInterval('monthly')}
            >
              月付
            </button>
            <button
              type="button"
              className={billingInterval === 'yearly' ? styles.planButtonActive : styles.planButton}
              onClick={() => setBillingInterval('yearly')}
            >
              年付
            </button>
          </div>

          {selectedPlan ? (
            <div className={styles.planSummary}>
              <div>{selectedPlan.name}</div>
              <div>
                月付 ${selectedPlan.monthly_price} / 年付 ${selectedPlan.yearly_price} / 年付优惠{' '}
                {selectedPlan.annual_discount_percent}%
              </div>
              <div>默认试用 {selectedPlan.default_trial_days} 天，试用结束后默认自动转月付。</div>
            </div>
          ) : null}
        </div>

        <div className={styles.eulaSection}>
          <label className={styles.checkboxRow}>
            <input type="checkbox" checked={eulaAccepted} onChange={(event) => setEulaAccepted(event.target.checked)} />
            <span>
              我已阅读并同意当前 EULA
              {eula ? `（版本 ${eula.version}）` : ''}
            </span>
          </label>
          <button type="button" className={styles.textButton} onClick={() => setShowEula((current) => !current)}>
            {showEula ? '收起 EULA' : '查看 EULA'}
          </button>
          {showEula && eula ? <pre className={styles.eulaContent}>{eula.content}</pre> : null}
        </div>

        {error ? <div className={styles.error}>{error}</div> : null}

        <div className={styles.actions}>
          {!isAuthenticated ? (
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => navigate('/login', { state: { from: '/onboarding' } })}
            >
              登录云端并继续
            </button>
          ) : null}
          <button
            type="button"
            className={styles.primaryButton}
            disabled={!eulaAccepted || onboardingStatus === 'loading' || checkoutStatus === 'loading'}
            onClick={() => void startFlow(true)}
          >
            开始 7 天试用并激活
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={!isAuthenticated || !eulaAccepted || onboardingStatus === 'loading' || checkoutStatus === 'loading'}
            onClick={() => void startFlow(false)}
          >
            直接订阅并激活
          </button>
        </div>

        <div className={styles.waitingSection}>
          <div className={styles.sectionTitle}>Waiting List</div>
          <div className={styles.waitingLead}>
            如果你还没准备好立即开通，可以先登记邮箱；管理员开放资格或升级计划时，系统会自动通过 Cloudflare 邮件链路发送通知。
          </div>
          <div className={styles.waitingForm}>
            <input
              className={styles.textInput}
              type="email"
              placeholder="name@example.com"
              value={waitingEmail}
              onChange={(event) => setWaitingEmail(event.target.value)}
            />
            <input
              className={styles.textInput}
              type="text"
              placeholder="备注（可选）"
              value={waitingNote}
              onChange={(event) => setWaitingNote(event.target.value)}
            />
            <button type="button" className={styles.secondaryButton} onClick={() => void submitWaitingList()}>
              加入 Waiting List
            </button>
          </div>
          {waitingMessage ? <div className={styles.waitingMessage}>{waitingMessage}</div> : null}
          {authUser ? <div className={styles.metaLabel}>当前登录用户：{authUser.username}</div> : null}
        </div>
      </div>
    </div>
  );
}

export default OnboardingPage;
