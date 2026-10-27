import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  resolveLicenseStartupAction,
  syncCloudLicense,
  type LicenseRecoveryProgress
} from '@services/licenseApi';
import { subscribeWebSocket, type WebSocketSubscription } from '@services/websocketHub';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { startLicenseOnboarding } from '@store/thunks/license';
import { hydrateLicenseSnapshot } from '@store/slices/licenseSlice';
import { useTopModalDismiss } from '@utils/modalDismiss';
import styles from './OnboardingPage.module.css';
import i18n, { useTranslation } from '@i18n';
import { CLOUD_PLATFORM_URL } from '../config/cloudEndpoints';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type RecoveryPhase = 'idle' | 'running' | 'complete' | 'failed';
const RECOVERY_OPERATION_STORAGE_KEY = 'ati.licenseRecoveryOperationId';

const newRecoveryOperationId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `recovery_${crypto.randomUUID()}`;
  }
  return `recovery_${Date.now()}_${Math.random().toString(16).slice(2)}`;
};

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
  const onboardingStatus = useAppSelector((state) => state.license.onboardingStatus);
  const error = useAppSelector((state) => state.license.error);
  const canBindLocalEnvironment = Boolean(authToken);
  const onboardingReason = license?.onboarding_reason ?? null;
  const startupAction = resolveLicenseStartupAction(license);

  const onboardingMessage = useMemo(() => {
    if (startupAction === 'binding') {
      return {
        title: l('Cloud Membership Not Linked', '没有绑定云平台会员'),
        detail: l(
          'This local environment is not linked to a Cloud Platform membership. Link a Cloud account before checking membership validity.',
          '当前本地环境尚未绑定云平台会员。请先绑定云平台账号，再检查会员是否有效。'
        )
      };
    }
    switch (onboardingReason) {
      case 'membership_expired':
        return {
          title: l('Cloud Membership Expired', '会员已过期'),
          detail: l(
            'The membership currently linked to this local environment is no longer valid.',
            '当前本地环境绑定的云平台会员已失效。'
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
  }, [onboardingReason, startupAction]);

  const [handledCloudCallback, setHandledCloudCallback] = useState(false);
  const persistedRecoveryOperationId = typeof window !== 'undefined'
    ? window.sessionStorage.getItem(RECOVERY_OPERATION_STORAGE_KEY)
    : null;
  const [recoveryPhase, setRecoveryPhase] = useState<RecoveryPhase>(
    persistedRecoveryOperationId ? 'running' : 'idle'
  );
  const [recoveryDialogDismissed, setRecoveryDialogDismissed] = useState(false);
  const recoveryDialogRef = useRef<HTMLElement>(null);
  const recoveryActive = recoveryPhase === 'running' || recoveryPhase === 'complete';
  const recoveryDialogOpen = recoveryActive && !recoveryDialogDismissed;
  const recoveryDismiss = useTopModalDismiss(recoveryDialogOpen, () => setRecoveryDialogDismissed(true), { dialogRef: recoveryDialogRef });
  const [recoveryProgress, setRecoveryProgress] = useState<LicenseRecoveryProgress | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const bindingWindowRef = useRef<Window | null>(null);
  const recoveryOperationIdRef = useRef<string | null>(persistedRecoveryOperationId);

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
    if (!authToken) return;
    let subscription: WebSocketSubscription | null = null;
    subscription = subscribeWebSocket({
      name: 'license-recovery',
      path: '/ws/events',
      tokenProvider: () => authToken,
      onOpen: () => {
        subscription?.send({ action: 'subscribe', topics: ['license.recovery'] });
      },
      onMessage: (raw) => {
        let envelope: { type?: string; event?: string; payload?: unknown };
        try {
          envelope = JSON.parse(raw) as { type?: string; event?: string; payload?: unknown };
        } catch {
          return;
        }
        if (envelope.type !== 'event' || envelope.event !== 'license.recovery') return;
        const progress = envelope.payload as LicenseRecoveryProgress;
        if (!progress || progress.operation_id !== recoveryOperationIdRef.current) return;
        setRecoveryProgress(progress);
        if (progress.snapshot) {
          dispatch(hydrateLicenseSnapshot(progress.snapshot));
        }
        if (progress.type === 'complete' && progress.phase === 'complete') {
          window.sessionStorage.removeItem(RECOVERY_OPERATION_STORAGE_KEY);
          recoveryOperationIdRef.current = null;
          setRecoveryPhase('complete');
          return;
        }
        if (progress.type === 'error' || progress.phase === 'failed') {
          window.sessionStorage.removeItem(RECOVERY_OPERATION_STORAGE_KEY);
          recoveryOperationIdRef.current = null;
          setRecoveryError(
            progress.detail || l('Local service recovery failed.', '本地服务恢复失败。')
          );
          setRecoveryPhase('failed');
        }
      }
    });
    return () => subscription?.dispose();
  }, [authToken, dispatch]);

  const recoverCloudLicense = useCallback((credentials: {
    cloudSessionToken: string;
    cloudRuntimeToken?: string | null;
    cloudRuntimeTokenExpiresAt?: string | null;
  }) => {
    if (handledCloudCallback || !authToken || !credentials.cloudSessionToken.trim()) return;
    const operationId = newRecoveryOperationId();
    recoveryOperationIdRef.current = operationId;
    window.sessionStorage.setItem(RECOVERY_OPERATION_STORAGE_KEY, operationId);
    setHandledCloudCallback(true);
    setRecoveryPhase('running');
    setRecoveryDialogDismissed(false);
    setRecoveryError(null);
    setRecoveryProgress({
      type: 'progress',
      phase: 'binding',
      operation_id: operationId,
      progress: 1
    });
    void syncCloudLicense(
      authToken,
      {
        cloud_session_token: credentials.cloudSessionToken.trim(),
        cloud_runtime_token: credentials.cloudRuntimeToken?.trim() || null,
        cloud_runtime_token_expires_at: credentials.cloudRuntimeTokenExpiresAt ?? null,
        recovery_operation_id: operationId
      }
    )
      .then((snapshot) => {
        dispatch(hydrateLicenseSnapshot(snapshot));
        window.history.replaceState(null, '', `${location.pathname}${location.hash ?? ''}`);
        setRecoveryProgress({
          type: 'progress',
          phase: 'license_ready',
          operation_id: operationId,
          progress: 10,
          snapshot
        });
      })
      .catch((syncError: unknown) => {
        window.sessionStorage.removeItem(RECOVERY_OPERATION_STORAGE_KEY);
        recoveryOperationIdRef.current = null;
        const detail = syncError instanceof Error
          ? syncError.message
          : l('Local service recovery failed.', '本地服务恢复失败。');
        setRecoveryError(detail);
        setRecoveryPhase('failed');
      });
  }, [authToken, dispatch, handledCloudCallback, location.hash, location.pathname]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    recoverCloudLicense({
      cloudSessionToken:
        params.get('cloud_session_token') ?? params.get('ati_cloud_session') ?? '',
      cloudRuntimeToken:
        params.get('cloud_runtime_token') ?? params.get('runtime_token') ?? '',
      cloudRuntimeTokenExpiresAt:
        params.get('cloud_runtime_token_expires_at') ?? params.get('runtime_token_expires_at')
    });
  }, [location.search, recoverCloudLicense]);

  useEffect(() => {
    const handleCloudBinding = (event: MessageEvent) => {
      if (
        event.source !== bindingWindowRef.current ||
        !event.data ||
        event.data.type !== 'ati-cloud-local-bind-complete'
      ) {
        return;
      }
      recoverCloudLicense({
        cloudSessionToken: String(event.data.sessionToken ?? ''),
        cloudRuntimeToken: String(event.data.runtimeToken ?? ''),
        cloudRuntimeTokenExpiresAt: event.data.runtimeTokenExpiresAt
          ? String(event.data.runtimeTokenExpiresAt)
          : null
      });
      bindingWindowRef.current = null;
    };
    window.addEventListener('message', handleCloudBinding);
    return () => window.removeEventListener('message', handleCloudBinding);
  }, [recoverCloudLicense]);

  const productUrl = `${CLOUD_PLATFORM_URL}/#pricing`;
  const openCloudBinding = async () => {
    if (authStatus !== 'authenticated' || !authToken) {
      navigate('/login', { state: { from: `${location.pathname}${location.search}` } });
      return;
    }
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
      bindingWindowRef.current = window.open(
        payload.studioUrl,
        'ati-cloud-bind',
        'popup=yes,width=1120,height=860,resizable=yes,scrollbars=yes'
      );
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
        <p className={styles.sectionText} data-testid="local-research-help">{l(
          'Local Agent and backtesting execution can replace the corresponding cloud compute without consuming its credits. Third-party AI and data costs remain separate. After setup, open LTB → Local Bar Data for read-only coverage and IB / Alpaca / Databento scripts. Run scripts yourself with local credentials; headless backtesting uses the same Markdown guide. Installing components does not download market data or place trades.',
          '本地 Agent 与回测执行可替代对应云端计算，不消耗其 credits；第三方 AI 和行情费用另计。完成设置后，打开 LTB → 本地 K 线数据，查看只读覆盖状态及 IB / Alpaca / Databento 脚本。由你在本地配置凭据并运行脚本；仅回测无页面安装使用同套 Markdown 说明。安装组件不会下载行情或下单。'
        )}</p>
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

        {startupAction === 'membership' ? (
          <div className={styles.cloudActionPanel}>
            <div>
              <div className={styles.sectionTitle}>{l('Renew Membership', '重新订阅会员')}</div>
              <p className={styles.sectionText}>{l('Open the Cloud Platform membership page to choose a plan and renew access.', '前往云平台会员页面选择方案并重新订阅。')}</p>
            </div>
            <a className={styles.primaryButton} href={productUrl} target="_blank" rel="noreferrer">
              {l('Go to Membership Platform', '去会员平台重新订阅')}
            </a>
          </div>
        ) : null}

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
              onboardingStatus === 'loading' ||
              recoveryPhase === 'running' ||
              recoveryPhase === 'complete'
            }
            onClick={() => void openCloudBinding()}
          >
            {startupAction === 'binding'
              ? l('Link Cloud Membership', '绑定云平台会员')
              : l('Link Another Cloud Membership', '重新绑定其他云平台会员')}
          </button>
        </div>
      </div>
      {recoveryActive && recoveryDialogDismissed ? (
        <button type="button" className={styles.secondaryButton} onClick={() => setRecoveryDialogDismissed(false)}>
          {l('Show startup progress', '查看启动进度')}
        </button>
      ) : null}
      {recoveryDialogOpen ? (
        <div className={styles.recoveryBackdrop} onClick={recoveryDismiss.handleBackdropClick}>
          <section
            className={styles.recoveryDialog}
            ref={recoveryDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-busy={recoveryPhase === 'running'}
            aria-labelledby="local-runtime-recovery-title"
            aria-describedby="local-runtime-recovery-message local-runtime-recovery-hint"
          >
            <button type="button" className={styles.secondaryButton} onClick={() => setRecoveryDialogDismissed(true)}>
              {l('Hide progress', '隐藏进度')}
            </button>
            <div className={styles.recoveryStatusIcon} aria-hidden="true">
              <span />
            </div>
            <div>
              <h2 id="local-runtime-recovery-title" className={styles.recoveryTitle}>
                {recoveryPhase === 'complete'
                  ? l('Local services are ready', '本地服务已准备就绪')
                  : l('Restarting local containers', '系统正在重启本地容器')}
              </h2>
              <p
                id="local-runtime-recovery-message"
                className={styles.progressMessage}
                aria-live="polite"
              >
                {recoveryMessage(recoveryProgress)}
              </p>
            </div>
            <div className={styles.progressHeader}>
              <div className={styles.progressLabel}>
                {l('Startup progress', '启动进度')}
              </div>
              <div className={styles.progressPercent}>
                {Math.max(0, Math.min(100, recoveryProgress?.progress ?? 0))}%
              </div>
            </div>
            <div
              className={styles.progressTrack}
              role="progressbar"
              aria-label={l('Local container restart progress', '本地容器重启进度')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.max(0, Math.min(100, recoveryProgress?.progress ?? 0))}
            >
              <div
                className={styles.progressBar}
                style={{ width: `${Math.max(0, Math.min(100, recoveryProgress?.progress ?? 0))}%` }}
              />
            </div>
            <p id="local-runtime-recovery-hint" className={styles.progressHint}>
              {l(
                'This usually takes 1–2 minutes. Keep this page open; ATI will continue automatically when the containers are ready.',
                '这通常需要 1–2 分钟。请保持此页面打开，容器就绪后 ATI 将自动进入主页面。'
              )}
            </p>
          </section>
        </div>
      ) : null}
    </div>
  );
}

export default OnboardingPage;
