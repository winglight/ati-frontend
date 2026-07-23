import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  acceptCurrentEula,
  fetchCurrentEula,
  syncCloudLicenseWithProgress,
  type LicenseRecoveryProgress,
  type EulaPayload
} from '@services/licenseApi';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import {
  loadLicenseSnapshot,
  startLicenseOnboarding
} from '@store/thunks/license';
import { hydrateLicenseSnapshot } from '@store/slices/licenseSlice';
import { isAnonymousAccessAllowed } from '@store/publicSession';
import styles from './OnboardingPage.module.css';
import i18n, { useTranslation } from '@i18n';
import { CLOUD_PLATFORM_URL } from '../config/cloudEndpoints';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type RecoveryPhase = 'idle' | 'running' | 'complete' | 'failed';

const recoveryMessage = (progress: LicenseRecoveryProgress | null): string => {
  if (!progress) return '';
  if (progress.phase === 'binding') {
    return l('Confirming Cloud membership…', '正在确认云平台会员…');
  }
  if (progress.phase === 'license_ready') {
    return l('Authorization confirmed. Preparing local services…', '授权已确认，正在准备本地服务…');
  }
  const serviceNames: Record<string, [string, string]> = {
    'broker-runner': ['Broker Runner and adapter', 'Broker Runner 与交易 Adapter'],
    'market-data': ['Market Data', 'Market Data 行情服务'],
    account: ['Account', 'Account 账户服务'],
    orders: ['Orders', 'Orders 订单服务'],
    risk: ['Risk', 'Risk 风控服务'],
    strategy: ['Strategy', 'Strategy 策略服务'],
    audit: ['Audit', 'Audit 审计服务'],
    simulation: ['Simulation', 'Simulation 仿真服务'],
    'strategy-spec': ['Strategy Spec', 'Strategy Spec 服务']
  };
  const service = serviceNames[progress.service ?? ''];
  const serviceLabel = service ? l(service[0], service[1]) : progress.service ?? '';
  if (progress.phase === 'restarting') {
    return l(`Starting ${serviceLabel}…`, `正在启动 ${serviceLabel}…`);
  }
  if (progress.phase === 'ready') {
    return l(`${serviceLabel} is ready.`, `${serviceLabel} 已就绪。`);
  }
  if (progress.phase === 'complete') {
    return l('All local services are ready. Opening ATI…', '所有本地服务均已就绪，正在进入 ATI…');
  }
  return progress.detail || l('Local service recovery failed.', '本地服务恢复失败。');
};

function OnboardingPage() {
  useTranslation();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const license = useAppSelector((state) => state.license.snapshot);
  const licenseStatus = useAppSelector((state) => state.license.status);
  const onboardingStatus = useAppSelector((state) => state.license.onboardingStatus);
  const error = useAppSelector((state) => state.license.error);
  const allowAnonymous = isAnonymousAccessAllowed();
  const isAuthenticated = allowAnonymous || (authStatus === 'authenticated' && Boolean(authToken));
  const canBindLocalEnvironment = Boolean(authToken);
  const onboardingReason = license?.onboarding_reason ?? null;

  const onboardingMessage = useMemo(() => {
    switch (onboardingReason) {
      case 'membership_expired':
        return {
          title: l('Cloud Membership Expired', '会员已过期'),
          detail: l(
            'The membership currently linked to this local environment is no longer valid. Trading services remain stopped, but local sign-in and membership recovery are available.',
            '当前本地环境绑定的云平台会员已失效。交易及业务服务保持停止，但仍可登录本地系统并恢复会员授权。'
          )
        };
      case 'cloud_membership_unbound':
        return {
          title: l('Cloud Membership Not Linked', '没有绑定云平台会员'),
          detail: l(
            'This local environment is not linked to an active Cloud Platform membership. Subscribe first or link another eligible Cloud Platform account.',
            '当前本地环境尚未绑定有效的云平台会员。你可以先重新订阅，或绑定其他具备有效会员的云平台账号。'
          )
        };
      case 'trial_ended':
        return {
          title: l('Trial Ended', '试用期已结束'),
          detail: l(
            'The local trial has ended. Trading services remain stopped until an active Cloud Platform membership is linked.',
            '本地试用期已结束。绑定有效的云平台会员前，交易及业务服务将继续保持停止。'
          )
        };
      default:
        return {
          title: l('Checking Membership Status', '正在检查会员状态'),
          detail: l(
            'The local application is loading the current authorization state.',
            '本地主程序正在读取当前授权状态。'
          )
        };
    }
  }, [onboardingReason]);

  const [eula, setEula] = useState<EulaPayload | null>(null);
  const [eulaAccepted, setEulaAccepted] = useState(false);
  const [showEula, setShowEula] = useState(false);
  const [handledCloudCallback, setHandledCloudCallback] = useState(false);
  const [recoveryPhase, setRecoveryPhase] = useState<RecoveryPhase>('idle');
  const [recoveryProgress, setRecoveryProgress] = useState<LicenseRecoveryProgress | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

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
    if (
      recoveryPhase === 'idle' &&
      license?.activation_required === false &&
      license.license_state !== 'unbound'
    ) {
      navigate('/', { replace: true });
    }
  }, [license, navigate, recoveryPhase]);

  useEffect(() => {
    if (recoveryPhase !== 'complete') return;
    const timer = window.setTimeout(() => navigate('/', { replace: true }), 1200);
    return () => window.clearTimeout(timer);
  }, [navigate, recoveryPhase]);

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
    setHandledCloudCallback(true);
    setRecoveryPhase('running');
    setRecoveryError(null);
    setRecoveryProgress({
      type: 'progress',
      phase: 'binding',
      progress: 1
    });
    void syncCloudLicenseWithProgress(
      authToken,
      {
        cloud_session_token: cloudSessionToken.trim(),
        cloud_runtime_token: cloudRuntimeToken.trim() || null,
        cloud_runtime_token_expires_at: cloudRuntimeTokenExpiresAt
      },
      (progress) => {
        setRecoveryProgress(progress);
        if (progress.snapshot) {
          dispatch(hydrateLicenseSnapshot(progress.snapshot));
        }
      }
    )
      .then((snapshot) => {
        dispatch(hydrateLicenseSnapshot(snapshot));
        window.history.replaceState(null, '', `${location.pathname}${location.hash ?? ''}`);
        setRecoveryProgress({
          type: 'complete',
          phase: 'complete',
          progress: 100,
          snapshot
        });
        setRecoveryPhase('complete');
      })
      .catch((syncError: unknown) => {
        const detail = syncError instanceof Error
          ? syncError.message
          : l('Local service recovery failed.', '本地服务恢复失败。');
        setRecoveryError(detail);
        setRecoveryPhase('failed');
      });
  }, [authToken, dispatch, handledCloudCallback, location.hash, location.pathname, location.search, navigate]);

  const productUrl = `${CLOUD_PLATFORM_URL}/#pricing`;
  const openCloudBinding = async () => {
    const returnUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${location.pathname}`
        : '/onboarding';
    const onboardingAction = await dispatch(
      startLicenseOnboarding({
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
    try {
      const response = await fetch('/api/license/cloud/bind-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          local_origin: window.location.origin
        })
      });
      const payload = await response.json().catch(() => ({})) as { studioUrl?: string; detail?: string };
      if (!response.ok || !payload.studioUrl) return;
      window.open(payload.studioUrl, 'ati-cloud-bind', 'popup=yes,width=1120,height=860,resizable=yes,scrollbars=yes');
    } catch {
      // The existing onboarding error state remains visible; no legacy manual
      // binding URL is used as a fallback.
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.panel}>
        <div className={styles.eyebrow}>ATI Local License</div>
        <h1 className={styles.title}>{onboardingMessage.title}</h1>
        <p className={styles.lead}>
          {onboardingMessage.detail}
        </p>
        {recoveryPhase !== 'idle' ? (
          <section className={styles.progressPanel} aria-live="polite">
            <div className={styles.progressHeader}>
              <div>
                <div className={styles.sectionTitle}>
                  {l('Starting local trading services', '正在启动本地交易服务')}
                </div>
                <div className={styles.progressMessage}>{recoveryMessage(recoveryProgress)}</div>
              </div>
              <div className={styles.progressPercent}>
                {Math.max(0, Math.min(100, recoveryProgress?.progress ?? 0))}%
              </div>
            </div>
            <div
              className={styles.progressTrack}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.max(0, Math.min(100, recoveryProgress?.progress ?? 0))}
            >
              <div
                className={styles.progressBar}
                style={{ width: `${Math.max(0, Math.min(100, recoveryProgress?.progress ?? 0))}%` }}
              />
            </div>
            <div className={styles.progressHint}>
              {l(
                'Keep this page open. ATI will continue automatically after every required service is ready.',
                '请保持此页面打开。所有必要服务就绪后，ATI 将自动进入主页面。'
              )}
            </div>
          </section>
        ) : null}
        <div className={styles.recoveryNotice}>
          {l(
            'The main API and frontend stay online so you can sign in and recover access. Other backend and trading services remain disabled until authorization succeeds.',
            '主程序后端与前端会保持运行，以便你登录并恢复授权；其他后台及交易服务在授权成功前仍保持停用。'
          )}
        </div>
        <div className={styles.notice}>
          {l('ATI may only run with an IB Paper account. Connecting to or using IB Live is strictly prohibited. Strategies, signals, and trading flows are for education and research only and are not investment advice.', 'ATI 仅允许运行在 IB Paper 账号下，严禁连接或使用 IB Live。系统中的策略、信号和交易流程仅用于教育与研究，不构成任何投资建议。')}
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

        <div className={styles.cloudActionPanel}>
          <div>
            <div className={styles.sectionTitle}>{l('Renew Membership', '重新订阅会员')}</div>
            <p className={styles.sectionText}>{l('Open the Cloud Platform membership page to choose a plan and renew access.', '前往云平台会员页面选择方案并重新订阅。')}</p>
          </div>
          <a className={styles.primaryButton} href={productUrl} target="_blank" rel="noreferrer">
            {l('Go to Membership Platform', '去会员平台重新订阅')}
          </a>
        </div>

        <div className={styles.eulaSection}>
          <label className={styles.checkboxRow}>
            <input type="checkbox" checked={eulaAccepted} onChange={(event) => setEulaAccepted(event.target.checked)} />
            <span>
              {l('I have read and accept the current EULA', '我已阅读并同意当前 EULA')}
              {eula ? l(` (version ${eula.version})`, `（版本 ${eula.version}）`) : ''}
            </span>
          </label>
          <button type="button" className={styles.textButton} onClick={() => setShowEula((current) => !current)}>
            {showEula ? l('Hide EULA', '收起 EULA') : l('View EULA', '查看 EULA')}
          </button>
          {showEula && eula ? <pre className={styles.eulaContent}>{eula.content}</pre> : null}
        </div>

        {recoveryError || error ? <div className={styles.error}>{recoveryError || error}</div> : null}

        <div className={styles.actions}>
          {!canBindLocalEnvironment ? (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => navigate('/login', { state: { from: '/onboarding' } })}
            >
              {l('Sign In to Local Account', '登录本地账号')}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.primaryButton}
            disabled={
              !canBindLocalEnvironment ||
              !eulaAccepted ||
              onboardingStatus === 'loading' ||
              recoveryPhase === 'running' ||
              recoveryPhase === 'complete'
            }
            onClick={() => void openCloudBinding()}
          >
            {l('Link Another Cloud Membership', '重新绑定其他云平台会员')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default OnboardingPage;
