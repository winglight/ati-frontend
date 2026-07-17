import { NavLink } from 'react-router-dom';
import clsx from 'clsx';
import styles from './NewsLlmTrade.module.css';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

const navItems = [
  { label: l('Configuration', '配置中心'), to: '/news-llm-trade/config' },
  { label: l('News Feed', '订阅新闻'), to: '/news-llm-trade/news' },
  { label: l('LLM Call Logs', 'LLM 调用日志'), to: '/news-llm-trade/logs' },
  { label: l('Trade Signals', '交易信号'), to: '/news-llm-trade/signals' }
];

function NewsLlmTradeNav() {
  useTranslation();
  return (
    <nav className={styles.navBar}>
      {navItems.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          className={({ isActive }) => clsx(styles.navLink, isActive && styles.navLinkActive)}
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

export default NewsLlmTradeNav;
