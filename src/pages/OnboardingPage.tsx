import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  acceptCurrentEula,
  fetchCurrentEula,
  type EulaPayload
} from '@services/licenseApi';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import {
  loadLicenseSnapshot,
  startLicenseOnboarding,
  syncCloudLicenseFromCallback
} from '@store/thunks/license';
import { isAnonymousAccessAllowed } from '@store/publicSession';
import styles from './OnboardingPage.module.css';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

const DEFAULT_CLOUD_PLATFORM_URL = 'https://ati.broyustudio.com';
const LOCAL_CLOUD_PLATFORM_URL = 'http://localhost:5273';

const isDevelopmentEnvironment = (appEnv?: string | null): boolean => {
  const browserHostname =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname.toLowerCase()
      : '';
  const isLocalBrowser =
    browserHostname === 'localhost' ||
    browserHostname === '127.0.0.1' ||
    browserHostname === '0.0.0.0';
  const buildEnv = import.meta.env as ImportMetaEnv & {
    APP_ENV?: string;
    VITE_APP_ENV?: string;
  };
  if (!isLocalBrowser) {
    return false;
  }
  // The backend system-info request is asynchronous. Keep the initial local
  // binding target local even when this frontend was built in production mode.
  const serverEnv = String(appEnv ?? '').trim().toLowerCase();
  if (serverEnv) {
    return serverEnv === 'development' || serverEnv === 'local' || serverEnv === 'dev';
  }
  const env = String(buildEnv.VITE_APP_ENV || buildEnv.APP_ENV || buildEnv.MODE || '')
    .trim()
    .toLowerCase();
  if (import.meta.env.DEV || env === 'development' || env === 'local') {
    return true;
  }
  return true;
};

const resolveCloudPlatformUrl = (appEnv?: string | null): string =>
  isDevelopmentEnvironment(appEnv) ? LOCAL_CLOUD_PLATFORM_URL : DEFAULT_CLOUD_PLATFORM_URL;

function OnboardingPage() {
  useTranslation();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const systemInfo = useAppSelector((state) => state.system.info);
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

  const cloudPlatformUrl = useMemo(
    () => resolveCloudPlatformUrl(systemInfo?.appEnv),
    [systemInfo?.appEnv]
  );

  const productUrl = useMemo(() => `${cloudPlatformUrl}/#pricing`, [cloudPlatformUrl]);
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

        {error ? <div className={styles.error}>{error}</div> : null}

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
            disabled={!canBindLocalEnvironment || !eulaAccepted || onboardingStatus === 'loading'}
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
