import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { lazy, Suspense, type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@i18n';
import {useNavigate} from 'react-router-dom';
import WorkspaceOrdersTable from '@features/workbench/WorkspaceOrdersTable';
import PositionsPanel from '@features/dashboard/components/PositionsPanel';
import SymbolCombobox from '@features/dashboard/components/SymbolCombobox';
import {refreshAccountPositions} from '@store/thunks/account';
import {useAuthenticatedScope} from '../hooks/useAuthenticatedScope';
import type { OrderItem } from '@features/dashboard/types';
import OrderDetailModal from '@components/modals/OrderDetailModal';
import OrderEntryModal from '@components/modals/OrderEntryModal';

import PageHeader from './components/PageHeader';
import layoutStyles from './PageLayout.module.css';
import styles from './OrdersPage.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { cancelAllOrders, cancelOrderById, fetchOrders, submitOrder } from '@store/thunks/orders';
import { getOrder, OrdersApiError, type OrderSort, type OrderSortField } from '@services/ordersApi';
import {
  setIncludeDeleted,
  setOrderPanelFilters,
  setOrderSort,
  setPage,
  setPageSize,
  setSourceOrDeploymentFilter,
  setStatusFilter,
  setSymbolFilter,
  resetOrderCreation
} from '@store/slices/ordersSlice';
import type { CreateOrderArgs } from '@store/thunks/orders';
import useOrdersRealtime from '../hooks/useOrdersRealtime';
import {useOrderDeployments} from '../hooks/useOrderDeployments';

const ExecutionPerformance=lazy(()=>import('@features/reports/ReportsPage'));

const defaultOrderSort: OrderSort = { field: 'executed_at', direction: 'desc' };
const defaultFilters = { scope: 'all', symbol: '', strategy: '', status: ['filled'] } as const;
const deploymentStatusRank = (status: string) => {
  const normalized = status.toLowerCase();
  if (normalized === 'running') return 0;
  if (normalized === 'stop' || normalized === 'stopped') return 2;
  return 1;
};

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
  const navigate=useNavigate();const {scopeKey}=useAuthenticatedScope();
  const [recordsTab,setRecordsTab]=useState<'positions'|'orders'|'fills'|'performance'>('orders');
  const showOrderFilters = recordsTab === 'orders' || recordsTab === 'fills';
  const { items: deployments, unavailable: deploymentsUnavailable } = useOrderDeployments(showOrderFilters);
  const positions=useAppSelector(state=>state.account.positions);
  const ordersState = useAppSelector((state) => state.orders);
  const { filters } = ordersState;
  const username = useAppSelector((state) => state.auth.user?.username);
  const symbolHistoryKey = `orders.symbolHistory:${username ?? ''}`;
  const orderDeploymentNames = useMemo(() => Object.fromEntries(deployments
    .filter(deployment => deployment.packageName.trim())
    .map(deployment => [deployment.deploymentId, deployment.packageName.trim()])), [deployments]);
  const sortedDeployments = useMemo(() => [...deployments].sort((a, b) =>
    deploymentStatusRank(a.status) - deploymentStatusRank(b.status)
    || a.packageName.localeCompare(b.packageName)
    || a.deploymentId - b.deploymentId
  ), [deployments]);
  const authToken = useAppSelector((state) => state.auth.token);
  const symbols = useAppSelector((state) => state.market.symbols);
  const selectedSymbol = useAppSelector((state) => state.market.selectedSymbol);
  const [orderEntryOpen, setOrderEntryOpen] = useState(false);
  const [orderEntrySymbol, setOrderEntrySymbol] = useState('');
  const [inspectedOrder, setInspectedOrder] = useState<OrderItem | null>(null);
  const [orderDetailOpen, setOrderDetailOpen] = useState(false);
  const [orderDetailLoading, setOrderDetailLoading] = useState(false);
  const [orderDetailError, setOrderDetailError] = useState<string | null>(null);
  const orderEntrySubmissionRef = useRef(false);
  const orderDetailRequestRef = useRef(0);

  const ordersReady = ordersState.status === 'succeeded' || ordersState.status === 'loading';

  useOrdersRealtime({ enabled: showOrderFilters && ordersReady });

  useEffect(()=>{
    if(!scopeKey)return;
    if(recordsTab==='positions'){void dispatch(refreshAccountPositions());return;}
    if(recordsTab==='performance')return;
    dispatch(setOrderPanelFilters({ ...defaultFilters, status: [...defaultFilters.status], sort: defaultOrderSort }));
    dispatch(setPageSize(10));void dispatch(fetchOrders({page:1,pageSize:10}));
  },[dispatch,recordsTab,scopeKey]);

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

  const handleSourceChange = useCallback((event: ChangeEvent<HTMLSelectElement>) => {
    const choice = event.target.value;
    const deploymentId = sortedDeployments.find(item => String(item.deploymentId) === choice)?.deploymentId ?? null;
    dispatch(setSourceOrDeploymentFilter({ source: choice === 'copilot' ? 'copilot' : '', deploymentId }));
    void dispatch(fetchOrders({ page: 1 }));
  }, [dispatch, sortedDeployments]);

  const handleResetFilters = useCallback(() => {
    dispatch(setOrderPanelFilters({ ...defaultFilters, status: [...defaultFilters.status], sort: filters.sort ?? defaultOrderSort }));
    void dispatch(fetchOrders({ page: 1 }));
  }, [dispatch, filters.sort]);

  const orderSort = filters.sort ?? defaultOrderSort;
  const handleSort = (field: OrderSortField) => {
    const direction = orderSort.field === field && orderSort.direction === 'asc' ? 'desc' : 'asc';
    dispatch(setOrderSort({ field, direction }));
    void dispatch(fetchOrders({ page: 1 }));
  };

  const handleSelectSymbolFilter = useCallback((symbol: string) => {
    const next = symbol.trim().toUpperCase();
    if (next === filters.symbol) return;
    dispatch(setSymbolFilter(next));
    void dispatch(fetchOrders({ page: 1 }));
  }, [dispatch, filters.symbol]);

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

  const appliedStatus = !filters.sort ? 'filled' : filters.status.length ? filters.status[0] : 'all';
  const appliedSource = filters.deploymentId != null ? String(filters.deploymentId) : filters.source;
  const activeFilters = Boolean(filters.symbol || appliedSource || filters.includeDeleted
    || (recordsTab === 'orders' && appliedStatus !== 'filled'));
  const isLoading = ordersState.status === 'loading';
  const orderCreationError = ordersState.submitError ?? null;

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title={t('orders.page.title')}
        description={t('orders.page.description')}
        actions={[{label:wt('手动委托'),variant:'primary',onClick:handleOpenOrderEntry}]}

      />

      <div className={styles.pageContent}>
        <div className={styles.executionToolbar}>
          <nav className={styles.recordTabs} role="tablist" aria-label={wt('交易记录标签')}>{([['positions',wt('当前持仓')],['orders',wt('全部订单')],['fills',wt('成交记录')],['performance',wt('今日绩效')]] as const).map(([key,label])=><button key={key} type="button" role="tab" aria-selected={recordsTab===key} onClick={()=>setRecordsTab(key)}>{label}</button>)}</nav>
          {showOrderFilters && (
            <div className={styles.toolbarFilters}>
              {recordsTab === 'orders' && (
                <select aria-label={t('orders.filters.status')} className={styles.select} value={appliedStatus} onChange={handleStatusChange}>
                  {statusValues.map(({ value }) => <option key={value} value={value}>{t(`orders.status.${value}`)}</option>)}
                </select>
              )}
              <div className={styles.symbolFilter}>
                <SymbolCombobox
                  key={symbolHistoryKey}
                  value={filters.symbol}
                  symbols={[]}
                  onChange={handleSelectSymbolFilter}
                  placeholder={t('orders.filters.symbol')}
                  ariaLabel={t('orders.filters.symbol')}
                  ariaDescription={t('orders.filters.symbol_hint')}
                  historyStorageKey={symbolHistoryKey}
                  clearable
                />
              </div>
              <select
                aria-label={t('orders.filters.source')}
                title={t('orders.filters.source_hint')}
                className={`${styles.select} ${styles.sourceFilter}`}
                value={appliedSource}
                onChange={handleSourceChange}
              >
                <option value="">{t('orders.filters.all_sources')}</option>
                <option value="copilot">Copilot</option>
                {sortedDeployments.map(deployment => {
                  const rank = deploymentStatusRank(deployment.status);
                  const status = rank === 0 ? t('orders.filters.deployment_running')
                    : rank === 2 ? t('orders.filters.deployment_stopped') : deployment.status;
                  const name = deployment.packageName.trim() || deployment.packageKey;
                  const symbol = deployment.symbolOverride || deployment.symbol;
                  const label = [name, symbol, status].filter(Boolean).join(' · ');
                  return <option key={deployment.deploymentId} value={deployment.deploymentId}>{label} (#{deployment.deploymentId})</option>;
                })}
                {filters.deploymentId != null && !deployments.some(item => item.deploymentId === filters.deploymentId) && (
                  <option value={filters.deploymentId} disabled>#{filters.deploymentId}</option>
                )}
                {deploymentsUnavailable && <option disabled>{t('orders.filters.deployments_unavailable')}</option>}
              </select>
            </div>
          )}
        </div>
        {recordsTab==='positions'?<div className={styles.cardsContainer}><PositionsPanel compact positions={positions.filter(p=>p.quantity!==0)} symbols={symbols} onSelectSymbol={symbol=>navigate(`/?symbol=${encodeURIComponent(symbol)}`)} onConfigureRiskRule={position=>navigate(`/risk-rules?symbol=${encodeURIComponent(position.symbol)}`)}/></div>:recordsTab==='performance'?<Suspense fallback={<p role="status">{wt('加载中…')}</p>}><ExecutionPerformance embeddedToday/></Suspense>:<>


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
              <WorkspaceOrdersTable
                orders={ordersState.items}
                deploymentNames={orderDeploymentNames}
                onSelectSymbol={handleSelectSymbolFilter}
                onViewDetail={handleViewOrderDetail}
                onCancel={handleCancelOrder}
                sort={orderSort}
                onSort={handleSort}
                subtotal={ordersState.subtotal}
              />

            </div>
          ) : null}
        </div>

        <div className={styles.recordActions}>
          <div className={styles.metaGroup}>
            <span>{t('orders.meta.total_prefix')} {ordersState.total}</span>
            {ordersState.lastUpdated && <span>{t('orders.meta.last_sync_prefix')} {formatTimestamp(ordersState.lastUpdated)}</span>}
          </div>
          <div className={styles.filterActions}>
            <label className={styles.checkboxRow}>
              <input type="checkbox" checked={filters.includeDeleted} onChange={handleIncludeDeletedChange} />
              {t('orders.filters.include_deleted')}
            </label>
            {activeFilters && (
              <button type="button" className={`${styles.button} ${styles.ghostButton}`} onClick={handleResetFilters}>
                {t('orders.filters.reset')}
              </button>
            )}
            <button type="button" className={`${styles.button} ${styles.ghostButton}`} onClick={handleRefresh} disabled={isLoading}>
              {t('orders.actions.refresh')}
            </button>
            {recordsTab === 'orders' && (
              <button type="button" className={`${styles.button} ${styles.ghostButton}`} title={t('orders.actions.bulk_cancel_hint')}
                onClick={handleCancelAll} disabled={isLoading || ordersState.bulkCancelStatus === 'loading'}>
                {t(ordersState.bulkCancelStatus === 'loading' ? 'orders.actions.bulk_cancelling' : 'orders.actions.bulk_cancel')}
              </button>
            )}
          </div>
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
        </>}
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

