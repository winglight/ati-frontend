import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import Modal from '@components/modals/Modal';
import { resolveRequestUrl } from '@services/config';
import { today } from './PeriodNavigator';
import styles from './Reports.module.css';

type Environment = 'PAPER' | 'LIVE';
type PortfolioDay = {
  day: string;
  trading: { known_net: string; net: string | null };
  operating_cost: string | null;
  after_all_costs: string | null;
};
type PortfolioReport = {
  revision: number;
  planned_days: number;
  incomplete_days: number;
  missing_operating_cost_days: number;
  known_net: string;
  average_net: string | null;
  average_after_all_costs: string | null;
  meets_target: boolean | null;
  days: PortfolioDay[];
};
type Result = { status: 'SCOPE_REQUIRED' | 'PENDING' | 'READY'; report: PortfolioReport | null };

function lastClosedMonth() {
  const [year, month] = today().split('-').map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

export default function PortfolioMonthly({ token, initialEnvironment = 'PAPER', onClose }: {
  token: string;
  initialEnvironment?: Environment;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState(lastClosedMonth);
  const [environment, setEnvironment] = useState(initialEnvironment);
  const [query, setQuery] = useState(() => ({ month, environment }));
  const [response, setResponse] = useState<{ query: typeof query; token: string; result?: Result; error?: true }>();

  useEffect(() => {
    const controller = new AbortController();
    const path = `/api/portfolio/monthly/${query.month}-01/${query.environment}`;
    void fetch(resolveRequestUrl(path), {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }).then(async res => {
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) throw new Error();
      const result: Result = await res.json();
      if (!controller.signal.aborted) setResponse({ query, token, result });
    }).catch(() => {
      if (!controller.signal.aborted) setResponse({ query, token, error: true });
    });
    return () => controller.abort();
  }, [query, token]);

  const current = response?.query === query && response.token === token ? response : undefined;
  const result = current?.result;
  const report = result?.report;
  const labels = {
    known: t('reports.portfolio.known', '已知交易净额'),
    daily: t('reports.portfolio.daily', '日均交易净额'),
    costs: t('reports.portfolio.costs', '经营费用'),
    afterCosts: t('reports.portfolio.afterCosts', '全成本 PnL'),
    unknown: t('reports.portfolio.unknown', '待定'),
  };
  const format = new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'currency', currency: 'USD' });
  const money = (value: string | null) => value === null ? labels.unknown : format.format(Number(value));

  return <Modal open size="lg" title={t('reports.portfolio.title', '组合月报')} onClose={onClose}>
    <form className={`${styles.form} ${styles.portfolioFilters}`} onSubmit={event => {
      event.preventDefault();
      setQuery({ month, environment });
    }}>
      <label>{t('reports.portfolio.month', '报告月份')}
        <input type="month" value={month} required onChange={event => setMonth(event.target.value)}/>
      </label>
      <label>{t('reports.portfolio.environment', '报告账户环境')}
        <select value={environment} onChange={event => setEnvironment(event.target.value === 'LIVE' ? 'LIVE' : 'PAPER')}>
          <option value="PAPER">{t('reports.portfolio.paper', '模拟盘')}</option>
          <option value="LIVE">{t('reports.portfolio.live', '实盘')}</option>
        </select>
      </label>
      <button type="submit" disabled={!month}>{t('reports.portfolio.read', '读取月报')}</button>
    </form>
    {!current && <p role="status">{t('reports.portfolio.loading', '正在读取组合月报…')}</p>}
    {current?.error && <p role="alert">{t('reports.portfolio.error', '组合月报读取失败，请重试。')}</p>}
    {result?.status === 'SCOPE_REQUIRED' && <p role="status">{t('reports.portfolio.scopeRequired', '该月份尚未冻结账户、策略版本和交易日范围。')}</p>}
    {result?.status === 'PENDING' && <p role="status">{t('reports.portfolio.pending', '范围已冻结，等待月度任务生成报告。')}</p>}
    {report && <>
      <p role="status">{t('reports.portfolio.coverage', '修订 {{revision}} · 计划 {{days}} 日 · 交易证据不足 {{trading}} 日 · 经营成本缺失 {{costs}} 日', {
        revision: report.revision, days: report.planned_days, trading: report.incomplete_days, costs: report.missing_operating_cost_days,
      })}</p>
      <div className={styles.metrics}>
        <div className={styles.metric}><span>{labels.known}</span><strong>{money(report.known_net)}</strong></div>
        <div className={styles.metric}><span>{labels.daily}</span><strong>{money(report.average_net)}</strong></div>
        <div className={styles.metric}><span>{t('reports.portfolio.averageAfterCosts', '全成本日均 PnL')}</span><strong>{money(report.average_after_all_costs)}</strong></div>
        <div className={styles.metric}><span>{t('reports.portfolio.target', '日均交易净额目标 $200')}</span>
          <strong>{report.meets_target === null ? labels.unknown : report.meets_target ? t('reports.portfolio.met', '达到') : t('reports.portfolio.below', '低于目标')}</strong>
        </div>
      </div>
      <div className={styles.tablePanel}><table className={styles.table} aria-label={t('reports.portfolio.sessions', '逐日损益')}>
        <thead><tr><th>{t('reports.portfolio.day', '交易日')}</th><th>{t('reports.portfolio.net', '交易净额')}</th><th>{labels.costs}</th><th>{labels.afterCosts}</th></tr></thead>
        <tbody>{report.days.map(row => <tr key={row.day}>
          <td>{row.day}</td>
          <td>{money(row.trading.net)}{row.trading.net === null && <small>{labels.known} {money(row.trading.known_net)}</small>}</td>
          <td>{money(row.operating_cost)}</td><td>{money(row.after_all_costs)}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </Modal>;
}
