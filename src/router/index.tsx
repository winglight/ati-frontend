import EulaConsent from '@components/auth/EulaConsent';
import { SessionRecoveryScreen } from '@components/auth/SessionRecovery';
import { lazy } from 'react';
import { useRoutes, RouteObject, Navigate, Outlet, useLocation } from 'react-router-dom';
import RouteError from '@components/layout/RouteError';
import { useAppSelector } from '@store/hooks';
import { isAnonymousAccessAllowed, resolvePublicAccessToken } from '@store/publicSession';
import LoadingIndicator from '@components/layout/LoadingIndicator';

const StrategiesPage = lazy(() => import('@features/workbench/StrategiesPage'));
const ScreenersPage = lazy(() => import('@features/workbench/ScreenersPage'));
const DashboardPage = lazy(() => import('@pages/DashboardPage'));
const LoginPage = lazy(() => import('@pages/LoginPage'));
const OnboardingPage = lazy(() => import('@pages/OnboardingPage'));
const OrdersPage = lazy(() => import('@pages/OrdersPage'));
const RiskRulesPage = lazy(() => import('@pages/RiskRulesPage'));
const ExitEnginePage = lazy(() => import('@pages/ExitEnginePage'));
const SettingsPage = lazy(() => import('@pages/SettingsPage'));
const LogsPage = lazy(() => import('@pages/LogsPage'));
const DocumentationPage = lazy(() => import('@pages/DocumentationPage'));
const PnLCalendarPage = lazy(() => import('@pages/pnl-calendar'));
const AuditPage = lazy(() => import('@pages/AuditPage'));


const SpecRuntimePage = lazy(() => import('@pages/SpecRuntimePage'));
const SpecReportsPage = lazy(() => import('@pages/SpecReportsPage'));
const MobileCopilotPage = lazy(() => import('@features/copilot/MobileCopilotPage'));
const SharedAiSettingsPage = lazy(() => import('@pages/SharedAiSettingsPage'));
const MobileMonitorPage = lazy(() => import('@pages/MobileMonitorPage'));

const enableTestRoutes = import.meta.env.DEV || import.meta.env.VITE_ENABLE_TEST_ROUTES === 'true';

const testRoutes: RouteObject[] = [];

if (enableTestRoutes) {


  const IndicatorChartE2EPage = lazy(() => import('@pages/__tests__/IndicatorChartE2EPage'));
  testRoutes.push({
    path: '/__test__/indicator-chart',
    element: <IndicatorChartE2EPage />,
    errorElement: <RouteError />
  });
  const MarketMonitorLayoutE2EPage = lazy(() => import('@pages/__tests__/MarketMonitorLayoutE2EPage'));
  testRoutes.push({
    path: '/__test__/market-monitor-layout',
    element: <MarketMonitorLayoutE2EPage />,
    errorElement: <RouteError />
  });
}

function RequireAuthLayout() {
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const consentStatus = useAppSelector((state) => state.auth.consentStatus);
  const allowAnonymous = isAnonymousAccessAllowed();
  const isAuthenticated = allowAnonymous || (authStatus === 'authenticated' && Boolean(authToken));

  if (authStatus === 'unavailable') return <SessionRecoveryScreen />;
  if (authStatus === 'loading') {
    return <LoadingIndicator message="正在检查登录状态..." />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (!allowAnonymous && consentStatus !== 'accepted') return <EulaConsent />;

  return <Outlet />;
}

function RequireOnboardingAuth() {
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const consentStatus = useAppSelector((state) => state.auth.consentStatus);
  const hasLocalAccountSession =
    authStatus === 'authenticated'
    && Boolean(authToken)
    && authToken !== resolvePublicAccessToken();

  if (authStatus === 'unavailable') return <SessionRecoveryScreen />;
  if (authStatus === 'loading') {
    return <LoadingIndicator message="正在检查本地登录状态..." />;
  }
  if (!hasLocalAccountSession) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }
  if (consentStatus !== 'accepted') return <EulaConsent />;
  return <OnboardingPage />;
}

const baseRoutes: RouteObject[] = [
  {path:'/m/copilot',element:<MobileCopilotPage/>,errorElement:<RouteError/>},
  {path:'/m/ai-settings',element:<SharedAiSettingsPage/>,errorElement:<RouteError/>},
  {path: '/strategies', element: <StrategiesPage />, errorElement: <RouteError />},
  {path: '/screeners', element: <ScreenersPage />, errorElement: <RouteError />},
  {
    path: '/',
    element: <DashboardPage />,
    errorElement: <RouteError />
  },
  {
    path: '/orders',
    element: <OrdersPage />,
    errorElement: <RouteError />
  },
  {
    path: '/mobile',
    element: <MobileMonitorPage />,
    errorElement: <RouteError />
  },
  {
    path: '/risk-rules',
    element: <RiskRulesPage />,
    errorElement: <RouteError />
  },
  {
    path: '/exit-engine',
    element: <ExitEnginePage />,
    errorElement: <RouteError />
  },


  {
    path: '/spec-runtime',
    element: <SpecRuntimePage />,
    errorElement: <RouteError />
  },
  {
    path: '/reports',
    element: <SpecReportsPage />,
    errorElement: <RouteError />
  },
  {
    path: '/settings',
    element: <SettingsPage />,
    errorElement: <RouteError />
  },
  {
    path: '/logs',
    element: <LogsPage />,
    errorElement: <RouteError />
  },
  {
    path: '/pnl-calendar',
    element: <PnLCalendarPage />,
    errorElement: <RouteError />
  },
  {
    path: '/audit',
    element: (
      <AuditPage />
    ),
    errorElement: <RouteError />
  },
  {
    path: '/docs',
    element: <DocumentationPage />,
    errorElement: <RouteError />
  }

];

const routes: RouteObject[] = [
  {
    path: '/login',
    element: <LoginPage />,
    errorElement: <RouteError />
  },
  {
    path: '/onboarding',
    element: <RequireOnboardingAuth />,
    errorElement: <RouteError />
  },
  ...testRoutes,
  {
    element: <RequireAuthLayout />,
    children: baseRoutes
  },
  {
    path: '*',
    element: <RouteError status={404} />
  }
];

export const appRoutes = routes;

export function useAppRoutes() {
  return useRoutes(routes);
}

export default useAppRoutes;
