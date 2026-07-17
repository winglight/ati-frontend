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
  const bindingGraceExpired = Boolean(license?.activation_required);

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
        <h1 className={styles.title}>{l('Local Environment Not Authorized', '本地环境尚未授权')}</h1>
        <p className={styles.lead}>
          {l('This local environment must be linked to a Cloud Platform account. Subscription details and purchases are handled on the Cloud Platform product page; this page only handles EULA acceptance and device linking.', '当前本地运行环境需要绑定云平台账号。订阅资料和购买入口已迁移到云平台产品页，本地页面只负责 EULA 确认和本机绑定。')}
        </p>
        {bindingGraceExpired ? (
          <div className={styles.error}>
            {l('The 24-hour linking grace period has ended. Core features and backend services are disabled; only the main app and Cloud linking remain available. Complete linking first.', '新安装 24 小时绑定宽限期已结束，系统基础功能和后台服务已禁用。当前仅保留主程序与云端绑定能力，请先完成绑定。')}
          </div>
        ) : null}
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
            <div className={styles.sectionTitle}>{l('Cloud Platform Product Page', '云平台产品页')}</div>
            <p className={styles.sectionText}>{l('View subscription tiers and pricing and complete purchases on Cloud Platform.', '查看当前订阅等级和价格，并在云平台完成购买。')}</p>
          </div>
          <a className={styles.primaryButton} href={productUrl} target="_blank" rel="noreferrer">
            {l('Open Cloud Platform Product Page', '打开云平台产品页')}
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
            {l('Purchased — Link This Device', '已购买，绑定当前本机')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default OnboardingPage;
