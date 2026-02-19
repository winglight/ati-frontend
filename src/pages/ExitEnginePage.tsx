import { FormEvent, useEffect, useMemo, useState } from 'react';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import { useAppSelector } from '@store/hooks';
import {
  fetchExitEngineSummary,
  saveExitSettings,
  type ExitEngineSummaryResponse,
  type ExitSymbolSummaryItem
} from '@services/riskApi';
import styles from './ExitEnginePage.module.css';

const DEFAULT_SUMMARY: ExitEngineSummaryResponse = {
  items: [],
  logs: [],
  orders: [],
  intents: [],
  timestamp: null
};

function toNumberOrNull(value: string): number | null {
  const text = value.trim();
  if (!text) {
    return null;
  }
  const numeric = Number(text);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  return numeric;
}

function ExitEnginePage() {
  const token = useAppSelector((state) => state.auth.token);
  const [summary, setSummary] = useState<ExitEngineSummaryResponse>(DEFAULT_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    symbol: '',
    enabled: true,
    stopLossPrice: '',
    takeProfitPrice: '',
    stopLossOffset: '',
    takeProfitOffset: ''
  });

  const aggregate = useMemo(() => {
    return summary.items.reduce(
      (acc, item) => {
        acc.strategySignals += item.stats.strategy_signals_processed ?? 0;
        acc.exitUpdates += item.stats.exit_price_updates ?? 0;
        acc.triggeredOrders += item.stats.triggered_orders ?? 0;
        acc.interceptedOrders += item.stats.intercepted_orders ?? 0;
        acc.blockedOrders += item.stats.blocked_orders ?? 0;
        return acc;
      },
      {
        strategySignals: 0,
        exitUpdates: 0,
        triggeredOrders: 0,
        interceptedOrders: 0,
        blockedOrders: 0
      }
    );
  }, [summary.items]);

  const refresh = async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchExitEngineSummary(token, { limit: 200 });
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 Exit Engine 数据失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      return;
    }
    const symbol = form.symbol.trim().toUpperCase();
    if (!symbol) {
      setError('请填写资产代码');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveExitSettings(token, {
        symbol,
        enabled: form.enabled,
        stop_loss_price: toNumberOrNull(form.stopLossPrice),
        take_profit_price: toNumberOrNull(form.takeProfitPrice),
        stop_loss_offset: toNumberOrNull(form.stopLossOffset),
        take_profit_offset: toNumberOrNull(form.takeProfitOffset),
        rule_type: 'strategy_exit'
      });
      setForm((prev) => ({ ...prev, symbol }));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存退出设置失败');
    } finally {
      setSaving(false);
    }
  };

  if (!token) {
    return <RouteError status={401} message="缺少登录状态" />;
  }

  if (loading) {
    return <LoadingIndicator message="正在加载 Exit Engine 状态..." />;
  }

  if (error && summary.items.length === 0) {
    return <RouteError status={500} message={error} />;
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Exit Engine 方案A"
        description="按资产维护 SL/TP，并实时查看退出引擎状态、统计与日志。"
        actions={[{ label: '刷新', variant: 'outline', onClick: () => void refresh() }]}
      />

      <div className={styles.cards}>
        <article className={styles.card}>
          <h3>策略信号处理</h3>
          <strong>{aggregate.strategySignals}</strong>
        </article>
        <article className={styles.card}>
          <h3>退出价格更新</h3>
          <strong>{aggregate.exitUpdates}</strong>
        </article>
        <article className={styles.card}>
          <h3>触发订单</h3>
          <strong>{aggregate.triggeredOrders}</strong>
        </article>
        <article className={styles.card}>
          <h3>拦截订单</h3>
          <strong>{aggregate.interceptedOrders}</strong>
        </article>
        <article className={styles.card}>
          <h3>阻断订单</h3>
          <strong>{aggregate.blockedOrders}</strong>
        </article>
      </div>

      <section className={styles.panel}>
        <h3>资产退出设置</h3>
        <form className={styles.form} onSubmit={onSubmit}>
          <input
            placeholder="Symbol (如 MES)"
            value={form.symbol}
            onChange={(event) => setForm((prev) => ({ ...prev, symbol: event.target.value }))}
          />
          <input
            placeholder="SL Price"
            value={form.stopLossPrice}
            onChange={(event) => setForm((prev) => ({ ...prev, stopLossPrice: event.target.value }))}
          />
          <input
            placeholder="TP Price"
            value={form.takeProfitPrice}
            onChange={(event) => setForm((prev) => ({ ...prev, takeProfitPrice: event.target.value }))}
          />
          <input
            placeholder="SL Offset"
            value={form.stopLossOffset}
            onChange={(event) => setForm((prev) => ({ ...prev, stopLossOffset: event.target.value }))}
          />
          <input
            placeholder="TP Offset"
            value={form.takeProfitOffset}
            onChange={(event) => setForm((prev) => ({ ...prev, takeProfitOffset: event.target.value }))}
          />
          <label className={styles.checkbox}>
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(event) => setForm((prev) => ({ ...prev, enabled: event.target.checked }))}
            />
            启用
          </label>
          <button type="submit" disabled={saving}>
            {saving ? '保存中...' : '保存设置'}
          </button>
        </form>
        {error ? <p className={styles.error}>{error}</p> : null}
      </section>

      <section className={styles.panel}>
        <h3>资产运行状态</h3>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Symbol</th>
              <th>SL/TP</th>
              <th>持仓</th>
              <th>目标仓位</th>
              <th>最新价</th>
              <th>信号</th>
              <th>更新</th>
              <th>触发</th>
              <th>拦截</th>
            </tr>
          </thead>
          <tbody>
            {summary.items.map((item: ExitSymbolSummaryItem) => (
              <tr key={item.symbol}>
                <td>{item.symbol}</td>
                <td>
                  SL:{' '}
                  {item.settings.stop_loss_price ?? item.settings.stop_loss_offset ?? '-'} / TP:{' '}
                  {item.settings.take_profit_price ?? item.settings.take_profit_offset ?? '-'}
                </td>
                <td>{item.runtime.position_qty ?? 0}</td>
                <td>{item.runtime.aggregated_target_position ?? '-'}</td>
                <td>{item.runtime.market_price ?? '-'}</td>
                <td>{item.stats.strategy_signals_processed ?? 0}</td>
                <td>{item.stats.exit_price_updates ?? 0}</td>
                <td>{item.stats.triggered_orders ?? 0}</td>
                <td>{item.stats.intercepted_orders ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={styles.panel}>
        <h3>风险/退出日志</h3>
        <ul className={styles.logs}>
          {summary.logs.slice(0, 60).map((item, index) => (
            <li key={`${item.timestamp}-${index}`}>
              <span>{item.timestamp}</span>
              <span>{item.symbol ?? '-'}</span>
              <span>{item.event}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.panel}>
        <h3>平仓订单</h3>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>时间</th>
              <th>Symbol</th>
              <th>动作</th>
              <th>方向</th>
              <th>数量</th>
              <th>订单ID</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {summary.orders.slice(0, 60).map((item, index) => (
              <tr key={`${item.timestamp}-${index}`}>
                <td>{item.timestamp}</td>
                <td>{item.symbol ?? '-'}</td>
                <td>{item.action ?? '-'}</td>
                <td>{item.side ?? '-'}</td>
                <td>{item.quantity ?? '-'}</td>
                <td>{item.order_id ?? '-'}</td>
                <td>{item.status ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export default ExitEnginePage;
