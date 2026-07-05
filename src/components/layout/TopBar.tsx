import clsx from 'clsx';
import ServiceStatusPanel from '@features/dashboard/components/ServiceStatusPanel';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useThrottledValue } from '../../hooks/useThrottledValue';
import styles from './TopBar.module.css';
import { useTranslation } from 'react-i18next';
import { setLanguage } from '../../i18n';
import { syncCloudLicenseFromCallback } from '@store/thunks/license';
import { addToast } from '@store/slices/toastSlice';
import { logout as logoutAction } from '@store/slices/authSlice';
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
  const onboardingStatus = useAppSelector((state) => state.license.onboardingStatus);
  const allowedServiceList = licenseSnapshot?.allowed_services;
  const allowedServices = useMemo(() => new Set(allowedServiceList ?? []), [allowedServiceList]);
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const [bindFormOpen, setBindFormOpen] = useState(false);
  const [cloudGatewayUrl, setCloudGatewayUrl] = useState('');
  const [cloudSessionToken, setCloudSessionToken] = useState('');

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
  const cloudBound = Boolean(cloudAuthorization?.enabled && (licenseSnapshot?.environment_id || runtimeLease));
  const subscriptionUser =
    runtimeLease?.user_id ||
    cloudAuthorization?.environment_id ||
    licenseSnapshot?.environment_id ||
    (cloudBound ? 'cloud user' : '');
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
    setBindFormOpen(false);
    navigate('/');
    dispatch(addToast({ message: '已退出登录', variant: 'success' }));
  };

  useEffect(() => {
    if (!cloudGatewayUrl && cloudAuthorization?.gateway_url) {
      setCloudGatewayUrl(cloudAuthorization.gateway_url);
    }
  }, [cloudAuthorization?.gateway_url, cloudGatewayUrl]);

  const submitCloudBinding = async () => {
    const token = cloudSessionToken.trim();
    if (!authToken) {
      dispatch(addToast({ message: '请先登录本地账号后再绑定云端用户', variant: 'error' }));
      return;
    }
    if (!token) {
      dispatch(addToast({ message: '请输入云端 session token', variant: 'error' }));
      return;
    }
    const action = await dispatch(
      syncCloudLicenseFromCallback({
        cloudSessionToken: token,
        cloudGatewayUrl: cloudGatewayUrl.trim() || null
      })
    );
    if (syncCloudLicenseFromCallback.fulfilled.match(action)) {
      setCloudSessionToken('');
      setBindFormOpen(false);
      dispatch(addToast({ message: '云端用户绑定成功', variant: 'success' }));
      return;
    }
    dispatch(addToast({ message: action.payload ?? '云端用户绑定失败', variant: 'error' }));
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

  return (
    <header className={styles.topBar}>
      <div className={styles.leftGroup}>
        <button type="button" className={styles.brandingButton} onClick={() => navigate('/')}>
          <div className={styles.logo}>
            <img src="/favicon.svg" alt="Algo Trader" style={{ width: '100%', height: '100%' }} />
          </div>
          <div className={styles.brandText}>
            <div className={styles.title}>{t('topbar.brand.title')}</div>
          </div>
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
              <div className={styles.userMenuItem}>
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
                      <span className={styles.subscriptionLabel}>订阅用户</span>
                      <span className={styles.subscriptionValue}>{subscriptionUser || '—'}</span>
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
                        ? '绑定宽限期已结束，必须绑定云端平台用户后才能继续使用系统。'
                        : `新安装环境可在 ${formatDateTime(bindingGraceExpiresAt)} 前完成绑定。`}
                    </p>
                    <button
                      type="button"
                      className={styles.bindButton}
                      onClick={() => setBindFormOpen((previous) => !previous)}
                    >
                      绑定云端用户
                    </button>
                  </div>
                )}
                {bindFormOpen ? (
                  <div className={styles.bindForm}>
                    <label>
                      <span>Gateway</span>
                      <input
                        type="url"
                        value={cloudGatewayUrl}
                        onChange={(event) => setCloudGatewayUrl(event.target.value)}
                        placeholder="http://192.168.60.21:8200"
                      />
                    </label>
                    <label>
                      <span>Session Token</span>
                      <input
                        type="password"
                        value={cloudSessionToken}
                        onChange={(event) => setCloudSessionToken(event.target.value)}
                        placeholder="ati_cloud_session"
                      />
                    </label>
                    {licenseError ? <div className={styles.bindError}>{licenseError}</div> : null}
                    <div className={styles.bindActions}>
                      <button
                        type="button"
                        className={styles.bindSecondaryButton}
                        onClick={() => setBindFormOpen(false)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className={styles.bindPrimaryButton}
                        disabled={onboardingStatus === 'loading'}
                        onClick={() => void submitCloudBinding()}
                      >
                        {onboardingStatus === 'loading' ? '绑定中…' : '确认绑定'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
              {versionLabel ? (
                <div className={styles.userMenuItem}>
                  <span className={styles.userMenuTitle}>{versionLabel}</span>
                  <span className={styles.userMenuSubtitle}>{t('topbar.user.version')}</span>
                </div>
              ) : null}
              <div className={styles.userMenuDivider} />
              <button
                type="button"
                className={styles.userMenuActionButton}
                onClick={handleLogout}
              >
                Logout
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}

export default TopBar;
