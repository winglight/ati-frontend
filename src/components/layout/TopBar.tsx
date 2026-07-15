import clsx from 'clsx';
import ServiceStatusPanel from '@features/dashboard/components/ServiceStatusPanel';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useThrottledValue } from '../../hooks/useThrottledValue';
import styles from './TopBar.module.css';
import { useTranslation } from 'react-i18next';
import { normalizeLanguage, readBrowserLanguage, setLanguage, type Language } from '../../i18n';
import { updateUserPreferences } from '@services/authApi';
import { LicenseApiError, fetchCloudAccountSummary, isCloudAdminRuntimeLease, type CloudAccountSummary, type LicenseSnapshot } from '@services/licenseApi';
import { submitCloudIssue } from '@services/cloudIssuesApi';
import { syncCloudLicenseFromCallback } from '@store/thunks/license';
import { hydrateLicenseSnapshot } from '@store/slices/licenseSlice';
import { addToast } from '@store/slices/toastSlice';
import { logout as logoutAction, setUserLanguage } from '@store/slices/authSlice';
import Modal from '@components/modals/Modal';
import { buildDemoModeToast } from '@utils/demoMode';
import {
  persistAccessToken,
  persistAutoLoginPreference,
  persistStoredCredentials
} from '@store/thunks/auth';

interface TopBarProps {
  onOpenData: () => void;
  onOpenNotifications: () => void;
  onOpenLogs: () => void;
  onOpenConfiguration: () => void;
}

const DEFAULT_CLOUD_PLATFORM_URL = 'https://ati.broyustudio.com';
const DEFAULT_CLOUD_STUDIO_URL = 'https://ati-studio.broyustudio.com';
const LOCAL_CLOUD_PLATFORM_URL = 'http://localhost:5273';
const LOCAL_CLOUD_STUDIO_URL = 'http://localhost:5274';
const DEFAULT_CLOUD_GATEWAY_URL = 'https://ati-gateway.broyustudio.com';
const CLOUD_PLATFORM_ORIGIN = 'https://ati.broyustudio.com';
const CLOUD_GATEWAY_ORIGIN = 'https://ati-gateway.broyustudio.com';
const CLOUD_STUDIO_ORIGIN = 'https://ati-studio.broyustudio.com';
const FEEDBACK_TOPIC_OPTIONS = [
  { value: 'system_error', label: '系统报错' },
  { value: 'usage_problem', label: '使用问题' },
  { value: 'membership_problem', label: '会员问题' }
] as const;

const ProLockIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-label="Requires Pro" role="img">
    <path d="M4.5 7V5.2a3.5 3.5 0 0 1 7 0V7M3.2 7h9.6v7H3.2zM8 10v1.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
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

const normalizeCloudGatewayUrl = (value?: string | null): string => {
  const trimmed = String(value ?? '').trim();
  return (trimmed || DEFAULT_CLOUD_GATEWAY_URL).replace(/\/+$/, '');
};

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
  // System info is loaded asynchronously.  A production-built local frontend
  // must not briefly fall back to the public Cloud URL before APP_ENV arrives.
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
  // When the local backend has not returned its environment yet, local is the
  // safe development default. A received APP_ENV=production above opts in to
  // the public platform explicitly.
  return true;
};

const resolveCloudPlatformUrl = (appEnv?: string | null): string => {
  return isDevelopmentEnvironment(appEnv) ? LOCAL_CLOUD_PLATFORM_URL : DEFAULT_CLOUD_PLATFORM_URL;
};

const resolveCloudStudioUrl = (appEnv?: string | null): string => {
  return isDevelopmentEnvironment(appEnv) ? LOCAL_CLOUD_STUDIO_URL : DEFAULT_CLOUD_STUDIO_URL;
};

const getUrlOrigin = (value: string): string | null => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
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

function TopBar({ onOpenData, onOpenNotifications, onOpenLogs, onOpenConfiguration }: TopBarProps) {
  const dispatch = useAppDispatch();
  const { status, lastHeartbeat } = useAppSelector((state) => state.realtime);
  const unreadCount = useAppSelector((state) => state.notifications.unreadCount);
  const { user, token: authToken } = useAppSelector((state) => state.auth);
  const { items: subscriptions, error: subscriptionsError } = useAppSelector(
    (state) => state.strategies.marketDataSubscriptions
  );
  const systemInfo = useAppSelector((state) => state.system.info);
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const licenseError = useAppSelector((state) => state.license.error);
  const runtimeEntitlements = licenseSnapshot?.runtime_lease?.entitlements ?? {};
  const isCloudAdmin = isCloudAdminRuntimeLease(licenseSnapshot?.runtime_lease);
  const pnlLocked = Boolean(!isCloudAdmin && licenseSnapshot && runtimeEntitlements['local_trading.pnl_calendar.enabled'] !== true);
  const auditLocked = Boolean(!isCloudAdmin && licenseSnapshot && runtimeEntitlements['local_trading.audit.enabled'] !== true);
  const { t, i18n } = useTranslation();
  const activeLanguage = normalizeLanguage(i18n.resolvedLanguage || i18n.language);
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const languageInitKeyRef = useRef<string | null>(null);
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
  const cloudAuthorization = licenseSnapshot?.cloud_authorization;
  const runtimeLease = licenseSnapshot?.runtime_lease;
  const subscription = licenseSnapshot?.subscription;
  const cloudGatewayUrl = normalizeCloudGatewayUrl(cloudAuthorization?.gateway_url);
  const cloudPlatformUrl = resolveCloudPlatformUrl(systemInfo?.appEnv);
  const cloudStudioUrl = resolveCloudStudioUrl(systemInfo?.appEnv);
  const cloudGatewayOrigin = getUrlOrigin(cloudGatewayUrl);
  const cloudPlatformOrigin = getUrlOrigin(cloudPlatformUrl);
  const cloudStudioOrigin = getUrlOrigin(cloudStudioUrl);
  const snapshotCloudBound = Boolean(
    !licenseSnapshot?.activation_required &&
      (licenseSnapshot?.environment_id || runtimeLease || cloudAuthorization?.enabled)
  );
  const cloudBound = cloudBindingActiveOverride === false ? false : snapshotCloudBound;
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
  const bindingGraceExpiresAt = licenseSnapshot?.binding_grace_expires_at ?? null;
  const bindingGraceExpired = Boolean(licenseSnapshot?.activation_required && !cloudBound);
  const bindingOnlyMode = Boolean(licenseSnapshot?.activation_required && !cloudBound);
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
  const brokerAdapter = systemInfo?.brokerAdapter ?? null;
  const demoMode = Boolean(systemInfo?.demoMode);
  const heartbeatLabel = lastHeartbeat
    ? new Date(lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : status === 'connecting'
      ? t('topbar.heartbeat.handshake')
      : t('topbar.heartbeat.waiting');

  const handleLanguageChange = (next: Language) => {
    if (next === activeLanguage) {
      return;
    }
    setLanguage(next);
    dispatch(setUserLanguage(next));
    if (!authToken) {
      return;
    }
    void updateUserPreferences(authToken, { language: next })
      .then((updatedUser) => {
        if (updatedUser.language) {
          setLanguage(updatedUser.language);
          dispatch(setUserLanguage(updatedUser.language));
        }
      })
      .catch((error) => {
        dispatch(addToast({
          message: error instanceof Error ? error.message : t('topbar.toast.language_save_failed'),
          variant: 'error'
        }));
      });
  };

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

  const handleLogout = () => {
    if (demoMode) {
      notifyDemoModeBlocked();
      return;
    }
    persistAccessToken(null);
    persistAutoLoginPreference(false);
    persistStoredCredentials(null);
    dispatch(logoutAction());
    setUserMenuOpen(false);
    navigate('/');
    dispatch(addToast({ message: t('topbar.toast.logged_out'), variant: 'success' }));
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
    if (!userMenuOpen) {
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
  }, [userMenuOpen]);

  useEffect(() => {
    if (!user) {
      languageInitKeyRef.current = null;
      return;
    }
    const initKey = `${user.username}:${authToken ?? 'anonymous'}`;
    if (languageInitKeyRef.current === initKey) {
      return;
    }
    languageInitKeyRef.current = initKey;

    if (user.language === 'zh' || user.language === 'en') {
      setLanguage(user.language);
      return;
    }

    const initialLanguage = readBrowserLanguage();
    setLanguage(initialLanguage);
    dispatch(setUserLanguage(initialLanguage));
    if (!authToken) {
      return;
    }

    void updateUserPreferences(authToken, { language: initialLanguage })
      .then((updatedUser) => {
        if (updatedUser.language) {
          setLanguage(updatedUser.language);
          dispatch(setUserLanguage(updatedUser.language));
        }
      })
      .catch((error) => {
        dispatch(addToast({
          message: error instanceof Error ? error.message : t('topbar.toast.language_save_failed'),
          variant: 'error'
        }));
      });
  }, [authToken, dispatch, t, user]);

  useEffect(() => {
    if (!cloudBound) {
      setCloudAccountSummary(null);
      return;
    }
    setCloudBindStatus('idle');
    setBindingRequiredModalOpen(false);
    if (!userMenuOpen || !authToken) {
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
  }, [authToken, cloudBound, dispatch, t, userMenuOpen]);

  useEffect(() => {
    if (!bindingGraceExpired) {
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
  }, [bindingGraceExpired, licenseSnapshot?.install_id, licenseSnapshot?.machine_fingerprint_hash]);

  useEffect(() => {
    const handleCloudBindMessage = (event: MessageEvent) => {
      if (
        event.origin !== cloudGatewayOrigin &&
        event.origin !== cloudPlatformOrigin &&
        event.origin !== cloudStudioOrigin &&
        event.origin !== CLOUD_PLATFORM_ORIGIN &&
        event.origin !== CLOUD_GATEWAY_ORIGIN &&
        event.origin !== CLOUD_STUDIO_ORIGIN
      ) {
        return;
      }
      const payload = event.data as {
        type?: string;
        sessionToken?: string;
        runtimeToken?: string;
        runtimeTokenExpiresAt?: string | null;
        gatewayUrl?: string;
      } | null;
      if (!payload || payload.type !== 'ati-cloud-local-bind-complete' || !payload.sessionToken || !authToken) {
        return;
      }
      setCloudBindStatus('syncing');
      void dispatch(
        syncCloudLicenseFromCallback({
          cloudSessionToken: payload.sessionToken,
          cloudRuntimeToken: payload.runtimeToken ?? null,
          cloudRuntimeTokenExpiresAt: payload.runtimeTokenExpiresAt ?? null,
          cloudGatewayUrl: payload.gatewayUrl || cloudGatewayUrl,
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
  }, [authToken, cloudGatewayOrigin, cloudGatewayUrl, cloudPlatformOrigin, cloudStudioOrigin, dispatch, t]);

  return (
    <header className={styles.topBar}>
      <div className={styles.leftGroup}>
        <button type="button" className={styles.brandingButton} onClick={() => navigate('/')}>
          <img
            src="/brand/ATI_primary_horizontal_mono_white.svg"
            alt={t('topbar.brand.title')}
            className={styles.brandLockup}
          />
        </button>
      </div>
      <div className={styles.centerGroup}>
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
        <div className={styles.desktopActions}>
          {!bindingOnlyMode ? (
            <>
              {brokerAdapter ? (
                <span
                  className={clsx(
                    styles.adapterBadge,
                    styles.desktopAdapterBadge,
                    brokerAdapter.kind === 'ibkr_paper' || brokerAdapter.kind === 'ib'
                      ? styles.adapterBadgeIb
                      : styles.adapterBadgeSim
                  )}
                  title={brokerAdapter.description}
                  aria-label={`${brokerAdapter.label}: ${brokerAdapter.description}`}
                >
                  {brokerAdapter.label}
                </span>
              ) : null}
              <ServiceStatusPanel />
              <button
                type="button"
                className={styles.iconButton}
                onClick={onOpenData}
                title={subscriptionsError ?? undefined}
              >
                {`L: ${latestPriceCount} T: ${tickCount} B: ${barsCount}`}
              </button>
              <button type="button" className={clsx(styles.iconButton, pnlLocked && styles.lockedFeature)} onClick={() => navigate('/pnl-calendar')} title={pnlLocked ? 'PnL Calendar requires Pro. Click to upgrade.' : undefined}>
                PnL {pnlLocked ? <ProLockIcon /> : null}
              </button>
              <button type="button" className={clsx(styles.iconButton, auditLocked && styles.lockedFeature)} onClick={() => navigate('/audit')} title={auditLocked ? 'Audit requires Pro. Click to upgrade.' : undefined}>
                Audit {auditLocked ? <ProLockIcon /> : null}
              </button>
              <button type="button" className={styles.iconButton} onClick={handleOpenConfiguration}>
                {t('topbar.buttons.config')}
              </button>
              <button type="button" className={styles.iconButton} onClick={onOpenNotifications}>
                {t('topbar.buttons.notifications')}
                {unreadCount > 0 ? <span className={styles.badge}>{unreadCount}</span> : null}
              </button>
              <button type="button" className={styles.iconButton} onClick={onOpenLogs}>
                {t('topbar.buttons.logs')}
              </button>
            </>
          ) : null}
        </div>
        <div className={styles.mobileMenuWrap} ref={mobileMenuRef}>
          <button
            type="button"
            className={styles.mobileMenuButton}
            onClick={() => setMobileMenuOpen((previous) => !previous)}
            aria-expanded={mobileMenuOpen}
            aria-label="打开快捷菜单"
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
                    {`订阅 L:${latestPriceCount} T:${tickCount} B:${barsCount}`}
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMenuItem}
                    onClick={() => {
                      navigate('/pnl-calendar');
                      setMobileMenuOpen(false);
                    }}
                  >
                    PnL Calendar {pnlLocked ? <ProLockIcon /> : null}
                  </button>
                  <button
                    type="button"
                    className={clsx(styles.mobileMenuItem, auditLocked && styles.lockedFeature)}
                    onClick={() => {
                      navigate('/audit');
                      setMobileMenuOpen(false);
                    }}
                  >
                    Audit {auditLocked ? <ProLockIcon /> : null}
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
                    className={styles.mobileMenuItem}
                    onClick={() => {
                      onOpenLogs();
                      setMobileMenuOpen(false);
                    }}
                  >
                    {t('topbar.buttons.logs')}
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
          >
            <span className={styles.userMenuInfo}>
              <span className={styles.userMenuName}>{user?.username ?? t('topbar.user.guest')}</span>
              <span className={styles.userMenuVersion}>{versionLabel || '—'}</span>
            </span>
            <span className={styles.userMenuCaret}>▾</span>
          </button>
          {userMenuOpen ? (
            <div className={styles.userMenuDropdown} role="menu">
              <div className={clsx(styles.userMenuItem, styles.userMenuIdentityRow)}>
                <span className={styles.userMenuTitle}>{user?.username ?? t('topbar.user.guest')}</span>
                <span className={styles.userMenuSubtitle}>{roleLabel || t('topbar.user.role_guest')}</span>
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
                      {bindingGraceExpired
                        ? t('topbar.cloud.grace_expired')
                        : t('topbar.cloud.grace_deadline', { time: formatDateTime(bindingGraceExpiresAt) })}
                    </p>
                    <button
                      type="button"
                      className={styles.bindButton}
                      onClick={openCloudBinding}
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
              {versionLabel ? (
                <div className={styles.userMenuItem}>
                  <span className={styles.userMenuTitle}>{versionLabel}</span>
                  <span className={styles.userMenuSubtitle}>{t('topbar.user.version')}</span>
                </div>
              ) : null}
              <div className={styles.userMenuDivider} />
              <div className={styles.userMenuActionRow}>
                <button
                  type="button"
                  className={styles.userMenuSecondaryActionButton}
                  onClick={openFeedbackModal}
                >
                  Feedback
                </button>
                <button
                  type="button"
                  className={styles.userMenuActionButton}
                  onClick={handleLogout}
                >
                  Logout
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <Modal open={feedbackOpen} onClose={closeFeedbackModal} title="提交反馈" size="md">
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
        open={bindingRequiredModalOpen && bindingGraceExpired}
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
