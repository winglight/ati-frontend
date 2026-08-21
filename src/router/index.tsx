import { lazy, useEffect, type ReactElement } from 'react';
import { useRoutes, RouteObject, Navigate, Outlet, useLocation } from 'react-router-dom';
import RouteError from '@components/layout/RouteError';
import { useAppSelector } from '@store/hooks';
import { isAnonymousAccessAllowed, resolvePublicAccessToken } from '@store/publicSession';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import { isCloudAdminRuntimeLease } from '@services/licenseApi';
import { requestMembershipPurchase } from '@services/membershipPurchase';

const DashboardPage = lazy(() => import('@pages/DashboardPage'));
const LoginPage = lazy(() => import('@pages/LoginPage'));
const OnboardingPage = lazy(() => import('@pages/OnboardingPage'));
const OrdersPage = lazy(() => import('@pages/OrdersPage'));
const RiskRulesPage = lazy(() => import('@pages/RiskRulesPage'));
const ExitEnginePage = lazy(() => import('@pages/ExitEnginePage'));
const ExitSimulationConsolePage = lazy(() => import('@pages/ExitSimulationConsolePage'));
const StrategiesPage = lazy(() => import('@pages/StrategiesPage'));
const SettingsPage = lazy(() => import('@pages/SettingsPage'));
const LogsPage = lazy(() => import('@pages/LogsPage'));
const DocumentationPage = lazy(() => import('@pages/DocumentationPage'));
const PnLCalendarPage = lazy(() => import('@pages/pnl-calendar'));
const AuditPage = lazy(() => import('@pages/AuditPage'));
const ModelOpsWorkbenchPage = lazy(() => import('@pages/ModelOpsWorkbench'));
const NewsWorkbenchPage = lazy(() => import('@pages/NewsWorkbench'));
const NewsLlmTradeConfigPage = lazy(() => import('@pages/NewsLlmTrade/ConfigPage'));
const NewsLlmTradeNewsPage = lazy(() => import('@pages/NewsLlmTrade/NewsListPage'));
const NewsLlmTradeLogsPage = lazy(() => import('@pages/NewsLlmTrade/LlmLogsPage'));
const NewsLlmTradeSignalsPage = lazy(() => import('@pages/NewsLlmTrade/TradeSignalsPage'));
const SpecRuntimePage = lazy(() => import('@pages/SpecRuntimePage'));
const SpecReportsPage = lazy(() => import('@pages/SpecReportsPage'));
const MobileMonitorPage = lazy(() => import('@pages/MobileMonitorPage'));

const enableTestRoutes = import.meta.env.DEV || import.meta.env.VITE_ENABLE_TEST_ROUTES === 'true';

const testRoutes: RouteObject[] = [];

if (enableTestRoutes) {
  const StrategyDetailE2EPage = lazy(() => import('@pages/__tests__/StrategyDetailE2EPage'));
  testRoutes.push({
    path: '/__test__/strategy-detail',
    element: <StrategyDetailE2EPage />,
    errorElement: <RouteError />
  });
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
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const licenseStatus = useAppSelector((state) => state.license.status);
  const licenseError = useAppSelector((state) => state.license.error);
  const allowAnonymous = isAnonymousAccessAllowed();
  const isAuthenticated = allowAnonymous || (authStatus === 'authenticated' && Boolean(authToken));
  const activationRequired = Boolean(licenseSnapshot?.activation_required);

  if (authStatus === 'loading') {
    return <LoadingIndicator message="正在检查登录状态..." />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (licenseStatus !== 'succeeded' || !licenseSnapshot) {
    return <LoadingIndicator message={licenseError || '正在检查会员与本地授权状态...'} />;
  }

  if (activationRequired) {
    return <Navigate to="/onboarding" replace />;
  }

  return <Outlet />;
}

function RequireOnboardingAuth() {
  const location = useLocation();
  const authStatus = useAppSelector((state) => state.auth.status);
  const authToken = useAppSelector((state) => state.auth.token);
  const hasLocalAccountSession =
    authStatus === 'authenticated'
    && Boolean(authToken)
    && authToken !== resolvePublicAccessToken();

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
  return <OnboardingPage />;
}

function FeatureGate({
  service,
  entitlement,
  children
}: {
  service?: 'audit' | 'simulation' | 'strategy_spec';
  entitlement?: string;
  children: ReactElement;
}) {
  const snapshot = useAppSelector((state) => state.license.snapshot);
  const licenseStatus = useAppSelector((state) => state.license.status);
  if (licenseStatus !== 'succeeded' || !snapshot) {
    return <LoadingIndicator message="正在确认最新会员与功能授权..." />;
  }
  if (snapshot?.activation_required) {
    return <Navigate to="/onboarding" replace />;
  }
  const isCloudAdmin = isCloudAdminRuntimeLease(snapshot?.runtime_lease);
  if (service && snapshot && !new Set(snapshot.allowed_services ?? []).has(service)) {
    return <SubscriptionRequiredRedirect feature={service === 'simulation' ? 'Runtime simulation' : service === 'audit' ? 'Audit analysis' : 'Strategy reports'} />;
  }
  if (!isCloudAdmin && entitlement && snapshot?.runtime_lease?.entitlements?.[entitlement] !== true) {
    const feature = entitlement === 'local_trading.pnl_calendar.enabled'
      ? 'PnL Calendar'
      : entitlement === 'local_trading.reports.enabled'
        ? 'Strategy reports'
        : entitlement === 'local_trading.audit.enabled'
          ? 'Audit analysis'
          : entitlement === 'local_trading.spec_runtime.enabled'
            ? 'SPEC Runtime'
            : entitlement === 'local_trading.logs.enabled'
              ? 'Logs'
              : entitlement === 'local_trading.exit_rules.enabled'
                ? 'Exit Engine'
                : 'Runtime simulation';
    const requiredPlan = entitlement === 'local_trading.logs.enabled'
      || entitlement === 'local_trading.exit_rules.enabled'
      ? 'research'
      : 'pro';
    return <SubscriptionRequiredRedirect feature={feature} requiredPlan={requiredPlan} />;
  }
  return children;
}

function SubscriptionRequiredRedirect({
  feature,
  requiredPlan = 'pro'
}: {
  feature: string;
  requiredPlan?: 'research' | 'pro';
}) {
  useEffect(() => {
    requestMembershipPurchase({
      reason: 'capability_required',
      feature,
      requiredPlan,
      message: `${feature} requires ${requiredPlan === 'pro' ? 'ATI Pro' : 'ATI Research'} or a higher membership.`,
      returnOnCancel: true
    });
  }, [feature, requiredPlan]);
  return <LoadingIndicator message="等待确认是否打开 Studio 会员中心…" />;
}

const baseRoutes: RouteObject[] = [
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
    element: <FeatureGate entitlement="local_trading.exit_rules.enabled"><ExitEnginePage /></FeatureGate>,
    errorElement: <RouteError />
  },
  {
    path: '/simulation',
    element: <FeatureGate service="simulation" entitlement="local_trading.simulation.enabled"><ExitSimulationConsolePage /></FeatureGate>,
    errorElement: <RouteError />
  },
  {
    path: '/strategies',
    element: <StrategiesPage />,
    errorElement: <RouteError />
  },
  {
    path: '/model-ops',
    element: <ModelOpsWorkbenchPage />,
    errorElement: <RouteError />
  },
  {
    path: '/news-workbench',
    element: <NewsWorkbenchPage />,
    errorElement: <RouteError />
  },
  {
    path: '/news-llm-trade',
    element: <Navigate to="/news-llm-trade/config" replace />,
    errorElement: <RouteError />
  },
  {
    path: '/news-llm-trade/config',
    element: <NewsLlmTradeConfigPage />,
    errorElement: <RouteError />
  },
  {
    path: '/news-llm-trade/news',
    element: <NewsLlmTradeNewsPage />,
    errorElement: <RouteError />
  },
  {
    path: '/news-llm-trade/logs',
    element: <NewsLlmTradeLogsPage />,
    errorElement: <RouteError />
  },
  {
    path: '/news-llm-trade/signals',
    element: <NewsLlmTradeSignalsPage />,
    errorElement: <RouteError />
  },
  {
    path: '/spec-runtime',
    element: <FeatureGate service="strategy_spec" entitlement="local_trading.spec_runtime.enabled"><SpecRuntimePage /></FeatureGate>,
    errorElement: <RouteError />
  },
  {
    path: '/reports',
    element: <FeatureGate service="strategy_spec" entitlement="local_trading.reports.enabled"><SpecReportsPage /></FeatureGate>,
    errorElement: <RouteError />
  },
  {
    path: '/settings',
    element: <SettingsPage />,
    errorElement: <RouteError />
  },
  {
    path: '/logs',
    element: <FeatureGate entitlement="local_trading.logs.enabled"><LogsPage /></FeatureGate>,
    errorElement: <RouteError />
  },
  {
    path: '/pnl-calendar',
    element: <FeatureGate entitlement="local_trading.pnl_calendar.enabled"><PnLCalendarPage /></FeatureGate>,
    errorElement: <RouteError />
  },
  {
    path: '/audit',
    element: (
      <FeatureGate service="audit" entitlement="local_trading.audit.enabled">
        <AuditPage />
      </FeatureGate>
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
