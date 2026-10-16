import { lazy, ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import ToastCenter from '../ToastCenter';
import NotificationWatcher from '../NotificationWatcher';
import NotificationCenterModal from '../modals/NotificationCenterModal';
import NotificationsRealtimeClient from '@services/notificationsRealtime';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import type { RootState } from '@store/index';
import { isAnonymousAccessAllowed } from '@store/publicSession';
import TopBar from './TopBar';
import styles from './AppShell.module.css';
import AppErrorBoundary from './AppErrorBoundary';
import { useLocation } from 'react-router-dom';

const LogsModal = lazy(() => import('../modals/LogsModal'));
const ConfigurationModal = lazy(() => import('../modals/ConfigurationModal'));
const MarketDataModal = lazy(() => import('../modals/MarketDataModal'));
const BrokerAccountsModal = lazy(() => import('../brokerAccounts/BrokerAccountsModal'));

interface AppShellProps {
  children: ReactNode;
}

function AppShell({ children }: AppShellProps) {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const activationRequired = useAppSelector((state) => Boolean(state.license.snapshot?.activation_required));
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [configurationOpen, setConfigurationOpen] = useState(false);
  const [brokerAccountsOpen, setBrokerAccountsOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const allowAnonymous = isAnonymousAccessAllowed();
  const isAuthenticated = allowAnonymous || (authStatus === 'authenticated' && Boolean(authToken));
  const consentStatus = useAppSelector((state) => state.auth.consentStatus);
  const canUseBusiness = isAuthenticated && (allowAnonymous || consentStatus === 'accepted');
  const isSpecRuntime = location.pathname === '/spec-runtime';
  const notificationsRealtimeRef = useRef<NotificationsRealtimeClient | null>(null);

  useEffect(() => {
    if (canUseBusiness && !activationRequired) {
      return;
    }
    setNotificationsOpen(false);
    setLogsOpen(false);
    setConfigurationOpen(false);
    setBrokerAccountsOpen(false);
    setDataOpen(false);
  }, [activationRequired, canUseBusiness]);

  useEffect(() => {
    if (!canUseBusiness || activationRequired) {
      if (notificationsRealtimeRef.current) {
        void notificationsRealtimeRef.current.disconnect();
        notificationsRealtimeRef.current = null;
      }
      return;
    }

    if (notificationsRealtimeRef.current) {
      return;
    }

    const client = new NotificationsRealtimeClient({
      dispatch,
      tokenProvider: () => store.getState().auth.token ?? (allowAnonymous ? 'anonymous' : null)
    });
    notificationsRealtimeRef.current = client;
    void client.connect();

    return () => {
      void client.disconnect();
      if (notificationsRealtimeRef.current === client) {
        notificationsRealtimeRef.current = null;
      }
    };
  }, [activationRequired, allowAnonymous, dispatch, canUseBusiness, store]);

  const closeModalLayer = () => {
    setNotificationsOpen(false);
    setLogsOpen(false);
    setConfigurationOpen(false);
    setBrokerAccountsOpen(false);
    setDataOpen(false);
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
    <div className={styles.shell}>
      <TopBar
        onOpenData={() => setDataOpen(true)}
        onOpenNotifications={() => setNotificationsOpen(true)}
        onOpenLogs={() => setLogsOpen(true)}
        onOpenConfiguration={() => {
          if (!brokerAccountsOpen) setConfigurationOpen(true);
        }}
        onOpenBrokerAccounts={() => {
          if (!configurationOpen) setBrokerAccountsOpen(true);
        }}
      />
      <main className={`${styles.main} ${isSpecRuntime ? styles.specRuntimeMain : ''}`}>
        <div className={styles.mainInner}>{children}</div>
      </main>
      <div className={styles.modalLayer}>
        <AppErrorBoundary compact onDismiss={closeModalLayer} resetKeys={[notificationsOpen, logsOpen, configurationOpen, brokerAccountsOpen, dataOpen]}>
          <Suspense fallback={null}>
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
            {dataOpen ? <MarketDataModal open={dataOpen} onClose={() => setDataOpen(false)} /> : null}
          </Suspense>
        </AppErrorBoundary>
      </div>
      <ToastCenter position="top-right" />
      {!activationRequired ? <NotificationWatcher /> : null}
    </div>
  );
}

export default AppShell;
