import {wt, useWorkbenchLocale} from '@i18n/workbench';
import clsx from 'clsx';
import ServiceStatusPanel from '@features/dashboard/components/ServiceStatusPanel';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useThrottledValue } from '../../hooks/useThrottledValue';
import styles from './TopBar.module.css';
import { useTranslation } from 'react-i18next';
import { normalizeLanguage } from '../../i18n';
import { useLanguagePreference } from '../../i18n/useLanguagePreference';
import { resolvePublicAccessToken } from '@store/publicSession';
import { LicenseApiError, fetchCloudAccountSummary, hasCloudEnvironmentBinding, revalidateCloudBinding, type CloudAccountSummary, type LicenseSnapshot } from '@services/licenseApi';
import { submitCloudIssue } from '@services/cloudIssuesApi';
import { syncCloudLicenseFromCallback } from '@store/thunks/license';
import { hydrateLicenseSnapshot } from '@store/slices/licenseSlice';
import { addToast } from '@store/slices/toastSlice';
import { setUserLanguage } from '@store/slices/authSlice';
import Modal from '@components/modals/Modal';
import BulkStrategyStopModal from '@components/modals/BulkStrategyStopModal';
import CopilotPanel from '@features/copilot/CopilotPanel';
import {useCopilotAvailability} from '@features/copilot/useCopilotAvailability';
import LocalLlmProviderModal from '@components/modals/LocalLlmProviderModal';
import { useAuthenticatedScope } from '../../hooks/useAuthenticatedScope';
import { buildDemoModeToast } from '@utils/demoMode';
import { logoutSession } from '@store/thunks/auth';
import { userInitials } from '@utils/userInitials';

import { CLOUD_PLATFORM_URL, CLOUD_STUDIO_URL } from '../../config/cloudEndpoints';

interface TopBarProps {
  preferencesOnly?: boolean;
  onOpenData: () => void;
  onOpenNotifications: () => void;
  onOpenLogs: () => void;
  onOpenConfiguration: () => void;
  onOpenBrokerAccounts: () => void;
}

const CLOUD_PLATFORM_ORIGIN = new URL(CLOUD_PLATFORM_URL).origin;
const CLOUD_STUDIO_ORIGIN = new URL(CLOUD_STUDIO_URL).origin;
const FEEDBACK_TOPIC_OPTIONS = [
  { value: 'system_error' },
  { value: 'usage_problem' },
  { value: 'membership_problem' }
] as const;

const ProLockIcon = () => {
  const { t } = useTranslation();
  return (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-label={t('topbar.locked.requires_pro')} role="img">
    <path d="M4.5 7V5.2a3.5 3.5 0 0 1 7 0V7M3.2 7h9.6v7H3.2zM8 10v1.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
  );
};

const ConfigIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.08A1.7 1.7 0 0 0 8.95 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.58 15 1.7 1.7 0 0 0 3 14H3v-4h.08A1.7 1.7 0 0 0 4.6 8.95a1.7 1.7 0 0 0-.34-1.88L4.2 7l2.83-2.83.06.06a1.7 1.7 0 0 0 1.88.34H9A1.7 1.7 0 0 0 10 3.08V3h4v.08a1.7 1.7 0 0 0 1.03 1.5 1.7 1.7 0 0 0 1.88-.34l.06-.06L19.8 7l-.06.06a1.7 1.7 0 0 0-.34 1.88V9A1.7 1.7 0 0 0 20.92 10H21v4h-.08A1.7 1.7 0 0 0 19.4 15Z" />
  </svg>
);

const NotificationsIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
  </svg>
);

const LogsIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="m7 9 2.5 2L7 13m5 0h5" />
  </svg>
);

const formatCloudUserLabel = (
  summary: CloudAccountSummary | null,
  fallback: string
): string => {
  const displayName = summary?.user.display_name?.trim() ?? '';
  const email = summary?.user.email?.trim() ?? '';
  if (displayName && email && displayName !== email) {
    return `${displayName} · ${email}`;
  }
  return displayName || email || fallback;
};

const formatRuntimeRecoveryDetail = (recovery: LicenseSnapshot['runtime_recovery']): string => {
  if (!recovery) {
    return '';
  }
  const failedServices = Array.isArray(recovery.services)
    ? recovery.services.filter((service) => service.succeeded === false)
    : [];
  if (failedServices.length > 0) {
    return failedServices
      .map((service) => {
        const watchdog = service.watchdog ?? {};
        const detail =
          service.detail ||
          (typeof watchdog.detail === 'string' ? watchdog.detail : '') ||
          (typeof watchdog.stderr === 'string' ? watchdog.stderr : '') ||
          service.reason ||
          (typeof watchdog.status === 'string' ? watchdog.status : '') ||
          '';
        const serviceName = service.service || 'service';
        return detail.trim() ? `${serviceName}: ${detail.trim()}` : serviceName;
      })
      .join('; ');
  }
  const watchdog = recovery.watchdog ?? {};
  const detail =
    recovery.detail ||
    (typeof watchdog.detail === 'string' ? watchdog.detail : '') ||
    (typeof watchdog.stderr === 'string' ? watchdog.stderr : '') ||
    recovery.reason ||
    (typeof watchdog.status === 'string' ? watchdog.status : '') ||
    '';
  return detail.trim();
};

function TopBar({ preferencesOnly = false, onOpenData, onOpenNotifications, onOpenLogs, onOpenConfiguration, onOpenBrokerAccounts: _onOpenBrokerAccounts }: TopBarProps) {
  useWorkbenchLocale();
  const dispatch = useAppDispatch();
  const { status, lastHeartbeat } = useAppSelector((state) => state.realtime);
  const unreadCount = useAppSelector((state) => state.notifications.unreadCount);
  const { user, token: authToken } = useAppSelector((state) => state.auth);
  const { scopeKey } = useAuthenticatedScope();
  const { items: subscriptions, error: subscriptionsError } = useAppSelector(
    (state) => state.marketSubscriptions
  );
  const systemInfo = useAppSelector((state) => state.system.info);
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const licenseError = useAppSelector((state) => state.license.error);
  const pnlLocked = false;
  const auditLocked = false;
  const logsLocked = false;
  const { t, i18n } = useTranslation();
  const activeLanguage = normalizeLanguage(i18n.resolvedLanguage || i18n.language);
  const navigate = useNavigate();
  const screenersVisible = useAppSelector(state => state.license.snapshot?.features?.screeners?.visible === true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [stopAllOpen,setStopAllOpen]=useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [copilotOpen,setCopilotOpen]=useState(false);
  const copilotEnabled=useCopilotAvailability();
  const page=useLocation().pathname;
  const copilotInstrument=useAppSelector(state=>state.market.selectedSymbol);
  const copilotTimeframe=useAppSelector(state=>state.market.selectedTimeframe);
  const copilotScope=useMemo(()=>({domain:page==='/'?'chart':page.replace(/^\//,'')||'trading',...(page==='/'&&copilotInstrument?{instrument:copilotInstrument,timeframe:copilotTimeframe}: {})}),[page,copilotInstrument,copilotTimeframe]);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const bindWindowRef = useRef<Window | null>(null);
  const [cloudAccountSummary, setCloudAccountSummary] = useState<CloudAccountSummary | null>(null);
  const [cloudAccountLoading, setCloudAccountLoading] = useState(false);
  const [cloudBindingActiveOverride, setCloudBindingActiveOverride] = useState<boolean | null>(null);
  const [cloudBindStatus, setCloudBindStatus] = useState<'idle' | 'waiting' | 'syncing'>('idle');
  const [bindingRequiredModalOpen, setBindingRequiredModalOpen] = useState(false);
  const bindingPromptKeyRef = useRef<string | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackTopic, setFeedbackTopic] = useState<(typeof FEEDBACK_TOPIC_OPTIONS)[number]['value']>('usage_problem');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);

  // 节流订阅数据以减少顶部按钮文本频繁刷新造成的闪烁
  const throttledSubscriptions = useThrottledValue(subscriptions, 1000);

  const latestPriceCount = useMemo(
    () => throttledSubscriptions.filter((subscription) => subscription.enableLatestPrice).length,
    [throttledSubscriptions]
  );
  const tickCount = useMemo(
    () => throttledSubscriptions.filter((subscription) => subscription.enableTicker).length,
    [throttledSubscriptions]
  );
  const barsCount = useMemo(
    () => throttledSubscriptions.filter((subscription) => subscription.enableBars).length,
    [throttledSubscriptions]
  );

  const roleLabel = user?.roles?.length ? user.roles.join(', ') : '';
  const versionLabel = systemInfo?.displayVersion || (systemInfo?.version ? `v${systemInfo.version}` : '');
  const versionNumber = versionLabel.replace(/^v/i, '');
  const cloudAuthorization = licenseSnapshot?.cloud_authorization;
  const runtimeLease = licenseSnapshot?.runtime_lease;
  const subscription = licenseSnapshot?.subscription;
  const cloudStudioUrl = CLOUD_STUDIO_URL;
  const snapshotCloudBound = hasCloudEnvironmentBinding(licenseSnapshot);
  const cloudBound = cloudBindingActiveOverride ?? snapshotCloudBound;
  const cloudAccountFetchable = Boolean(
    cloudBound &&
      (cloudAuthorization?.runtime_access_token_present || cloudAuthorization?.session_token_present)
  );
  const cloudRuntimeCredentialMissing = Boolean(
    cloudBound && cloudAuthorization?.runtime_access_token_present !== true
  );
  const subscriptionUser =
    runtimeLease?.user_id ||
    (cloudBound ? user?.username || t('topbar.cloud.bound_user') : '');
  const cloudDisplayName = formatCloudUserLabel(cloudAccountSummary, subscriptionUser);
  const cloudCreditsBalance = cloudAccountSummary?.credits.balance ?? null;
  const subscriptionLevel =
    runtimeLease?.plan_code || subscription?.plan_code || (cloudBound ? 'active' : t('topbar.cloud.unbound'));
  const subscriptionExpiry =
    runtimeLease?.expires_at ||
    subscription?.current_period_end ||
    subscription?.trial_ends_at ||
    runtimeLease?.offline_hard_deadline_at ||
    null;
  const bindingRequired = false;
  const bindingOnlyMode = bindingRequired;
  const cloudBindBusy = cloudBindStatus !== 'idle';
  const cloudBindMessage =
    cloudBindStatus === 'syncing'
      ? t('topbar.cloud.syncing_authorization')
      : cloudBindStatus === 'waiting'
        ? t('topbar.cloud.binding_window_open')
        : null;

  const formatDateTime = (value?: string | null) => {
    if (!value) {
      return '—';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    return date.toLocaleString([], {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  };
  const statusText =
    status === 'connected'
      ? t('topbar.status.connected')
      : status === 'connecting'
        ? t('topbar.status.connecting')
        : t('topbar.status.offline');
  const statusToneClass =
    status === 'connected' ? styles.statusIconOk : status === 'connecting' ? styles.statusIconPending : styles.statusIconError;

  const demoMode = Boolean(systemInfo?.demoMode);
  const heartbeatLabel = lastHeartbeat
    ? new Date(lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : status === 'connecting'
      ? t('topbar.heartbeat.handshake')
      : t('topbar.heartbeat.waiting');

  const handleLanguageChange = useLanguagePreference(user, authToken === resolvePublicAccessToken() ? null : authToken,
    (language) => dispatch(setUserLanguage(language)),
    (error) => dispatch(addToast({
      message: error instanceof Error ? error.message : t('topbar.toast.language_save_failed'),
      variant: 'error'
    }))
  );

  const notifyDemoModeBlocked = () => {
    dispatch(addToast(buildDemoModeToast()));
  };

  const handleOpenConfiguration = () => {
    if (demoMode) {
      notifyDemoModeBlocked();
      return;
    }
    onOpenConfiguration();
  };

  const handleLogout = async () => {
    if (demoMode) {
      notifyDemoModeBlocked();
      return;
    }
    setUserMenuOpen(false);
    const result = await dispatch(logoutSession());
    navigate('/login');
    dispatch(addToast({
      message: logoutSession.fulfilled.match(result) ? t('topbar.toast.logged_out') : result.payload || wt("服务器退出失败，请重试"),
      variant: logoutSession.fulfilled.match(result) ? 'success' : 'warning'
    }));
  };

  const openFeedbackModal = () => {
    if (demoMode) {
      notifyDemoModeBlocked();
      return;
    }
    if (!authToken || !cloudBound) {
      dispatch(addToast({ message: t('topbar.toast.bind_before_feedback'), variant: 'error' }));
      return;
    }
    setUserMenuOpen(false);
    setFeedbackOpen(true);
  };

  const closeFeedbackModal = () => {
    if (feedbackSubmitting) {
      return;
    }
    setFeedbackOpen(false);
  };

  const handleSubmitFeedback = async () => {
    if (!authToken || !cloudBound) {
      dispatch(addToast({ message: t('topbar.toast.feedback_requires_cloud'), variant: 'error' }));
      return;
    }
    const message = feedbackMessage.trim();
    if (!message) {
      dispatch(addToast({ message: t('topbar.toast.feedback_required'), variant: 'error' }));
      return;
    }
    setFeedbackSubmitting(true);
    try {
      await submitCloudIssue(authToken, {
        source: 'local-main',
        ticketType: 'feedback',
        feedbackTopic,
        origin: 'user_submitted',
        categorySystem: 'local-main',
        categoryModule: 'user-feedback',
        categoryPage: typeof window !== 'undefined' ? window.location.pathname : '/',
        priority: 'normal',
        page: typeof window !== 'undefined' ? window.location.href : 'local-main',
        action: 'Submit feedback',
        message,
        context: {
          localUser: user?.username ?? null,
          version: versionLabel || null,
          cloudBound,
        }
      });
      setFeedbackMessage('');
      setFeedbackTopic('usage_problem');
      setFeedbackOpen(false);
      dispatch(addToast({ message: t('topbar.toast.feedback_submitted'), variant: 'success' }));
    } catch (error) {
      dispatch(addToast({ message: error instanceof Error ? error.message : t('topbar.toast.feedback_failed'), variant: 'error' }));
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  const openCloudBinding = () => {
    if (demoMode) {
      notifyDemoModeBlocked();
      return;
    }
    if (!authToken) {
      dispatch(addToast({ message: t('topbar.toast.login_before_binding'), variant: 'error' }));
      return;
    }
    const fingerprint = String(licenseSnapshot?.machine_fingerprint_hash || '').trim();
    const installId = String(licenseSnapshot?.install_id || '').trim();
    if (!fingerprint || !installId) {
      dispatch(addToast({ message: t('topbar.toast.missing_local_identity'), variant: 'error' }));
      return;
    }
    setCloudBindStatus('waiting');
    void fetch('/api/license/cloud/bind-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        local_origin: window.location.origin
      })
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({})) as { studioUrl?: string; detail?: string };
      if (!response.ok || !payload.studioUrl) {
        throw new Error(payload.detail || 'Unable to start local authorization.');
      }
      bindWindowRef.current = window.open(
        payload.studioUrl,
        'ati-cloud-bind',
        'popup=yes,width=1120,height=860,resizable=yes,scrollbars=yes'
      );
      if (!bindWindowRef.current) {
        throw new Error(t('topbar.toast.popup_blocked'));
      }
      setBindingRequiredModalOpen(false);
    }).catch((bindError) => {
      setCloudBindStatus('idle');
      dispatch(addToast({ message: bindError instanceof Error ? bindError.message : t('topbar.toast.binding_failed'), variant: 'error' }));
    });
  };

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }

    const handleDocumentClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && mobileMenuRef.current?.contains(target)) {
        return;
      }
      setMobileMenuOpen(false);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleDocumentClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleDocumentClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!userMenuOpen || bindingRequiredModalOpen || feedbackOpen) {
      return;
    }

    const handleDocumentClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && userMenuRef.current?.contains(target)) {
        return;
      }
      setUserMenuOpen(false);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        setUserMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleDocumentClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleDocumentClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [userMenuOpen, bindingRequiredModalOpen, feedbackOpen]);

  useEffect(() => {
    if (!cloudBound) {
      setCloudAccountSummary(null);
      return;
    }
    setCloudBindStatus('idle');
    setBindingRequiredModalOpen(false);
    if ((!userMenuOpen && !preferencesOnly) || !authToken) {
      return;
    }
    let active = true;
    setCloudAccountLoading(true);
    void fetchCloudAccountSummary(authToken)
      .then((payload) => {
        if (active) {
          if (payload.license_snapshot) {
            dispatch(hydrateLicenseSnapshot(payload.license_snapshot));
          }
          setCloudBindingActiveOverride(payload.local_environment_binding?.active ?? null);
          setCloudAccountSummary(payload.local_environment_binding?.active === false ? null : payload);
        }
      })
      .catch((error) => {
        if (active) {
          if (error instanceof LicenseApiError && error.status != null && error.status >= 400 && error.status < 500) {
            void revalidateCloudBinding(authToken)
              .then((snapshot) => {
                if (!active) return;
                dispatch(hydrateLicenseSnapshot(snapshot));
                if (snapshot.activation_required || !hasCloudEnvironmentBinding(snapshot)) {
                  setCloudBindingActiveOverride(false);
                  setCloudAccountSummary(null);
                }
              })
              .catch(() => undefined);
          }
          dispatch(addToast({
            message: error instanceof Error ? error.message : t('topbar.toast.cloud_account_failed'),
            variant: error instanceof LicenseApiError && error.status != null && error.status < 500
              ? 'warning'
              : 'error'
          }));
        }
      })
      .finally(() => {
        if (active) {
          setCloudAccountLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [authToken, cloudBound, dispatch, t, userMenuOpen, preferencesOnly]);

  useEffect(() => {
    if (!bindingRequired) {
      return;
    }
    const promptKey =
      licenseSnapshot?.install_id ||
      licenseSnapshot?.machine_fingerprint_hash ||
      'activation-required';
    if (bindingPromptKeyRef.current === promptKey) {
      return;
    }
    bindingPromptKeyRef.current = promptKey;
    setBindingRequiredModalOpen(true);
  }, [bindingRequired, licenseSnapshot?.install_id, licenseSnapshot?.machine_fingerprint_hash]);

  useEffect(() => {
    const handleCloudBindMessage = (event: MessageEvent) => {
      if (
        event.origin !== CLOUD_PLATFORM_ORIGIN &&
        event.origin !== CLOUD_STUDIO_ORIGIN
      ) {
        return;
      }
      const payload = event.data as {
        type?: string;
        sessionToken?: string;
        runtimeToken?: string;
        runtimeTokenExpiresAt?: string | null;
      } | null;
      if (!payload || payload.type !== 'ati-cloud-local-bind-complete' || !payload.sessionToken || !authToken) {
        return;
      }
      setCloudBindStatus('syncing');
      void dispatch(
        syncCloudLicenseFromCallback({
          cloudSessionToken: payload.sessionToken,
          cloudRuntimeToken: payload.runtimeToken ?? null,
          cloudRuntimeTokenExpiresAt: payload.runtimeTokenExpiresAt ?? null
        })
      ).then((action) => {
        if (syncCloudLicenseFromCallback.fulfilled.match(action)) {
          setCloudBindingActiveOverride(null);
          const recovery = action.payload.runtime_recovery;
          const recoveryDetail = formatRuntimeRecoveryDetail(recovery ?? null);
          const successMessage =
            recovery?.attempted && recovery.succeeded === false
              ? t('topbar.toast.binding_recovery_incomplete', { detail: recoveryDetail || '-' })
              : t('topbar.toast.binding_recovery_requested');
          if (bindWindowRef.current && !bindWindowRef.current.closed) {
            bindWindowRef.current.close();
          }
          void fetchCloudAccountSummary(authToken)
            .then((summary) => {
              if (summary.license_snapshot) {
                dispatch(hydrateLicenseSnapshot(summary.license_snapshot));
              }
              setCloudBindingActiveOverride(summary.local_environment_binding?.active ?? null);
              setCloudAccountSummary(summary.local_environment_binding?.active === false ? null : summary);
            })
            .catch(() => {
              setCloudAccountSummary(null);
            })
            .finally(() => {
              setCloudBindStatus('idle');
              setUserMenuOpen(true);
              dispatch(addToast({ message: successMessage, variant: recovery?.succeeded === false ? 'warning' : 'success' }));
            });
          return;
        }
        setCloudBindStatus('idle');
        dispatch(addToast({ message: action.payload ?? t('topbar.toast.binding_failed'), variant: 'error' }));
      });
    };
    window.addEventListener('message', handleCloudBindMessage);
    return () => {
      window.removeEventListener('message', handleCloudBindMessage);
    };
  }, [authToken, dispatch, t]);

  return (
    <header className={styles.topBar} data-preferences-only={preferencesOnly || undefined}>
      <div className={styles.leftGroup}>
        <button type="button" className={styles.brandingButton} onClick={() => navigate('/')}>
          <strong className={styles.wordmark}>{t('topbar.brand.title')}</strong>
        </button>
        <nav className={styles.primaryNavigation} aria-label={wt("工作区导航")}>{[['/',wt("工作台"),'Workspace'],['/strategies',wt("策略"),'Strategies'],['/orders',wt("交易"),'Trades'],['/screeners','Screener','Screener']].filter(([path]) => path !== '/screeners' || screenersVisible).map(([path,zh,en])=><NavLink key={path} end={path==='/'} to={path} className={({isActive})=>isActive?styles.primaryNavigationActive:undefined}>{activeLanguage==='zh'?zh:en}</NavLink>)}</nav>
      </div>
      <div className={styles.centerGroup}>
        {import.meta.env.VITE_OPTIONS_UI_ENABLED === 'true' && <a href="/options/inbox" className={styles.iconButton} title={wt("期权交易 / Options")}>Options</a>}
        <div className={styles.statusIcons}>
          <div
            className={clsx(styles.statusIcon, statusToneClass)}
            title={statusText}
            aria-label={statusText}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 12h16M7 7a7 7 0 0 1 10 0M9.8 9.8a4 4 0 0 1 4.4 0M12 17h0" />
            </svg>
          </div>
          <div
            className={clsx(styles.statusIcon, statusToneClass)}
            title={`${t('topbar.heartbeat.prefix')}${heartbeatLabel}`}
            aria-label={`${t('topbar.heartbeat.prefix')}${heartbeatLabel}`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 12h4l2.5-6 5 12 2.5-6H21" />
            </svg>
          </div>
        </div>
      </div>
      <div className={styles.rightGroup}>

        {copilotEnabled&&<button type="button" className={styles.iconButton} aria-haspopup="dialog" onClick={event=>{event.currentTarget.focus();setCopilotOpen(true);}}>Copilot</button>}
        <div className={styles.desktopActions}>
          {!bindingOnlyMode ? (
            <>
              <ServiceStatusPanel />
              <button
                type="button"
                className={styles.iconButton}
                onClick={onOpenData}
                title={subscriptionsError ?? undefined}
              >
                {wt("行情")}<span className={styles.subscriptionCounts} title={`Latest ${latestPriceCount} · Tick ${tickCount} · Bars ${barsCount}`}>{latestPriceCount+tickCount+barsCount}</span>
              </button>
            </>
          ) : null}
        </div>
        <button type="button" className={styles.iconButton} aria-haspopup="dialog"
          onClick={(event) => { event.currentTarget.focus(); setAiOpen(true); }}
        >
          AI
        </button>
        <div className={styles.desktopActions}>
          {!bindingOnlyMode ? (
            <>
              <button type="button" className={clsx(styles.iconButton, pnlLocked && styles.lockedFeature)} onClick={() => navigate('/pnl-calendar')} title={pnlLocked ? t('topbar.locked.pnl') : undefined}>
                {activeLanguage==='zh'?wt("日历"):'Calendar'} {pnlLocked ? <ProLockIcon /> : null}
              </button>
              <button type="button" className={clsx(styles.iconButton, auditLocked && styles.lockedFeature)} onClick={() => navigate('/audit')} title={auditLocked ? t('topbar.locked.audit') : undefined}>
                {t('topbar.buttons.audit')} {auditLocked ? <ProLockIcon /> : null}
              </button>
              <button
                type="button"
                className={clsx(styles.iconButton, styles.iconOnlyButton)}
                onClick={handleOpenConfiguration}
                aria-label={t('topbar.buttons.config')}
                title={t('topbar.buttons.config')}
              >
                <ConfigIcon />
              </button>
              <button
                type="button"
                className={clsx(styles.iconButton, styles.iconOnlyButton)}
                onClick={onOpenNotifications}
                aria-label={t('topbar.buttons.notifications')}
                title={t('topbar.buttons.notifications')}
              >
                <NotificationsIcon />
                {unreadCount > 0 ? <span className={styles.badge}>{unreadCount}</span> : null}
              </button>
              <button
                type="button"
                className={clsx(styles.iconButton, styles.iconOnlyButton, logsLocked && styles.lockedFeature)}
                onClick={() => logsLocked ? navigate('/logs') : onOpenLogs()}
                aria-label={t('topbar.buttons.logs')}
                title={logsLocked ? t('topbar.locked.logs') : t('topbar.buttons.logs')}
              >
                <LogsIcon />
                {logsLocked ? <ProLockIcon /> : null}
              </button>
            </>
          ) : null}
        </div>
<button type="button" className={styles.stopAllButton} onClick={() => setStopAllOpen(true)}>{activeLanguage==='zh'?wt("停止全部"):'Stop all'}</button>
        <div className={styles.mobileMenuWrap} ref={mobileMenuRef}>
          <button
            type="button"
            className={styles.mobileMenuButton}
            onClick={() => setMobileMenuOpen((previous) => !previous)}
            aria-expanded={mobileMenuOpen}
            aria-label={t('topbar.quick_menu.open')}
          >
            ⋯
            {unreadCount > 0 ? <span className={styles.badge}>{unreadCount}</span> : null}
          </button>
          {mobileMenuOpen ? (
            <div className={styles.mobileMenuDropdown}>
              {!bindingOnlyMode ? (
                <>
                  <button
                    type="button"
                    className={clsx(styles.mobileMenuItem, pnlLocked && styles.lockedFeature)}
                    onClick={() => {
                      onOpenData();
                      setMobileMenuOpen(false);
                    }}
                    title={subscriptionsError ?? undefined}
                  >
                    {`${t('topbar.subscription', 'Subscriptions')} L:${latestPriceCount} T:${tickCount} B:${barsCount}`}
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMenuItem}
                    onClick={() => {
                      navigate('/pnl-calendar');
                      setMobileMenuOpen(false);
                    }}
                  >
                    {t('topbar.buttons.pnl_calendar')} {pnlLocked ? <ProLockIcon /> : null}
                  </button>
                  <button
                    type="button"
                    className={clsx(styles.mobileMenuItem, auditLocked && styles.lockedFeature)}
                    onClick={() => {
                      navigate('/audit');
                      setMobileMenuOpen(false);
                    }}
                  >
                    {t('topbar.buttons.audit')} {auditLocked ? <ProLockIcon /> : null}
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMenuItem}
                    onClick={() => {
                      handleOpenConfiguration();
                      setMobileMenuOpen(false);
                    }}
                  >
                    {t('topbar.buttons.config')}
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMenuItem}
                    onClick={() => {
                      onOpenNotifications();
                      setMobileMenuOpen(false);
                    }}
                  >
                    {t('topbar.buttons.notifications')}
                    {unreadCount > 0 ? <span className={styles.inlineBadge}>{unreadCount}</span> : null}
                  </button>
                  <button
                    type="button"
                    className={clsx(styles.mobileMenuItem, logsLocked && styles.lockedFeature)}
                    onClick={() => {
                      if (logsLocked) {
                        navigate('/logs');
                      } else {
                        onOpenLogs();
                      }
                      setMobileMenuOpen(false);
                    }}
                  >
                    {t('topbar.buttons.logs')} {logsLocked ? <ProLockIcon /> : null}
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className={styles.userMenuWrap} ref={userMenuRef}>
          <button
            type="button"
            className={styles.userMenuButton}
            onClick={() => setUserMenuOpen((previous) => !previous)}
            aria-expanded={userMenuOpen}
            aria-haspopup="menu"
            title={user?.username ?? t('topbar.user.guest')}
            aria-label={user?.username ?? t('topbar.user.guest')}
          >
            <span className={styles.userMenuInfo}>
              <span className={styles.userMenuName}>{userInitials(user?.username ?? t('topbar.user.guest'))}</span>
              <span className={styles.userMenuVersion}>{versionLabel || '—'}</span>
            </span>
            <span className={styles.userMenuCaret}>▾</span>
          </button>
          {userMenuOpen || preferencesOnly ? (
            <div className={styles.userMenuDropdown} role="menu">
              <div className={clsx(styles.userMenuItem, styles.userMenuIdentityRow)}>
                <span className={styles.userMenuTitle}>{user?.username ?? t('topbar.user.guest')}</span>
                <span className={styles.userMenuSubtitle}>{roleLabel || t('topbar.user.role_guest')}</span>
                {versionNumber ? (
                  <span className={styles.userMenuReleaseVersion}>
                    V<strong>{versionNumber}</strong>
                  </span>
                ) : null}
              </div>
              <div className={styles.userMenuLanguageRow}>
                <span className={styles.userMenuLanguageLabel}>{t('topbar.lang.label')}</span>
                <div className={styles.userMenuLanguageToggle} role="group" aria-label={t('topbar.lang.label')}>
                  <button
                    type="button"
                    className={clsx(styles.userMenuLanguageButton, activeLanguage === 'zh' && styles.userMenuLanguageButtonActive)}
                    onClick={() => handleLanguageChange('zh')}
                    aria-pressed={activeLanguage === 'zh'}
                  >
                    {t('topbar.lang.zh')}
                  </button>
                  <button
                    type="button"
                    className={clsx(styles.userMenuLanguageButton, activeLanguage === 'en' && styles.userMenuLanguageButtonActive)}
                    onClick={() => handleLanguageChange('en')}
                    aria-pressed={activeLanguage === 'en'}
                  >
                    {t('topbar.lang.en')}
                  </button>
                </div>
              </div>
              <div className={styles.userMenuDivider} />
              <div className={styles.subscriptionPanel}>
                <div className={styles.subscriptionHeader}>
                  <span>{t('topbar.cloud.subscription')}</span>
                  <span className={cloudBound ? styles.subscriptionBadgeOk : styles.subscriptionBadgeWarn}>
                    {cloudBound ? t('topbar.cloud.bound') : t('topbar.cloud.unbound')}
                  </span>
                </div>
                {cloudBound ? (
                  <div className={styles.subscriptionRows}>
                    <div>
                      <span className={styles.subscriptionLabel}>{t('topbar.cloud.user')}</span>
                      <span className={styles.subscriptionValue}>{cloudDisplayName || '—'}</span>
                    </div>
                    <div>
                      <span className={styles.subscriptionLabel}>{t('topbar.cloud.remaining_credits')}</span>
                      <span className={styles.subscriptionValue}>
                        {cloudAccountFetchable ? (cloudAccountLoading ? t('common.loading') : cloudCreditsBalance ?? '—') : '—'}
                      </span>
                    </div>
                    <div>
                      <span className={styles.subscriptionLabel}>{t('topbar.cloud.plan')}</span>
                      <span className={styles.subscriptionValue}>{subscriptionLevel}</span>
                    </div>
                    <div>
                      <span className={styles.subscriptionLabel}>{t('topbar.cloud.valid_until')}</span>
                      <span className={styles.subscriptionValue}>{formatDateTime(subscriptionExpiry)}</span>
                    </div>
                  </div>
                ) : (
                  <div className={styles.subscriptionUnbound}>
                    <p>
                      {t('topbar.cloud.optional_trial')}
                    </p>
                    <button
                      type="button"
                      className={styles.bindButton}
                      onClick={() => setBindingRequiredModalOpen(true)}
                      disabled={cloudBindBusy}
                    >
                      {cloudBindStatus === 'syncing' ? t('topbar.cloud.binding') : t('topbar.cloud.bind_user')}
                    </button>
                    {cloudBindMessage ? <div className={styles.bindProgress}>{cloudBindMessage}</div> : null}
                  </div>
                )}
                {cloudBound && cloudRuntimeCredentialMissing ? (
                  <div className={styles.subscriptionUnbound}>
                    <p>{t('topbar.cloud.runtime_credential_missing')}</p>
                    <button
                      type="button"
                      className={styles.bindButton}
                      onClick={openCloudBinding}
                      disabled={cloudBindBusy}
                    >
                      {cloudBindStatus === 'syncing'
                        ? t('topbar.cloud.binding')
                        : t('topbar.cloud.acquire_runtime_credential')}
                    </button>
                    {cloudBindMessage ? <div className={styles.bindProgress}>{cloudBindMessage}</div> : null}
                  </div>
                ) : null}
                {cloudBound ? (
                  <div className={styles.cloudActionRow}>
                    <button
                      type="button"
                      className={styles.bindSecondaryButton}
                      onClick={() => {
                        if (demoMode) {
                          notifyDemoModeBlocked();
                          return;
                        }
                        window.open(cloudStudioUrl, '_blank', 'noopener,noreferrer');
                      }}
                    >
                      {t('topbar.cloud.open_studio')}
                    </button>
                    <button
                      type="button"
                      className={styles.bindSecondaryButton}
                      onClick={() => {
                        if (demoMode) {
                          notifyDemoModeBlocked();
                          return;
                        }
                        window.open(`${cloudStudioUrl}/account/billing`, '_blank', 'noopener,noreferrer');
                      }}
                    >
                      {t('topbar.cloud.open_member_page')}
                    </button>
                  </div>
                ) : null}
                {licenseError ? <div className={styles.bindError}>{licenseError}</div> : null}
              </div>
              <div className={styles.userMenuDivider} />
              <div className={styles.userMenuActionRow}>
                <button
                  type="button"
                  className={styles.userMenuSecondaryActionButton}
                  onClick={openFeedbackModal}
                >
                  {t('topbar.buttons.feedback')}
                </button>
                <button
                  type="button"
                  className={styles.userMenuActionButton}
                  onClick={handleLogout}
                >
                  {t('topbar.buttons.logout')}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <BulkStrategyStopModal open={stopAllOpen} onClose={() => setStopAllOpen(false)}/>
      <CopilotPanel open={copilotOpen} onClose={()=>setCopilotOpen(false)} scope={copilotScope}/>
      <LocalLlmProviderModal key={scopeKey} open={aiOpen} onClose={() => setAiOpen(false)} />
      <Modal open={feedbackOpen} onClose={closeFeedbackModal} title={t('topbar.feedback.title', 'Submit Feedback')} size="md">
        <div className={styles.feedbackForm}>
          <label>
            <span>{t('topbar.feedback.topic_label')}</span>
            <select
              value={feedbackTopic}
              onChange={(event) => setFeedbackTopic(event.target.value as (typeof FEEDBACK_TOPIC_OPTIONS)[number]['value'])}
              disabled={feedbackSubmitting}
            >
              {FEEDBACK_TOPIC_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(`topbar.feedback.topic.${option.value}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('topbar.feedback.content_label')}</span>
            <textarea
              value={feedbackMessage}
              onChange={(event) => setFeedbackMessage(event.target.value)}
              rows={6}
              placeholder={t('topbar.feedback.placeholder')}
              disabled={feedbackSubmitting}
            />
          </label>
          <p className={styles.feedbackHint}>{t('topbar.feedback.hint')}</p>
          <div className={styles.feedbackActions}>
            <button type="button" className={styles.bindSecondaryButton} onClick={closeFeedbackModal} disabled={feedbackSubmitting}>
              {t('common.cancel')}
            </button>
            <button type="button" className={styles.bindPrimaryButton} onClick={() => void handleSubmitFeedback()} disabled={feedbackSubmitting}>
              {feedbackSubmitting ? t('topbar.feedback.sending') : t('topbar.feedback.send')}
            </button>
          </div>
        </div>
      </Modal>
      <Modal
        open={bindingRequiredModalOpen && !cloudBound}
        onClose={() => setBindingRequiredModalOpen(false)}
        title={t('topbar.binding_required.title')}
        subtitle={t('topbar.binding_required.subtitle')}
        size="md"
      >
        <div className={styles.bindingRequiredDialog}>
          <p>
            {t('topbar.binding_required.body')}
          </p>
          {cloudBindMessage ? <div className={styles.bindProgress}>{cloudBindMessage}</div> : null}
          <div className={styles.feedbackActions}>
            <button
              type="button"
              className={styles.bindSecondaryButton}
              onClick={() => setBindingRequiredModalOpen(false)}
              disabled={cloudBindStatus === 'syncing'}
            >
              {t('topbar.binding_required.later')}
            </button>
            <button
              type="button"
              className={styles.bindPrimaryButton}
              onClick={openCloudBinding}
              disabled={cloudBindBusy}
            >
              {cloudBindStatus === 'syncing' ? t('topbar.cloud.binding') : t('topbar.cloud.bind_user')}
            </button>
          </div>
        </div>
      </Modal>
    </header>
  );
}

export default TopBar;
