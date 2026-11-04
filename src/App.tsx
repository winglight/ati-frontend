import { Suspense, useEffect, useMemo } from 'react';
import { useAppRoutes } from '@router';
import AppShell from '@components/layout/AppShell';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import ToastCenter from '@components/ToastCenter';
import { useTranslation } from 'react-i18next';
import AnalyticsTracker from '@components/AnalyticsTracker';
import AppRealtimeBootstrap from '@components/AppRealtimeBootstrap';
import { initGA } from './utils/analytics';
import { useAppDispatch } from '@store/hooks';
import { loadStoredSession } from '@store/thunks/auth';
import { useLocation } from 'react-router-dom';
import AppErrorBoundary from '@components/layout/AppErrorBoundary';
import { SessionRecoveryNotice } from '@components/auth/SessionRecovery';
import MembershipPurchasePrompt from '@components/MembershipPurchasePrompt';

function App() {
  const element = useAppRoutes();
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const location = useLocation();

  const pageTitle = useMemo(() => {
    const pathname = location.pathname.endsWith('/') && location.pathname !== '/' ? location.pathname.slice(0, -1) : location.pathname;

    switch (pathname) {
      case '/':
        return `${t('topbar.brand.title')} · Dashboard`;
      case '/orders':
        return `${t('topbar.brand.title')} · Orders`;
      case '/mobile':
        return `${t('topbar.brand.title')} · Mobile Monitor`;
      case '/risk-rules':
        return `${t('topbar.brand.title')} · Risk Rules`;
      case '/exit-engine':
        return `${t('topbar.brand.title')} · Exit Engine`;
      case '/pnl-calendar':
        return `${t('topbar.brand.title')} · PnL Calendar`;
      case '/audit':
        return `${t('topbar.brand.title')} · Audit`;
      case '/settings':
        return `${t('topbar.brand.title')} · Settings`;
      case '/logs':
        return `${t('topbar.brand.title')} · Logs`;
      case '/docs':
        return `${t('topbar.brand.title')} · Documentation`;
      case '/login':
        return `${t('topbar.brand.title')} · Login`;
      case '/onboarding':
        return `${t('topbar.brand.title')} · Onboarding`;
      default:
        return t('topbar.brand.title');
    }
  }, [location.pathname, t]);

  useEffect(() => {
    initGA();
  }, []);

  useEffect(() => {
    void dispatch(loadStoredSession());
  }, [dispatch]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = pageTitle;
    }
  }, [pageTitle]);

  const isMobileRoute = location.pathname === '/mobile' || location.pathname.startsWith('/mobile/');

  if (isMobileRoute) {
    return (
      <>
        <SessionRecoveryNotice />
        <MembershipPurchasePrompt />
        <AnalyticsTracker />
        <AppRealtimeBootstrap />
        <AppErrorBoundary resetKeys={[location.pathname]}>
          <Suspense fallback={<LoadingIndicator message={t('common.loading_app')} />}>
            {element}
          </Suspense>
        </AppErrorBoundary>
        <ToastCenter position="top-right" />
      </>
    );
  }

  return (
    <AppShell>
      <SessionRecoveryNotice />
      <MembershipPurchasePrompt />
      <AnalyticsTracker />
      <AppRealtimeBootstrap />
      <AppErrorBoundary resetKeys={[location.pathname]}>
        <Suspense fallback={<LoadingIndicator message={t('common.loading_app')} />}>
          {element}
        </Suspense>
      </AppErrorBoundary>
    </AppShell>
  );
}

export default App;
