import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@i18n';
import type { OrderItem } from '@features/dashboard/types';
import OrderDetailModal from '@components/modals/OrderDetailModal';
import OrderEntryModal from '@components/modals/OrderEntryModal';

import PageHeader from './components/PageHeader';
import layoutStyles from './PageLayout.module.css';
import styles from './OrdersPage.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { cancelAllOrders, cancelOrderById, fetchOrders, submitOrder } from '@store/thunks/orders';
import { getOrder, OrdersApiError } from '@services/ordersApi';
import {
  resetFilters,
  setIncludeDeleted,
  setPage,
  setPageSize,
  setSourceFilter,
  setStatusFilter,
  setSymbolFilter,
  resetOrderCreation
} from '@store/slices/ordersSlice';
import type { CreateOrderArgs } from '@store/thunks/orders';
import useOrdersRealtime from '../hooks/useOrdersRealtime';

const getLocale = (): string => (i18n.language === 'zh' ? 'zh-CN' : 'en-US');
const statusValues: Array<{ value: 'all' | OrderItem['status'] }> = [
  { value: 'all' },
  { value: 'working' },
  { value: 'pending' },
  { value: 'filled' },
  { value: 'cancelled' },
  { value: 'rejected' },
  { value: 'inactive' }
];

const formatTimestamp = (value: string | undefined): string => {
  if (!value) {
    return '—';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  const locale = getLocale();
  return `${parsed.toLocaleDateString(locale)} ${parsed.toLocaleTimeString(locale)}`;
};

function OrdersPage() {
  useWorkbenchLocale();
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const ordersState = useAppSelector((state) => state.orders);
  const authToken = useAppSelector((state) => state.auth.token);
  const symbols = useAppSelector((state) => state.market.symbols);
  const selectedSymbol = useAppSelector((state) => state.market.selectedSymbol);
  const [symbolInput, setSymbolInput] = useState(ordersState.filters.symbol);
  const [sourceInput, setSourceInput] = useState(ordersState.filters.source);
  const [orderEntryOpen, setOrderEntryOpen] = useState(false);
  const [orderEntrySymbol, setOrderEntrySymbol] = useState('');
  const [inspectedOrder, setInspectedOrder] = useState<OrderItem | null>(null);
  const [orderDetailOpen, setOrderDetailOpen] = useState(false);
  const [orderDetailLoading, setOrderDetailLoading] = useState(false);
  const [orderDetailError, setOrderDetailError] = useState<string | null>(null);
  const orderEntrySubmissionRef = useRef(false);
  const orderDetailRequestRef = useRef(0);

  const ordersReady = ordersState.status === 'succeeded' || ordersState.status === 'loading';

  useOrdersRealtime({ enabled: ordersReady });

  useEffect(() => {
    if (ordersState.status === 'idle') {
      dispatch(setPageSize(10));
      void dispatch(fetchOrders({page:1,pageSize:10}));
    }
  }, [dispatch, ordersState.status]);

  useEffect(() => {
    setSymbolInput(ordersState.filters.symbol);
  }, [ordersState.filters.symbol]);

  useEffect(() => {
    setSourceInput(ordersState.filters.source);
  }, [ordersState.filters.source]);

  useEffect(() => {
    if (!orderEntryOpen || !orderEntrySubmissionRef.current) {
      return;
    }
    if (ordersState.submitStatus === 'succeeded') {
      setOrderEntryOpen(false);
      setOrderEntrySymbol('');
      orderEntrySubmissionRef.current = false;
      dispatch(resetOrderCreation());
    } else if (ordersState.submitStatus === 'failed') {
      orderEntrySubmissionRef.current = false;
    }
  }, [dispatch, orderEntryOpen, ordersState.submitStatus]);

  const totalPages = useMemo(() => {
    if (ordersState.pageSize <= 0) {
      return 1;
    }
    const computed = Math.ceil(ordersState.total / ordersState.pageSize);
    if (computed > 0) {
      return computed;
    }
    return ordersState.hasNext ? ordersState.page + 1 : Math.max(ordersState.page, 1);
  }, [ordersState.total, ordersState.pageSize, ordersState.hasNext, ordersState.page]);

  const handleRefresh = useCallback(() => {
    void dispatch(fetchOrders({ page: ordersState.page }));
  }, [dispatch, ordersState.page]);

  const handleStatusChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const nextValue = event.target.value as 'all' | OrderItem['status'];
      dispatch(setStatusFilter(nextValue === 'all' ? [] : [nextValue]));
      void dispatch(fetchOrders({ page: 1 }));
    },
    [dispatch]
  );

  const handleApplyFilters = useCallback(() => {
    dispatch(setSymbolFilter(symbolInput.trim()));
    dispatch(setSourceFilter(sourceInput.trim()));
    void dispatch(fetchOrders({ page: 1 }));
  }, [dispatch, symbolInput, sourceInput]);

  const handleResetFilters = useCallback(() => {
    dispatch(resetFilters());
    setSymbolInput('');
    setSourceInput('');
    void dispatch(fetchOrders({ page: 1 }));
  }, [dispatch]);

  const handleSelectSymbolFilter = useCallback(
    (symbol: string) => {
      const trimmed = symbol.trim();
      setSymbolInput(trimmed);
      dispatch(setSymbolFilter(trimmed));
      void dispatch(fetchOrders({ page: 1 }));
    },
    [dispatch]
  );

  const handleIncludeDeletedChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      dispatch(setIncludeDeleted(event.target.checked));
      void dispatch(fetchOrders({ page: 1 }));
    },
    [dispatch]
  );

  const handlePageChange = useCallback(
    (nextPage: number) => {
      if (nextPage < 1) {
        return;
      }
      dispatch(setPage(nextPage));
      void dispatch(fetchOrders({ page: nextPage }));
    },
    [dispatch]
  );

  const handlePageSizeChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const nextSize = Number(event.target.value);
      if (!Number.isFinite(nextSize) || nextSize <= 0) {
        return;
      }
      dispatch(setPageSize(nextSize));
      void dispatch(fetchOrders({ page: 1, pageSize: nextSize }));
    },
    [dispatch]
  );

  const handleCancelOrder = useCallback(
    (order: OrderItem) => {
      void dispatch(
        cancelOrderById({
          id: order.id,
          adapterId: order.adapterId,
          adapterOrderId: order.adapterOrderId ?? null,
          clientOrderId: order.clientOrderId ?? null
        })
      );
    },
    [dispatch]
  );

  const handleViewOrderDetail = useCallback(
    async (order: OrderItem) => {
      const requestId = orderDetailRequestRef.current + 1;
      orderDetailRequestRef.current = requestId;
      setOrderDetailOpen(true);
      setOrderDetailLoading(true);
      setOrderDetailError(null);
      setInspectedOrder(null);
      if (!authToken) {
        setOrderDetailLoading(false);
        setOrderDetailError(t('orders.detail.unauthenticated', 'This session is not authenticated. Sign in and try again.'));
        return;
      }
      try {
        const detail = await getOrder(authToken, order.id);
        if (orderDetailRequestRef.current !== requestId) {
          return;
        }
        setInspectedOrder(detail);
      } catch (error) {
        if (orderDetailRequestRef.current !== requestId) {
          return;
        }
        setOrderDetailError(error instanceof OrdersApiError ? error.message : t('orders.detail.load_failed', 'Failed to load order details'));
      } finally {
        if (orderDetailRequestRef.current === requestId) {
          setOrderDetailLoading(false);
        }
      }
    },
    [authToken, t]
  );

  const handleCloseOrderDetail = useCallback(() => {
    orderDetailRequestRef.current += 1;
    setOrderDetailOpen(false);
    setOrderDetailLoading(false);
    setOrderDetailError(null);
    setInspectedOrder(null);
  }, []);

  const handleCancelAll = useCallback(() => {
    dispatch(cancelAllOrders(undefined))
      .unwrap()
      .catch(() => {
        // error state handled via slice
      });
  }, [dispatch]);

  const handleOpenOrderEntry = useCallback(() => {
    if (ordersState.submitStatus === 'succeeded') dispatch(resetOrderCreation());
    const fallbackSymbol = selectedSymbol ?? symbols[0]?.symbol ?? '';
    setOrderEntrySymbol(fallbackSymbol);
    setOrderEntryOpen(true);
  }, [dispatch, ordersState.submitStatus, selectedSymbol, symbols]);

  const handleCloseOrderEntry = useCallback(() => {
    setOrderEntryOpen(false);
  }, []);

  const handleSubmitOrder = useCallback(
    (payload: CreateOrderArgs) => {
      orderEntrySubmissionRef.current = true;
      void dispatch(submitOrder(payload));
    },
    [dispatch]
  );

  const appliedStatus = ordersState.filters.status.length ? ordersState.filters.status[0] : 'all';
  const isLoading = ordersState.status === 'loading';
  const orderCreationError = ordersState.submitError ?? null;

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title={t('orders.page.title')}
        description={t('orders.page.description')}
        actions={[
          {
            label: t('orders.actions.new_order'),
            variant: 'primary',
            onClick: handleOpenOrderEntry
          },
          {
            label: t('orders.actions.refresh'),
            variant: 'outline',
            onClick: handleRefresh,
            disabled: isLoading
          },
          {
            label: ordersState.bulkCancelStatus === 'loading' ? t('orders.actions.bulk_cancelling') : t('orders.actions.bulk_cancel'),
            variant: 'primary',
            onClick: handleCancelAll,
            disabled: isLoading || ordersState.bulkCancelStatus === 'loading'
          }
        ]}
      />

      <div className={styles.pageContent}>
        <div className={styles.toolbar}>
          <div className={styles.filters}>
            <div className={styles.filterField}>
              <label className={styles.filterLabel} htmlFor="statusFilter">
                {t('orders.filters.status')}
              </label>
              <select
                id="statusFilter"
                className={styles.select}
                value={appliedStatus}
                onChange={handleStatusChange}
                disabled={isLoading}
              >
                {statusValues.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(`orders.status.${option.value}`)}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.filterField}>
              <label className={styles.filterLabel} htmlFor="symbolFilter">
                {t('orders.filters.symbol')}
              </label>
              <input
                id="symbolFilter"
                className={styles.input}
                value={symbolInput}
                placeholder={t('orders.filters.symbol_placeholder')}
                onChange={(event) => setSymbolInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    handleApplyFilters();
                  }
                }}
              />
            </div>

            <div className={styles.filterField}>
              <label className={styles.filterLabel} htmlFor="sourceFilter">
                {t('orders.filters.source')}
              </label>
              <input
                id="sourceFilter"
                className={styles.input}
                value={sourceInput}
                placeholder={t('orders.filters.source_placeholder')}
                onChange={(event) => setSourceInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    handleApplyFilters();
                  }
                }}
              />
            </div>

            <label className={styles.checkboxRow} htmlFor="includeDeleted">
              <input
                id="includeDeleted"
                type="checkbox"
                checked={ordersState.filters.includeDeleted}
                onChange={handleIncludeDeletedChange}
                disabled={isLoading}
              />
              {t('orders.filters.include_deleted')}
            </label>

            <button
              type="button"
              className={`${styles.button} ${styles.ghostButton}`}
              onClick={handleApplyFilters}
              disabled={isLoading}
            >
              {t('orders.filters.apply')}
            </button>
            <button
              type="button"
              className={`${styles.button} ${styles.ghostButton}`}
              onClick={handleResetFilters}
              disabled={isLoading}
            >
              {t('orders.filters.reset')}
            </button>
          </div>
          <div className={styles.metaGroup}>
            <span className={styles.metaItem}>{t('orders.meta.total_prefix')} {ordersState.total}</span>
            {ordersState.lastUpdated ? (
              <span className={styles.metaItem}>{t('orders.meta.last_sync_prefix')} {formatTimestamp(ordersState.lastUpdated)}</span>
            ) : null}
          </div>
        </div>

        {ordersState.error ? <div className={styles.errorBanner}>{ordersState.error}</div> : null}
        {ordersState.bulkCancelStatus === 'failed' && ordersState.bulkCancelError ? (
          <div className={styles.errorBanner}>{ordersState.bulkCancelError}</div>
        ) : null}
        {orderCreationError ? <div className={styles.errorBanner}>{orderCreationError}</div> : null}

        <div className={styles.cardsContainer}>
          {isLoading && ordersState.items.length === 0 ? (
            <div className={styles.emptyCell}>{t('orders.empty.loading')}</div>
          ) : null}
          {!isLoading && ordersState.items.length === 0 ? (
            <div className={styles.emptyCell}>{t('orders.empty.no_records')}</div>
          ) : null}
          {ordersState.items.length > 0 ? (
            <div className={styles.cardsScroll}>
              <table className={styles.orderTable}><thead><tr><th>{wt("时间")}</th><th>{wt("合约 / 方向")}</th><th>{wt("策略 / 来源")}</th><th>{wt("类型")}</th><th>{wt("数量 / 成交")}</th><th>{wt("价格")}</th><th>{wt("净损益")}</th><th>{wt("状态")}</th><th>{wt("操作")}</th></tr></thead><tbody>
                {ordersState.items.map(order=><tr key={order.id}>
                  <td>{formatTimestamp(order.createdAt??order.updatedAt)}</td>
                  <td><button type="button" onClick={()=>handleSelectSymbolFilter(order.symbol)}><strong>{order.symbol}</strong></button><small>{order.side==='buy'?wt("买入"):wt("卖出")}</small></td>
                  <td>{order.strategyName??order.strategy??order.orderSource??order.source??'—'}</td><td>{order.type==='market'?wt("市价"):order.type==='stop'?wt("止损"):wt("限价")}</td><td>{order.filled} / {order.quantity}</td><td>{order.limitPrice??order.stopPrice??order.price??'—'}</td>
                  <td data-tone={(order.pnl??0)>=0?'positive':'negative'}>{order.pnl==null?'—':order.pnl.toFixed(2)}</td><td><span className={styles.orderStatus} data-status={order.status}>{t(`orders.status.${order.status}`)}</span></td>
                  <td><button type="button" onClick={()=>handleViewOrderDetail(order)}>{wt("详情")}</button>{order.status==='working'||order.status==='pending'?<button type="button" disabled={ordersState.cancellingIds.includes(order.id)} onClick={()=>handleCancelOrder(order)}>{wt("撤单")}</button>:null}</td>
                </tr>)}
              </tbody></table>
            </div>
          ) : null}
        </div>

        <div className={styles.pagination}>
          <div className={styles.paginationInfo}>{t('orders.pagination.info', { page: ordersState.page, total: totalPages })}</div>
          <div className={styles.paginationControls}>
            <button
              type="button"
              className={`${styles.button} ${styles.ghostButton}`}
              onClick={() => handlePageChange(ordersState.page - 1)}
              disabled={ordersState.page <= 1 || isLoading}
            >
              {t('orders.pagination.prev')}
            </button>
            <button
              type="button"
              className={`${styles.button} ${styles.ghostButton}`}
              onClick={() => handlePageChange(ordersState.page + 1)}
              disabled={!ordersState.hasNext || isLoading}
            >
              {t('orders.pagination.next')}
            </button>
            <select
              className={styles.select}
              value={ordersState.pageSize}
              onChange={handlePageSizeChange}
              disabled={isLoading}
            >
              {[10, 25, 50, 100].map((size) => (
                <option key={size} value={size}>
                  {t('orders.pagination.per_page', { size })}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      <OrderEntryModal
        open={orderEntryOpen}
        symbols={symbols}
        defaultSymbol={orderEntrySymbol || selectedSymbol || symbols[0]?.symbol}
        submitting={ordersState.submitStatus === 'loading'}
        error={orderCreationError}
        onSubmit={handleSubmitOrder}
        onClose={handleCloseOrderEntry}
      />
      <OrderDetailModal
        open={orderDetailOpen}
        order={inspectedOrder}
        loading={orderDetailLoading}
        error={orderDetailError}
        onClose={handleCloseOrderDetail}
      />
    </div>
  );
}

export default OrdersPage;
