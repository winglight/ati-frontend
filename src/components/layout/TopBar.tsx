import clsx from 'clsx';
import ServiceStatusPanel from '@features/dashboard/components/ServiceStatusPanel';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useThrottledValue } from '../../hooks/useThrottledValue';
import styles from './TopBar.module.css';
import { useTranslation } from 'react-i18next';
import { setLanguage } from '../../i18n';
import { fetchCloudAccountSummary, type CloudAccountSummary } from '@services/licenseApi';
import { submitCloudIssue } from '@services/cloudIssuesApi';
import { syncCloudLicenseFromCallback } from '@store/thunks/license';
import { addToast } from '@store/slices/toastSlice';
import { logout as logoutAction } from '@store/slices/authSlice';
import Modal from '@components/modals/Modal';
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

const CLOUD_PLATFORM_URL = 'https://ati-cloud.broyustudio.com';
const CLOUD_PLATFORM_ORIGIN = new URL(CLOUD_PLATFORM_URL).origin;
const CLOUD_GATEWAY_URL = 'https://ati-gateway.broyustudio.com';
const CLOUD_GATEWAY_ORIGIN = new URL(CLOUD_GATEWAY_URL).origin;
const CLOUD_STUDIO_URL = CLOUD_PLATFORM_URL;
const CLOUD_BILLING_URL = `${CLOUD_PLATFORM_URL}/?page=billing`;
const FEEDBACK_TOPIC_OPTIONS = [
  { value: 'system_error', label: '系统报错' },
  { value: 'usage_problem', label: '使用问题' },
  { value: 'membership_problem', label: '会员问题' }
] as const;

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
  const allowedServiceList = licenseSnapshot?.allowed_services;
  const allowedServices = useMemo(() => new Set(allowedServiceList ?? []), [allowedServiceList]);
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const bindWindowRef = useRef<Window | null>(null);
  const [cloudAccountSummary, setCloudAccountSummary] = useState<CloudAccountSummary | null>(null);
  const [cloudAccountLoading, setCloudAccountLoading] = useState(false);
  const [cloudBindStatus, setCloudBindStatus] = useState<'idle' | 'waiting' | 'syncing'>('idle');
  const [bindingRequiredModalOpen, setBindingRequiredModalOpen] = useState(false);
  const bindingPromptKeyRef = useRef<string | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackTopic, setFeedbackTopic] = useState<(typeof FEEDBACK_TOPIC_OPTIONS)[number]['value']>('usage_problem');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);

  // 节流订阅数据以减少顶部按钮文本频繁刷新造成的闪烁
  const throttledSubscriptions = useThrottledValue(subscriptions, 1000);

  const domCount = useMemo(
    () => throttledSubscriptions.filter((subscription) => subscription.enableDom).length,
    [throttledSubscriptions]
  );
  const klineCount = useMemo(
    () => throttledSubscriptions.filter((subscription) => subscription.enableBars).length,
    [throttledSubscriptions]
  );
  const tickCount = useMemo(
    () => throttledSubscriptions.filter((subscription) => subscription.enableTicker).length,
    [throttledSubscriptions]
  );

  const roleLabel = user?.roles?.length ? user.roles.join(', ') : '';
  const versionLabel = systemInfo?.displayVersion || (systemInfo?.version ? `v${systemInfo.version}` : '');
  const cloudAuthorization = licenseSnapshot?.cloud_authorization;
  const runtimeLease = licenseSnapshot?.runtime_lease;
  const subscription = licenseSnapshot?.subscription;
  const cloudAccountFetchable = Boolean(cloudAuthorization?.enabled && cloudAuthorization?.session_token_present);
  const cloudBound = Boolean(
    !licenseSnapshot?.activation_required &&
      (licenseSnapshot?.environment_id || runtimeLease || cloudAuthorization?.enabled)
  );
  const subscriptionUser =
    runtimeLease?.user_id ||
    (cloudBound ? user?.username || '已绑定云端用户' : '');
  const cloudDisplayName = formatCloudUserLabel(cloudAccountSummary, subscriptionUser);
  const cloudCreditsBalance = cloudAccountSummary?.credits.balance ?? null;
  const subscriptionLevel =
    runtimeLease?.plan_code || subscription?.plan_code || (cloudBound ? 'active' : '未绑定');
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
      ? '正在同步云端授权并恢复 broker runner，请稍候...'
      : cloudBindStatus === 'waiting'
        ? '已打开云端绑定窗口，请在弹窗中完成确认。'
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
  const brokerAdapter = systemInfo?.brokerAdapter ?? {
    kind: 'sim' as const,
    label: 'Sim Adapter(Random data)',
    description: '市场数据和交易都是模拟数据和操作,重启系统后会还原'
  };
  const heartbeatLabel = lastHeartbeat
    ? new Date(lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : status === 'connecting'
      ? t('topbar.heartbeat.handshake')
      : t('topbar.heartbeat.waiting');

  const toggleLanguage = () => {
    const next = i18n.language === 'zh' ? 'en' : 'zh';
    setLanguage(next as 'zh' | 'en');
  };

  const handleLogout = () => {
    persistAccessToken(null);
    persistAutoLoginPreference(false);
    persistStoredCredentials(null);
    dispatch(logoutAction());
    setUserMenuOpen(false);
    navigate('/');
    dispatch(addToast({ message: '已退出登录', variant: 'success' }));
  };

  const openFeedbackModal = () => {
    if (!authToken || !cloudBound) {
      dispatch(addToast({ message: '请先绑定云端用户后再提交反馈', variant: 'error' }));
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
      dispatch(addToast({ message: '当前未绑定云端用户，无法提交反馈', variant: 'error' }));
      return;
    }
    const message = feedbackMessage.trim();
    if (!message) {
      dispatch(addToast({ message: '请填写反馈内容', variant: 'error' }));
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
      dispatch(addToast({ message: '反馈已提交到云平台', variant: 'success' }));
    } catch (error) {
      dispatch(addToast({ message: error instanceof Error ? error.message : '提交反馈失败', variant: 'error' }));
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  const openCloudBinding = () => {
    if (!authToken) {
      dispatch(addToast({ message: '请先登录本地账号后再绑定云端用户', variant: 'error' }));
      return;
    }
    const fingerprint = String(licenseSnapshot?.machine_fingerprint_hash || '').trim();
    const installId = String(licenseSnapshot?.install_id || '').trim();
    if (!fingerprint || !installId) {
      dispatch(addToast({ message: '当前本地环境编号缺失，无法发起绑定', variant: 'error' }));
      return;
    }
    const targetUrl = new URL(`${CLOUD_PLATFORM_URL}/`);
    targetUrl.searchParams.set('page', 'local-license');
    targetUrl.searchParams.set('bind_local', '1');
    targetUrl.searchParams.set('fingerprint', fingerprint);
    targetUrl.searchParams.set('install_id', installId);
    targetUrl.searchParams.set('name', `Local ${installId}`);
    if (typeof window !== 'undefined' && window.location?.origin) {
      targetUrl.searchParams.set('local_origin', window.location.origin);
    }
    bindWindowRef.current = window.open(
      targetUrl.toString(),
      'ati-cloud-bind',
      'popup=yes,width=1120,height=860,resizable=yes,scrollbars=yes'
    );
    if (!bindWindowRef.current) {
      setCloudBindStatus('idle');
      dispatch(addToast({ message: '浏览器阻止了云端绑定窗口，请允许弹窗后重试', variant: 'error' }));
      return;
    }
    setCloudBindStatus('waiting');
    setBindingRequiredModalOpen(false);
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
    if (!cloudBound) {
      setCloudAccountSummary(null);
      return;
    }
    setCloudBindStatus('idle');
    setBindingRequiredModalOpen(false);
    if (!userMenuOpen || !authToken || !cloudAccountFetchable) {
      return;
    }
    let active = true;
    setCloudAccountLoading(true);
    void fetchCloudAccountSummary(authToken)
      .then((payload) => {
        if (active) {
          setCloudAccountSummary(payload);
        }
      })
      .catch((error) => {
        if (active) {
          dispatch(addToast({ message: error instanceof Error ? error.message : '加载云端账号信息失败', variant: 'error' }));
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
  }, [authToken, cloudAccountFetchable, cloudBound, dispatch, userMenuOpen]);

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
      if (event.origin !== CLOUD_PLATFORM_ORIGIN && event.origin !== CLOUD_GATEWAY_ORIGIN) {
        return;
      }
      const payload = event.data as {
        type?: string;
        sessionToken?: string;
        gatewayUrl?: string;
      } | null;
      if (!payload || payload.type !== 'ati-cloud-local-bind-complete' || !payload.sessionToken || !authToken) {
        return;
      }
      setCloudBindStatus('syncing');
      void dispatch(
        syncCloudLicenseFromCallback({
          cloudSessionToken: payload.sessionToken,
          cloudGatewayUrl: payload.gatewayUrl || CLOUD_GATEWAY_URL,
        })
      ).then((action) => {
        if (syncCloudLicenseFromCallback.fulfilled.match(action)) {
          const recovery = action.payload.runtime_recovery;
          const successMessage =
            recovery?.attempted && recovery.succeeded === false
              ? '云端用户绑定成功，broker runner 自动恢复未完成，请稍后重试或查看通知'
              : '云端用户绑定成功，已请求恢复 broker runner';
          if (bindWindowRef.current && !bindWindowRef.current.closed) {
            bindWindowRef.current.close();
          }
          void fetchCloudAccountSummary(authToken)
            .then((summary) => {
              setCloudAccountSummary(summary);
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
        dispatch(addToast({ message: action.payload ?? '云端用户绑定失败', variant: 'error' }));
      });
    };
    window.addEventListener('message', handleCloudBindMessage);
    return () => {
      window.removeEventListener('message', handleCloudBindMessage);
    };
  }, [authToken, dispatch]);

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
        <span
          className={clsx(styles.adapterBadge, brokerAdapter.kind === 'ib' ? styles.adapterBadgeIb : styles.adapterBadgeSim)}
          title={brokerAdapter.description}
          aria-label={`${brokerAdapter.label}: ${brokerAdapter.description}`}
        >
          {brokerAdapter.label}
        </span>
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
              <ServiceStatusPanel />
              <button
                type="button"
                className={styles.iconButton}
                onClick={onOpenData}
                title={subscriptionsError ?? undefined}
              >
                {`D: ${domCount} K: ${klineCount} T: ${tickCount}`}
              </button>
              <button type="button" className={styles.iconButton} onClick={() => navigate('/pnl-calendar')}>
                PnL
              </button>
              {!licenseSnapshot || allowedServices.has('audit') ? (
                <button type="button" className={styles.iconButton} onClick={() => navigate('/audit')}>
                  Audit
                </button>
              ) : null}
              <button type="button" className={styles.iconButton} onClick={onOpenConfiguration}>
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
          <button
            type="button"
            className={styles.iconButton}
            onClick={toggleLanguage}
            title={i18n.language === 'zh' ? t('topbar.lang.switch_to_en') : t('topbar.lang.switch_to_zh')}
          >
            {i18n.language === 'zh' ? 'EN' : '中文'}
          </button>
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
                    className={styles.mobileMenuItem}
                    onClick={() => {
                      onOpenData();
                      setMobileMenuOpen(false);
                    }}
                    title={subscriptionsError ?? undefined}
                  >
                    {`订阅 D:${domCount} K:${klineCount} T:${tickCount}`}
                  </button>
                  <button
                    type="button"
                    className={styles.mobileMenuItem}
                    onClick={() => {
                      navigate('/pnl-calendar');
                      setMobileMenuOpen(false);
                    }}
                  >
                    PnL Calendar
                  </button>
                  {!licenseSnapshot || allowedServices.has('audit') ? (
                    <button
                      type="button"
                      className={styles.mobileMenuItem}
                      onClick={() => {
                        navigate('/audit');
                        setMobileMenuOpen(false);
                      }}
                    >
                      Audit
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={styles.mobileMenuItem}
                    onClick={() => {
                      onOpenConfiguration();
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
              <button
                type="button"
                className={styles.mobileMenuItem}
                onClick={() => {
                  toggleLanguage();
                  setMobileMenuOpen(false);
                }}
              >
                {i18n.language === 'zh' ? 'English' : '中文'}
              </button>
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
              <div className={styles.userMenuDivider} />
              <div className={styles.subscriptionPanel}>
                <div className={styles.subscriptionHeader}>
                  <span>云端订阅</span>
                  <span className={cloudBound ? styles.subscriptionBadgeOk : styles.subscriptionBadgeWarn}>
                    {cloudBound ? '已绑定' : '未绑定'}
                  </span>
                </div>
                {cloudBound ? (
                  <div className={styles.subscriptionRows}>
                    <div>
                      <span className={styles.subscriptionLabel}>云平台用户</span>
                      <span className={styles.subscriptionValue}>{cloudDisplayName || '—'}</span>
                    </div>
                    <div>
                      <span className={styles.subscriptionLabel}>剩余 Credits</span>
                      <span className={styles.subscriptionValue}>
                        {cloudAccountFetchable ? (cloudAccountLoading ? '加载中…' : cloudCreditsBalance ?? '—') : '—'}
                      </span>
                    </div>
                    <div>
                      <span className={styles.subscriptionLabel}>订阅等级</span>
                      <span className={styles.subscriptionValue}>{subscriptionLevel}</span>
                    </div>
                    <div>
                      <span className={styles.subscriptionLabel}>有效截止</span>
                      <span className={styles.subscriptionValue}>{formatDateTime(subscriptionExpiry)}</span>
                    </div>
                  </div>
                ) : (
                  <div className={styles.subscriptionUnbound}>
                    <p>
                      {bindingGraceExpired
                        ? '绑定宽限期已结束，当前已禁用系统基础功能和后台服务，仅保留主程序用于绑定云端用户。'
                        : `新安装环境可在 ${formatDateTime(bindingGraceExpiresAt)} 前完成绑定。`}
                    </p>
                    <button
                      type="button"
                      className={styles.bindButton}
                      onClick={openCloudBinding}
                      disabled={cloudBindBusy}
                    >
                      {cloudBindStatus === 'syncing' ? '正在绑定...' : '绑定云端用户'}
                    </button>
                    {cloudBindMessage ? <div className={styles.bindProgress}>{cloudBindMessage}</div> : null}
                  </div>
                )}
                {cloudBound ? (
                  <div className={styles.cloudActionRow}>
                    <button
                      type="button"
                      className={styles.bindSecondaryButton}
                      onClick={() => window.open(CLOUD_STUDIO_URL, '_blank', 'noopener,noreferrer')}
                    >
                      打开云端 Studio
                    </button>
                    <button
                      type="button"
                      className={styles.bindSecondaryButton}
                      onClick={() => window.open(CLOUD_BILLING_URL, '_blank', 'noopener,noreferrer')}
                    >
                      打开会员页面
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
            <span>相关主题类别</span>
            <select
              value={feedbackTopic}
              onChange={(event) => setFeedbackTopic(event.target.value as (typeof FEEDBACK_TOPIC_OPTIONS)[number]['value'])}
              disabled={feedbackSubmitting}
            >
              {FEEDBACK_TOPIC_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>反馈内容</span>
            <textarea
              value={feedbackMessage}
              onChange={(event) => setFeedbackMessage(event.target.value)}
              rows={6}
              placeholder="请描述问题现象、复现步骤或你的建议。"
              disabled={feedbackSubmitting}
            />
          </label>
          <p className={styles.feedbackHint}>同一用户当前只能保留一个未关闭的反馈。</p>
          <div className={styles.feedbackActions}>
            <button type="button" className={styles.bindSecondaryButton} onClick={closeFeedbackModal} disabled={feedbackSubmitting}>
              取消
            </button>
            <button type="button" className={styles.bindPrimaryButton} onClick={() => void handleSubmitFeedback()} disabled={feedbackSubmitting}>
              {feedbackSubmitting ? '发送中…' : '发送'}
            </button>
          </div>
        </div>
      </Modal>
      <Modal
        open={bindingRequiredModalOpen && bindingGraceExpired}
        onClose={() => setBindingRequiredModalOpen(false)}
        title="需要绑定云端用户"
        subtitle="本地运行环境已超过 24 小时未绑定，后台交易服务会保持停用，完成绑定后将自动恢复可用功能。"
        size="md"
      >
        <div className={styles.bindingRequiredDialog}>
          <p>
            当前只保留主程序用于绑定云端用户。请点击下方按钮打开云端绑定窗口，并在云端确认后等待本地同步完成。
          </p>
          {cloudBindMessage ? <div className={styles.bindProgress}>{cloudBindMessage}</div> : null}
          <div className={styles.feedbackActions}>
            <button
              type="button"
              className={styles.bindSecondaryButton}
              onClick={() => setBindingRequiredModalOpen(false)}
              disabled={cloudBindStatus === 'syncing'}
            >
              稍后处理
            </button>
            <button
              type="button"
              className={styles.bindPrimaryButton}
              onClick={openCloudBinding}
              disabled={cloudBindBusy}
            >
              {cloudBindStatus === 'syncing' ? '正在绑定...' : '绑定云端用户'}
            </button>
          </div>
        </div>
      </Modal>
    </header>
  );
}

export default TopBar;
