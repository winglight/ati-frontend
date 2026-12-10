import {wt, useWorkbenchLocale} from '@i18n/workbench';
import {useLanguagePreferenceSync} from '../../i18n/useLanguagePreference';
import { lazy, ReactNode, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import ToastCenter from '../ToastCenter';
import NotificationWatcher from '../NotificationWatcher';
import NotificationCenterModal from '../modals/NotificationCenterModal';
import NotificationsRealtimeClient from '@services/notificationsRealtime';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import type { RootState } from '@store/index';
import { fetchNotificationSettings } from '@store/thunks/notificationSettings';
import { isAnonymousAccessAllowed } from '@store/publicSession';
import { copilotBrowserNotificationsEnabled, requestPermissionIfNeeded, showBrowserNotification } from '@utils/browserNotifications';
import TopBar from './TopBar';
import WorkspaceStatusBanner from './WorkspaceStatusBanner';
import ThemeMenu from './ThemeMenu';
import styles from './AppShell.module.css';
import AppErrorBoundary from './AppErrorBoundary';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { WorkspaceToolsContext } from '@features/workbench/WorkspaceToolsContext';
import Modal from '@components/modals/Modal';
import WorkspaceAccountRibbon from '@features/workbench/WorkspaceAccountRibbon';
import LocalLlmProviderModal from '@components/modals/LocalLlmProviderModal';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import {WorkspacePageContext, type WorkspacePageState} from '@features/workbench/WorkspacePageContext';
import {useCopilotAvailability} from '@features/copilot/useCopilotAvailability';
import CopilotDock from '@features/copilot/CopilotDock';
const CopilotConversation = lazy(() => import('@features/copilot/CopilotPanel').then(module => ({default:module.CopilotConversation})));

const LogsModal = lazy(() => import('../modals/LogsModal'));
const ConfigurationModal = lazy(() => import('../modals/ConfigurationModal'));
const MarketDataModal = lazy(() => import('../modals/MarketDataModal'));
const BrokerAccountsModal = lazy(() => import('../brokerAccounts/BrokerAccountsModal'));

interface AppShellProps {
  children: ReactNode;
}

function AppShell({ children }: AppShellProps) {
  useWorkbenchLocale();
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const location = useLocation();
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [pageState, setPageState] = useState<WorkspacePageState | null>(null);
  const copilotEnabled = useCopilotAvailability();
  const copilotTrigger = useRef<HTMLButtonElement>(null);
  const pageContext = useMemo(() => ({copilotEnabled, copilotOpen, setCopilotOpen, setPageState}), [copilotEnabled, copilotOpen]);
  const currentPageState = pageState?.path === location.pathname ? pageState : null;
  useLayoutEffect(() => {setCopilotOpen(false);}, [location.pathname]);
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const hasAuthToken = Boolean(authToken);
  const user = useAppSelector((state) => state.auth.user);
  useLanguagePreferenceSync(user);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [configurationOpen, setConfigurationOpen] = useState(false);
  const [brokerAccountsOpen, setBrokerAccountsOpen] = useState(false);
  const [userToolsOpen, setUserToolsOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const allowAnonymous = isAnonymousAccessAllowed();
  const isAuthenticated = allowAnonymous || (authStatus === 'authenticated' && Boolean(authToken));
  const consentStatus = useAppSelector((state) => state.auth.consentStatus);
  const canUseBusiness = isAuthenticated && (allowAnonymous || consentStatus === 'accepted');
  const screenersVisible = useAppSelector(state => state.license.snapshot?.features?.screeners?.visible === true);
  const isStrategyManagement = location.pathname === '/strategies';
  const isMobile = ['/mobile','/m/copilot','/m/ai-settings'].includes(location.pathname.replace(/\/+$/, ''));
  const navigation = [['/', wt('工作台'), 'desk'], ['/strategies', wt('策略管理'), 'strategies'], ['/orders', wt('交易'), 'orders'], ['/screeners', wt('筛选器'), 'screeners'], ['/pnl-calendar', wt('复盘'), 'calendar'], ['/reports', wt('报表'), 'reports'], ['/audit', wt('审计'), 'risk'], ['/settings', wt('设置'), 'settings']];
  const navigationGroup = ['/risk-rules', '/exit-engine'].includes(location.pathname) ? '/settings' : null;
  const notificationsRealtimeRef = useRef<NotificationsRealtimeClient | null>(null);

  useEffect(() => {
    if (canUseBusiness) {
      return;
    }
    setNotificationsOpen(false);
    setLogsOpen(false);
    setConfigurationOpen(false);
    setBrokerAccountsOpen(false);
    setDataOpen(false);
    setAiOpen(false);
    setUserToolsOpen(false);
    setCopilotOpen(false);
  }, [canUseBusiness]);

  useEffect(() => {
    if (!canUseBusiness) {
      if (notificationsRealtimeRef.current) {
        void notificationsRealtimeRef.current.disconnect();
        notificationsRealtimeRef.current = null;
      }
      return;
    }

    if (notificationsRealtimeRef.current) {
      return;
    }

    const settingsReady = hasAuthToken ? dispatch(fetchNotificationSettings()) : null;
    let active = true;
    const client = new NotificationsRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token ?? (allowAnonymous ? 'anonymous' : null),
      onCopilotNotification: async (notification) => {
        await settingsReady;
        const enabled = () => copilotBrowserNotificationsEnabled(notification.event, store.getState().notificationSettings.data);
        if (active && enabled() && await requestPermissionIfNeeded() && active && enabled()) {
          showBrowserNotification(notification);
        }
      }
    });
    notificationsRealtimeRef.current = client;
    void client.connect();

    return () => {
      active = false;
      void client.disconnect();
      if (notificationsRealtimeRef.current === client) {
        notificationsRealtimeRef.current = null;
      }
    };
  }, [allowAnonymous, dispatch, canUseBusiness, hasAuthToken, store]);

  const closeModalLayer = () => {
    setNotificationsOpen(false);
    setLogsOpen(false);
    setConfigurationOpen(false);
    setBrokerAccountsOpen(false);
    setDataOpen(false);
    setAiOpen(false);
    setUserToolsOpen(false);
  };

  if (!canUseBusiness) {
    return (
      <div className={styles.shell}>
        <main className={styles.main}>
          <div className={styles.mainInner}>{children}</div>
        </main>
        <ToastCenter position="top-right" />
      </div>
    );
  }

  return (
    <WorkspacePageContext.Provider value={pageContext}>
    <WorkspaceToolsContext.Provider value={{openTool: (tool) => {
      if (tool === 'accounts') setBrokerAccountsOpen(true);
      if (tool === 'market') setDataOpen(true);
      if (tool === 'notifications') setNotificationsOpen(true);
      if (tool === 'logs') setLogsOpen(true);
      if (tool === 'configuration') setConfigurationOpen(true);
      if (tool === 'ai') setAiOpen(true);
      if (tool === 'user') setUserToolsOpen(true);
    }}}>
    <div className={`${styles.shell} ${isMobile ? styles.mobileShell : ''}`}>
      {!isMobile ? <nav className={styles.navigation} aria-label={wt("全局导航")}>
        <Link className={styles.railBrand} to="/" title={wt('ATI交易系统')} aria-label={wt("ATI交易系统工作台")}>
          <img className={styles.railLogo} src="/brand/ATI_primary_horizontal_mono_white.svg" alt={wt('ATI交易系统')} />
        </Link>
        <div className={styles.primaryNav}>
          {navigation.filter(([path]) => path !== '/screeners' || screenersVisible).map(([path, label, icon]) => <NavLink end={path === '/'} key={path} to={path} title={label} aria-label={label} className={({isActive}) => `${styles.navItem} ${isActive || navigationGroup === path ? styles.navActive : ''}`}><WorkspaceIcon name={icon} size={19}/></NavLink>)}
        </div>
        <div className={styles.railUtilities}>
          <Link className={styles.navItem} to="/mobile" aria-label={wt("移动版")} title={wt("移动版")}><WorkspaceIcon name="mobile" size={19}/></Link>
          <NavLink className={({isActive})=>`${styles.navItem} ${isActive?styles.navActive:''}`} to="/docs" aria-label={wt("帮助")} title={wt("帮助")}><WorkspaceIcon name="help" size={19}/></NavLink>
          <ThemeMenu />
        </div>
      </nav> : null}
      {!isMobile ? <TopBar
        onOpenData={() => setDataOpen(true)}
        onOpenNotifications={() => setNotificationsOpen(true)}
        onOpenLogs={() => setLogsOpen(true)}
        onOpenConfiguration={() => {
          if (!brokerAccountsOpen) setConfigurationOpen(true);
        }}
        onOpenBrokerAccounts={() => {
          if (!configurationOpen) setBrokerAccountsOpen(true);
        }}
      /> : null}
      {!isMobile ? <div className={styles.mobileReturn}><Link to="/mobile?module=more">{wt("‹ 返回移动工作台")}</Link><strong>{wt("ATI交易系统")}</strong></div> : null}
      {!isMobile ? <WorkspaceStatusBanner/> : null}
      {!isMobile ? <WorkspaceAccountRibbon live={location.pathname !== '/'} details={currentPageState?.accountDetails} actions={copilotEnabled ? <button ref={copilotTrigger} type="button" className="ati-copilot-trigger" aria-expanded={copilotOpen} aria-controls={location.pathname === '/' ? 'dashboard-copilot' : isStrategyManagement ? 'strategy-copilot' : 'workspace-copilot'} onClick={() => setCopilotOpen(value => !value)}><WorkspaceIcon name="ai" size={14}/>Copilot</button> : undefined}/> : null}
      <main data-workspace-page={location.pathname} data-copilot={copilotOpen && copilotEnabled && !isMobile && location.pathname !== '/' && !isStrategyManagement} className={`${styles.main} ${isStrategyManagement ? styles.specRuntimeMain : ''}`}>
        <div className={styles.mainInner}>{children}</div>
        {!isMobile && location.pathname !== '/' && !isStrategyManagement ? <CopilotDock id="workspace-copilot" open={copilotOpen && copilotEnabled} onClose={() => {setCopilotOpen(false); copilotTrigger.current?.focus();}} className={styles.copilotDock}><Suspense fallback={null}><CopilotConversation scope={currentPageState?.scope ?? {page:location.pathname}} embedded/></Suspense></CopilotDock> : null}
      </main>
      <div className={styles.modalLayer}>
        <AppErrorBoundary compact onDismiss={closeModalLayer} resetKeys={[notificationsOpen, logsOpen, configurationOpen, brokerAccountsOpen, dataOpen]}>
          <Suspense fallback={null}>
            {userToolsOpen ? <Modal open title={wt("用户、偏好与云端绑定")} onClose={() => setUserToolsOpen(false)} size="lg"><p>{wt("用户菜单保留语言偏好、云端绑定、会员、反馈及退出登录入口。")}</p><TopBar preferencesOnly onOpenData={() => setDataOpen(true)} onOpenNotifications={() => setNotificationsOpen(true)} onOpenLogs={() => setLogsOpen(true)} onOpenConfiguration={() => setConfigurationOpen(true)} onOpenBrokerAccounts={() => setBrokerAccountsOpen(true)} /></Modal> : null}
            {notificationsOpen ? (
              <NotificationCenterModal open={notificationsOpen} onClose={() => setNotificationsOpen(false)} />
            ) : null}
            {logsOpen ? <LogsModal open={logsOpen} onClose={() => setLogsOpen(false)} /> : null}
            {configurationOpen ? (
              <ConfigurationModal open={configurationOpen} onClose={() => setConfigurationOpen(false)} />
            ) : null}
            {brokerAccountsOpen ? (
              <BrokerAccountsModal open={brokerAccountsOpen} onClose={() => setBrokerAccountsOpen(false)} />
            ) : null}
            <LocalLlmProviderModal open={aiOpen} onClose={() => setAiOpen(false)} />
            {dataOpen ? <MarketDataModal open={dataOpen} onClose={() => setDataOpen(false)} /> : null}
          </Suspense>
        </AppErrorBoundary>
      </div>
      <ToastCenter position="top-right" />
      <NotificationWatcher />
    </div>
    </WorkspaceToolsContext.Provider>
    </WorkspacePageContext.Provider>
  );
}

export default AppShell;
