import { Link, NavLink } from 'react-router-dom';
import { wt, useWorkbenchLocale } from '@i18n/workbench';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import NavigationHint from './NavigationHint';
import ThemeMenu from './ThemeMenu';
import styles from './AppShell.module.css';

const navigation = [
  ['/', '工作台', 'desk', '打开交易工作台，查看图表、持仓和策略状态。'],
  ['/strategies', '策略管理', 'strategies', '查看和管理已部署的交易策略。'],
  ['/orders', '交易', 'orders', '查看订单、成交记录和交易状态。'],
  ['/screeners', '筛选器', 'screeners', '管理筛选条件并查看候选标的。'],
  ['/pnl-calendar', '复盘', 'calendar', '按日查看盈亏并记录交易复盘。'],
  ['/reports', '报表', 'reports', '查看账户、组合与策略的表现报表。'],
  ['/audit', '审计', 'risk', '查看系统异常和审计事件。'],
  ['/settings', '设置', 'settings', '打开交易系统设置，包括风控和退出规则。']
] as const;

export default function NavigationRail({ pathname, screenersVisible }: { pathname: string; screenersVisible: boolean }) {
  useWorkbenchLocale();
  const navigationGroup = ['/risk-rules', '/exit-engine'].includes(pathname) ? '/settings' : null;
  const navClass = (active: boolean) => `${styles.navItem} ${active ? styles.navActive : ''}`;

  return (
    <nav className={styles.navigation} aria-label={wt('全局导航')}>
      <NavigationHint text={wt('返回交易工作台首页。')}>
        <Link className={styles.railBrand} to="/" aria-label={wt('ATI交易系统工作台')}>
          <img className={styles.railLogo} src="/brand/ATI_primary_horizontal_mono_white.svg" alt="" />
        </Link>
      </NavigationHint>
      <div className={styles.primaryNav}>
        {navigation.filter(([path]) => path !== '/screeners' || screenersVisible).map(([path, label, icon, hint]) => (
          <NavigationHint key={path} text={wt(hint)}>
            <NavLink end={path === '/'} to={path} aria-label={wt(label)}
              className={({ isActive }) => navClass(isActive || navigationGroup === path)}>
              <WorkspaceIcon name={icon} size={19} />
            </NavLink>
          </NavigationHint>
        ))}
      </div>
      <div className={styles.railUtilities}>
        <NavigationHint text={wt('切换到适合手机使用的交易工作台。')}>
          <Link className={styles.navItem} to="/mobile" aria-label={wt('移动版')}><WorkspaceIcon name="mobile" size={19} /></Link>
        </NavigationHint>
        <NavigationHint text={wt('打开使用指南和帮助文档。')}>
          <NavLink className={({ isActive }) => navClass(isActive)} to="/docs" aria-label={wt('帮助')}><WorkspaceIcon name="help" size={19} /></NavLink>
        </NavigationHint>
        <ThemeMenu />
      </div>
    </nav>
  );
}
