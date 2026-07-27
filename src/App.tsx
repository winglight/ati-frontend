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
        return 'ALGO Trader - Dashboard';
      case '/orders':
        return 'ALGO Trader - Orders';
      case '/mobile':
        return 'ALGO Trader - Mobile Monitor';
      case '/strategies':
        return 'ALGO Trader - Strategies';
      case '/risk-rules':
        return 'ALGO Trader - Risk Rules';
      case '/exit-engine':
        return 'ALGO Trader - Exit Engine';
      case '/simulation':
        return 'ALGO Trader - Simulation Console';
      case '/pnl-calendar':
        return 'ALGO Trader - PnL Calendar';
      case '/audit':
        return 'ALGO Trader - Audit';
      case '/settings':
        return 'ALGO Trader - Settings';
      case '/logs':
        return 'ALGO Trader - Logs';
      case '/docs':
        return 'ALGO Trader - Documentation';
      case '/model-ops':
        return 'ALGO Trader - Model Ops';
      case '/news-workbench':
        return 'ALGO Trader - News Workbench';
      case '/news-llm-trade':
      case '/news-llm-trade/config':
        return 'ALGO Trader - News LLM Trade';
      case '/news-llm-trade/news':
        return 'ALGO Trader - News LLM News';
      case '/news-llm-trade/logs':
        return 'ALGO Trader - News LLM Logs';
      case '/news-llm-trade/signals':
        return 'ALGO Trader - News LLM Signals';
      case '/login':
        return 'ALGO Trader - Login';
      case '/onboarding':
        return 'ALGO Trader - Onboarding';
      default:
        return 'ALGO Trader';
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
