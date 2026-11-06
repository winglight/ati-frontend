import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import { listOrders, type OrderListResult } from '@services/ordersApi';
import { subscribeWebSocket } from '@services/websocketHub';
import { formatTimestamp } from '@utils/formatTimestamp';
import { instrumentDisplayLabel, resolveInstrumentTypeHint } from '@utils/instruments';
import styles from './SpecStrategyDetailModal.module.css';

const ORDER_TOPICS = ['orders.status', 'orders.fill'];
const PAGE_SIZE = 10;

type Snapshot = { page: number; orders?: OrderListResult; error?: string };

export default function SpecStrategyWorkingOrders({ token, deploymentId }: { token: string; deploymentId: number }) {
  const { i18n, t } = useTranslation();
  const l = (en: string, zh: string) => (i18n.resolvedLanguage ?? i18n.language).startsWith('en') ? en : zh;
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const result = snapshot?.page === page ? snapshot.orders : null;
  const error = snapshot?.page === page ? snapshot.error : null;

  useEffect(() => {
    let active = true;
    let opened = false;
    let pending = false;
    let needsRead = false;
    let knownOrderIds = new Set<string>();
    const read = async () => {
      if (!active) return;
      if (pending) {
        needsRead = true;
        return;
      }
      pending = true;
      try {
        const orders = await listOrders(token, { scope: 'active', deploymentId, page, pageSize: PAGE_SIZE });
        if (active) {
          knownOrderIds = new Set(orders.items.map((order) => order.id));
          setSnapshot({ page, orders });
        }
      } catch (reason) {
        if (active) setSnapshot({ page, error: reason instanceof Error ? reason.message : String(reason) });
      } finally {
        pending = false;
        if (active && needsRead) {
          needsRead = false;
          void read();
        }
      }
    };
    const socket = subscribeWebSocket({
      name: `spec-active-orders-${deploymentId}`,
      path: '/ws/events',
      tokenProvider: () => token,
      onOpen: () => {
        socket.send({ action: 'subscribe', topics: ORDER_TOPICS });
        if (opened) void read();
        opened = true;
      },
      onMessage: (raw) => {
        let message: { type?: string; event?: string; payload?: Record<string, unknown> };
        try { message = JSON.parse(raw); } catch { return; }
        if (message?.type !== 'event' || !ORDER_TOPICS.includes(message.event ?? '') || !message.payload) return;
        const payload = message.payload;
        const owner = payload.deployment_id ?? payload.deploymentId;
        if (Number(owner) === deploymentId || (owner == null && knownOrderIds.has(String(payload.id ?? payload.order_id)))) {
          void read();
        }
      }
    });
    void read();
    return () => {
      active = false;
      socket.send({ action: 'unsubscribe', topics: ORDER_TOPICS });
      socket.dispose();
    };
  }, [deploymentId, page, retry, token]);

  return <section className={styles.section}>
    <div className={styles.sectionHeader}>
      <h3>{l('Working orders', '在途订单')}</h3>
      {result ? <span>{l(`${result.total} orders`, `共 ${result.total} 笔`)}</span> : null}
    </div>
    {error ? <div className={styles.errorBanner} role="alert">{error}{' '}
      <button type="button" className={styles.headerButton} onClick={() => { setSnapshot(null); setRetry((value) => value + 1); }}>{l('Retry', '重试')}</button>
    </div> : result?.items.length ? <>
      <div className={styles.tableWrapper}><table className={styles.table}>
        <thead><tr>
          <th>{l('Order ID', '订单 ID')}</th><th>{l('Symbol', '标的')}</th><th>{l('Side', '方向')}</th>
          <th>{l('Status', '状态')}</th><th>{l('Filled / ordered', '已成交 / 委托量')}</th>
          <th>{l('Average fill', '成交均价')}</th><th>{l('Updated', '最近更新')}</th>
        </tr></thead>
        <tbody>{result.items.map((order) => <tr key={order.id}>
          <td>{order.id}</td><td>{instrumentDisplayLabel(order.symbol, resolveInstrumentTypeHint(order), i18n.language)}</td>
          <td>{order.side === 'buy' ? l('Buy', '买入') : l('Sell', '卖出')}</td>
          <td>{t(`orders.status.${order.status}`)}</td><td>{order.filled} / {order.quantity}</td>
          <td>{order.fillPrice ?? '—'}</td><td>{formatTimestamp(order.updatedAt)}</td>
        </tr>)}</tbody>
      </table></div>
      {page > 1 || result.hasNext ? <div className={styles.paginationRow}>
        <button type="button" className={styles.headerButton} disabled={page <= 1} onClick={() => setPage(page - 1)}>{l('Previous page', '上一页')}</button>
        <button type="button" className={styles.headerButton} disabled={!result.hasNext} onClick={() => setPage(page + 1)}>{l('Next page', '下一页')}</button>
      </div> : null}
    </> : <div className={styles.emptyCompact} role={result ? undefined : 'status'}>
      {result ? l('No working orders on this page.', '此页没有在途订单。') : l('Loading working orders…', '正在加载在途订单…')}
      {page > 1 && result ? <button type="button" className={styles.headerButton} onClick={() => setPage(1)}>{l('Back to first page', '返回第一页')}</button> : null}
    </div>}
  </section>;
}
