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
        return 'Algo Trader - Dashboard';
      case '/orders':
        return 'Algo Trader - Orders';
      case '/mobile':
        return 'Algo Trader - Mobile Monitor';
      case '/strategies':
        return 'Algo Trader - Strategy Specs';
      case '/risk-rules':
        return 'Algo Trader - Risk Rules';
      case '/exit-engine':
        return 'Algo Trader - Exit Engine';
      case '/simulation':
        return 'Algo Trader - Simulation Console';
      case '/pnl-calendar':
        return 'Algo Trader - PnL Calendar';
      case '/audit':
        return 'Algo Trader - Audit';
      case '/settings':
        return 'Algo Trader - Settings';
      case '/logs':
        return 'Algo Trader - Logs';
      case '/docs':
        return 'Algo Trader - Documentation';
      case '/model-ops':
        return 'Algo Trader - Model Ops';
      case '/news-workbench':
        return 'Algo Trader - News Workbench';
      case '/news-llm-trade':
      case '/news-llm-trade/config':
        return 'Algo Trader - News LLM Trade';
      case '/news-llm-trade/news':
        return 'Algo Trader - News LLM News';
      case '/news-llm-trade/logs':
        return 'Algo Trader - News LLM Logs';
      case '/news-llm-trade/signals':
        return 'Algo Trader - News LLM Signals';
      case '/login':
        return 'Algo Trader - Login';
      case '/onboarding':
        return 'Algo Trader - Onboarding';
      default:
        return 'Algo Trader';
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
