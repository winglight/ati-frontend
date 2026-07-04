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

function App() {
  const element = useAppRoutes();
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const location = useLocation();

  const pageTitle = useMemo(() => {
    const pathname = location.pathname.endsWith('/') && location.pathname !== '/' ? location.pathname.slice(0, -1) : location.pathname;

    switch (pathname) {
      case '/':
        return 'ATI - Dashboard';
      case '/orders':
        return 'ATI - Orders';
      case '/mobile':
        return 'ATI - Mobile Monitor';
      case '/strategies':
        return 'ATI - Strategies';
      case '/risk-rules':
        return 'ATI - Risk Rules';
      case '/exit-engine':
        return 'ATI - Exit Engine';
      case '/simulation':
        return 'ATI - Simulation Workspace';
      case '/pnl-calendar':
        return 'ATI - PnL Calendar';
      case '/audit':
        return 'ATI - Audit';
      case '/settings':
        return 'ATI - Settings';
      case '/logs':
        return 'ATI - Logs';
      case '/docs':
        return 'ATI - Documentation';
      case '/model-ops':
        return 'ATI - Model Ops';
      case '/news-workbench':
        return 'ATI - News Workbench';
      case '/news-llm-trade':
      case '/news-llm-trade/config':
        return 'ATI - News LLM Trade';
      case '/news-llm-trade/news':
        return 'ATI - News LLM News';
      case '/news-llm-trade/logs':
        return 'ATI - News LLM Logs';
      case '/news-llm-trade/signals':
        return 'ATI - News LLM Signals';
      case '/login':
        return 'ATI - Login';
      case '/onboarding':
        return 'ATI - Onboarding';
      default:
        return 'ATI';
    }
  }, [location.pathname]);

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
