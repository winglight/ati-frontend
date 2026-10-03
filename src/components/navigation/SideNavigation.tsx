import { NavLink } from 'react-router-dom';
import clsx from 'clsx';
import { useMemo } from 'react';
import { useTranslation } from '@i18n';
import { useAppSelector } from '@store/hooks';
import { isCloudAdminRuntimeLease } from '@services/licenseApi';
import { requestMembershipPurchase } from '@services/membershipPurchase';
import styles from './SideNavigation.module.css';

interface SideNavigationProps {
  variant: 'left' | 'right';
}

interface NavGroup {
  title: string;
  links: Array<{
    label: string;
    to: string;
    description?: string;
  }>;
}

const lockedEntitlementByPath: Record<string, string> = {
  '/reports': 'local_trading.reports.enabled',
  '/pnl-calendar': 'local_trading.pnl_calendar.enabled',
  '/audit': 'local_trading.audit.enabled',
  '/spec-runtime': 'local_trading.spec_runtime.enabled',
  '/logs': 'local_trading.logs.enabled',
  '/exit-engine': 'local_trading.exit_rules.enabled'
};

const upgradeFeatureByPath: Record<string, string> = {
  '/reports': 'Strategy reports',
  '/pnl-calendar': 'PnL Calendar',
  '/audit': 'Audit analysis',
  '/spec-runtime': 'SPEC Runtime',
  '/logs': 'Logs',
  '/exit-engine': 'Exit Engine'
};

const upgradePlanByPath: Record<string, 'research' | 'pro'> = {
  '/exit-engine': 'research',
  '/logs': 'research'
};

const LEFT_NAV: NavGroup[] = [
  {
    title: '概览',
    links: [
      { label: '仪表盘', to: '/' },
      { label: '订单管理', to: '/orders' },
      { label: '策略中心', to: '/strategies' },
      { label: '预测模型工作台', to: '/model-ops' },
      { label: '新闻情绪工作台', to: '/news-workbench' },
      { label: 'News LLM Trade', to: '/news-llm-trade/config' },
      { label: 'SPEC Runtime', to: '/spec-runtime' },
      { label: '报告', to: '/reports' }
    ]
  },
  {
    title: '数据与监控',
    links: [
      { label: '风险规则', to: '/risk-rules' },
      { label: '退出引擎', to: '/exit-engine' },
      { label: 'PnL 日历', to: '/pnl-calendar' },
      { label: '审计分析', to: '/audit' },
      { label: '系统日志', to: '/logs' }
    ]
  }
];

const RIGHT_NAV: NavGroup[] = [
  {
    title: '快捷面板',
    links: [
      { label: '配置管理', to: '/settings', description: '主程序配置、通知、风控参数' }
    ]
  },
  {
    title: '帮助',
    links: [
      { label: '文档概览', to: '/docs', description: '跳转到统一文档（预留）' }
    ]
  }
];

function SideNavigation({ variant }: SideNavigationProps) {
  const { t, i18n } = useTranslation();
  const isEnglish = (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en');
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const runtimeEntitlements = licenseSnapshot?.runtime_lease?.entitlements ?? {};
  const isCloudAdmin = isCloudAdminRuntimeLease(licenseSnapshot?.runtime_lease);
  const groups = useMemo(
    () =>
      (variant === 'left' ? LEFT_NAV : RIGHT_NAV).map((group) => ({
        ...group,
        links: group.links.filter((link) => {
          if (link.to === '/model-ops' || link.to === '/news-workbench' || link.to === '/news-llm-trade/config') {
            return false;
          }
          return true;
        })
      })),
    [variant]
  );

  return (
    <nav className={clsx(styles.container, styles[variant])}>
      {groups.map((group) => (
        <section key={group.title} className={styles.group}>
          <h3 className={styles.groupTitle}>
            {isEnglish
              ? group.title === '概览'
                ? 'Overview'
                : group.title === '数据与监控'
                  ? 'Data & Monitoring'
                  : group.title === '快捷面板'
                    ? 'Quick Access'
                    : group.title === '帮助'
                      ? 'Help'
                      : group.title
              : group.title}
          </h3>
          <ul className={styles.linkList}>
            {group.links.map((link) => {
              const entitlement = lockedEntitlementByPath[link.to];
              const locked = Boolean(
                entitlement
                && licenseSnapshot
                && !isCloudAdmin
                && runtimeEntitlements[entitlement] !== true
              );
              const feature = upgradeFeatureByPath[link.to] ?? link.label;
              return (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  className={({ isActive }) =>
                    clsx(styles.link, isActive && !locked && styles.active, locked && styles.locked)
                  }
                  onClick={(event) => {
                    if (!locked) return;
                    event.preventDefault();
                    const requiredPlan = upgradePlanByPath[link.to] ?? 'pro';
                    requestMembershipPurchase({
                      reason: 'capability_required',
                      feature,
                      requiredPlan,
                      message: isEnglish
                        ? `${feature} requires ${requiredPlan === 'pro' ? 'ATI Pro' : 'ATI Research'} or a higher membership.`
                        : `${link.label}需要 ${requiredPlan === 'pro' ? 'ATI Pro' : 'ATI Research'} 或更高等级会员。`
                    });
                  }}
                  title={locked
                    ? isEnglish
                      ? `${feature} requires ${upgradePlanByPath[link.to] === 'research' ? 'ATI Research' : 'ATI Pro'} or higher.`
                      : `${link.label}需要 ${upgradePlanByPath[link.to] === 'research' ? 'ATI Research' : 'ATI Pro'} 或更高等级会员。`
                    : undefined}
                >
                  <span className={styles.linkLabel}>
                    {isEnglish
                      ? link.to === '/'
                        ? 'Dashboard'
                        : link.to === '/orders'
                          ? 'Orders'
                          : link.to === '/strategies'
                            ? 'Strategies'
                            : link.to === '/model-ops'
                              ? 'Model Ops Workbench'
                              : link.to === '/news-workbench'
                                ? 'News Workbench'
                                : link.to === '/news-llm-trade/config'
                                  ? 'News LLM Trade'
                                  : link.to === '/spec-runtime'
                                      ? 'SPEC Runtime'
                                    : link.to === '/reports'
                                      ? 'Reports'
                                    : link.to === '/risk-rules'
                                      ? 'Risk Rules'
                                      : link.to === '/exit-engine'
                                        ? 'Exit Engine'
                                        : link.to === '/pnl-calendar'
                                          ? 'PnL Calendar'
                                          : link.to === '/audit'
                                            ? 'Audit'
                                            : link.to === '/logs'
                                              ? 'Logs'
                                              : link.to === '/settings'
                                                ? 'Settings'
                                                : link.to === '/docs'
                                                  ? 'Documentation'
                                                  : link.label
                      : link.label}
                    {locked ? (
                      <svg className={styles.featureLock} viewBox="0 0 16 16" aria-label={t('topbar.locked.requires_pro')} role="img">
                        <path d="M4.5 7V5.2a3.5 3.5 0 0 1 7 0V7M3.2 7h9.6v7H3.2zM8 10v1.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    ) : null}
                  </span>
                  {link.description ? (
                    <span className={styles.linkDescription}>
                      {isEnglish
                        ? link.description === '主程序配置、通知、风控参数'
                          ? 'Main app config, notifications, and risk parameters'
                          : link.description === '跳转到统一文档（预留）'
                            ? 'Open the unified documentation'
                            : link.description
                        : link.description}
                    </span>
                  ) : null}
                </NavLink>
              </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}

export default SideNavigation;

