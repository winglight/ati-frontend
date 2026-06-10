import { NavLink } from 'react-router-dom';
import clsx from 'clsx';
import { useMemo } from 'react';
import { useTranslation } from '@i18n';
import { useAppSelector } from '@store/hooks';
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
      { label: 'Strategy Studio', to: '/strategy-studio' },
      { label: 'SPEC Runtime', to: '/spec-runtime' },
      { label: 'Reports', to: '/reports' },
      { label: 'Agents', to: '/agents' }
    ]
  },
  {
    title: '数据与监控',
    links: [
      { label: '风险规则', to: '/risk-rules' },
      { label: 'Exit & Simulation', to: '/exit-engine' },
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
  const { i18n } = useTranslation();
  const isEnglish = i18n.language === 'en';
  const allowedServiceList = useAppSelector((state) => state.license.snapshot?.allowed_services);
  const allowedServices = useMemo(() => new Set(allowedServiceList ?? []), [allowedServiceList]);
  const groups = useMemo(
    () =>
      (variant === 'left' ? LEFT_NAV : RIGHT_NAV).map((group) => ({
        ...group,
        links: group.links.filter((link) => {
          if (link.to === '/strategy-studio') {
            return allowedServices.has('strategy_studio');
          }
          if (link.to === '/agents') {
            return allowedServices.has('agents');
          }
          if (link.to === '/audit') {
            return allowedServices.has('audit');
          }
          if (link.to === '/model-ops' || link.to === '/news-workbench' || link.to === '/news-llm-trade/config') {
            return false;
          }
          return true;
        })
      })),
    [allowedServices, variant]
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
            {group.links.map((link) => (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  className={({ isActive }) =>
                    clsx(styles.link, isActive && styles.active)
                  }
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
                                  : link.to === '/strategy-studio'
                                    ? 'Strategy Studio'
                                    : link.to === '/spec-runtime'
                                      ? 'SPEC Runtime'
                                    : link.to === '/reports'
                                      ? 'Reports'
                                    : link.to === '/agents'
                                      ? 'Agents'
                                    : link.to === '/risk-rules'
                                      ? 'Risk Rules'
                                      : link.to === '/exit-engine'
                                        ? 'Exit & Simulation'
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
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

export default SideNavigation;
