import { createSlice, isAnyOf, PayloadAction } from '@reduxjs/toolkit';
import { ORDERS_DEFAULT_PAGE_SIZE } from '@utils/constants';
import type { OrderItem } from '@features/dashboard/types';
import type { PositionActions } from '@features/dashboard/utils/positionActions';
import type { OrderSort, OrderSubtotal } from '@services/ordersApi';
import { initializeDashboard } from '@store/thunks/initializeDashboard';
import {
  cancelAllOrders,
  cancelOrderById,
  closePosition,
  fetchOrders,
  reversePosition,
  submitOrder
} from '@store/thunks/orders';
import type { FetchOrdersResult, OrderPanelFilters } from '@store/thunks/orders';

type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

interface OrdersFilters {
  status: OrderItem['status'][];
  symbol: string;
  source: string;
  includeDeleted: boolean;
  scope: OrderPanelFilters['scope'];
  strategy: string;
  deploymentId?: number | null;
  sort?: OrderSort;
}

interface OrdersState {
  items: OrderItem[];
  status: RequestStatus;
  activeFetchRequestId?: string;
  error?: string;
  total: number;
  subtotal?: OrderSubtotal;
  page: number;
  pageSize: number;
  hasNext: boolean;
  filters: OrdersFilters;
  lastUpdated?: string;
  readStartedAt?: string;
  cancellingIds: string[];
  bulkCancelStatus: RequestStatus;
  bulkCancelError?: string;
  cancelAllSummary: Record<string, unknown> | null;
  submitStatus: RequestStatus;
  submitError?: string;
  positionActions: PositionActions;
  lastCreatedOrderId?: string;
}

const createInitialFilters = (): OrdersFilters => ({
  status: [],
  symbol: '',
  source: '',
  includeDeleted: false,
  scope: 'all',
  strategy: ''
});

const initialState: OrdersState = {
  items: [],
  status: 'idle',
  total: 0,
  page: 1,
  pageSize: ORDERS_DEFAULT_PAGE_SIZE,
  hasNext: false,
  filters: createInitialFilters(),
  cancellingIds: [],
  bulkCancelStatus: 'idle',
  cancelAllSummary: null,
  submitStatus: 'idle',
  positionActions: {}
};

const mergeRawPayload = (
  current: Record<string, unknown> | undefined,
  next: Record<string, unknown> | undefined
): Record<string, unknown> | undefined => {
  if (!current && !next) {
    return undefined;
  }
  if (!next) {
    return current ? { ...current } : undefined;
  }
  return { ...(current ?? {}), ...next };
};

const METRIC_FIELDS: (keyof OrderItem)[] = ['commission', 'pnl', 'realizedPnl', 'unrealizedPnl'];

const METRIC_TOLERANCE = 1e-9;

const ORDER_STATUS_PRIORITY: Record<OrderItem['status'], number> = {
  pending: 10,
  working: 20,
  inactive: 40,
  cancelled: 50,
  rejected: 60,
  filled: 100
};

const FAILURE_STATUSES = new Set<OrderItem['status']>(['inactive', 'cancelled', 'rejected']);

const resolveMergedStatus = (
  existing: OrderItem,
  incoming: Partial<OrderItem>
): OrderItem['status'] | undefined => {
  const incomingStatus = incoming.status;
  if (!incomingStatus) {
    return undefined;
  }
  if (incomingStatus === 'filled') {
    return 'filled';
  }
  if (existing.status === 'filled') {
    return 'filled';
  }
  const cancelPending = /pendingcancel|pendingcxl|cancelsubmitted/.test(
    (incoming.rawStatus ?? '').replace(/[\s_-]/g, '').toLowerCase()
  );
  if (incomingStatus === 'pending' && cancelPending &&
      (existing.status === 'working' || existing.status === 'pending')) {
    return 'pending';
  }
  const existingFilled =
    typeof existing.filled === 'number' && Number.isFinite(existing.filled) ? existing.filled : 0;
  const incomingFilled =
    typeof incoming.filled === 'number' && Number.isFinite(incoming.filled)
      ? incoming.filled
      : undefined;
  const quantity =
    typeof incoming.quantity === 'number' && Number.isFinite(incoming.quantity)
      ? incoming.quantity
      : existing.quantity;
  const isFullyFilled =
    Number.isFinite(quantity) &&
    existingFilled >= Math.max((quantity ?? 0) - METRIC_TOLERANCE, 0) &&
    existingFilled > METRIC_TOLERANCE;
  if (
    isFullyFilled &&
    FAILURE_STATUSES.has(incomingStatus) &&
    (incomingFilled === undefined || incomingFilled >= existingFilled - METRIC_TOLERANCE)
  ) {
    return 'filled';
  }
  if (ORDER_STATUS_PRIORITY[incomingStatus] >= ORDER_STATUS_PRIORITY[existing.status]) {
    return incomingStatus;
  }
  return existing.status;
};

const mergeOrderFields = (existing: OrderItem, incoming: Partial<OrderItem>): OrderItem => {
  const filtered: Partial<Record<keyof OrderItem, OrderItem[keyof OrderItem]>> = {};
  const mergedStatus = resolveMergedStatus(existing, incoming);
  for (const key of Object.keys(incoming) as (keyof OrderItem)[]) {
    const value = incoming[key];
    // Canonical ledger responses can explicitly withdraw an incorrect amount
    // or recalculate it to zero. Sparse broker status events remain additive.
    if ((incoming.pnlSource === 'canonical_ledger' || incoming.pnlSource === 'order_execution') && key !== 'commission' &&
        METRIC_FIELDS.includes(key) && value !== undefined) {
      filtered[key] = value as OrderItem[keyof OrderItem];
      continue;
    }
    if (value === null || value === undefined) {
      continue;
    }

    if (key === 'status') {
      if (mergedStatus !== undefined) {
        filtered.status = mergedStatus;
      }
      continue;
    }
    if (key === 'rawStatus') {
      if (mergedStatus !== undefined && mergedStatus !== incoming.status) {
        continue;
      }
    }

    if (METRIC_FIELDS.includes(key) && typeof value === 'number') {
      const existingValue = existing[key];
      const existingNumber =
        typeof existingValue === 'number' ? existingValue : undefined;

      if (
        Math.abs(value) < METRIC_TOLERANCE &&
        existingNumber !== undefined &&
        Math.abs(existingNumber) >= METRIC_TOLERANCE
      ) {
        continue;
      }
    }

    filtered[key] = value as OrderItem[keyof OrderItem];
  }
  return { ...existing, ...filtered } as OrderItem;
};

const upsertOrderItem = (state: OrdersState, order: OrderItem) => {
  if (state.filters.sort) return;
  const { raw, ...rest } = order;
  const index = state.items.findIndex((item) => item.id === order.id);
  if (index === -1) {
    state.items.unshift({ ...rest, raw: raw ? { ...raw } : undefined });
    if (state.pageSize > 0 && state.items.length > state.pageSize) {
      state.items = state.items.slice(0, state.pageSize);
    }
    state.total = Math.max(state.total + 1, state.items.length);
    return;
  }
  const existing = state.items[index];
  state.items[index] = {
    ...mergeOrderFields(existing, rest),
    raw: mergeRawPayload(existing.raw, raw)
  };
};

const mergeSnapshotItems = (currentItems: OrderItem[], nextItems: OrderItem[]): OrderItem[] => {
  if (currentItems.length === 0 || nextItems.length === 0) {
    return nextItems;
  }

  const currentById = new Map(currentItems.map((item) => [item.id, item] as const));
  return nextItems.map((item) => {
    const existing = currentById.get(item.id);
    if (!existing) {
      return item;
    }
    const { raw, ...rest } = item;
    return {
      ...mergeOrderFields(existing, rest),
      raw: mergeRawPayload(existing.raw, raw)
    };
  });
};

const supersededOrderRead = (state: OrdersState, result: FetchOrdersResult): boolean =>
  result.page === state.page && result.pageSize === state.pageSize &&
  Date.parse(result.readStartedAt ?? '') <= Date.parse(state.readStartedAt ?? '');

const updateOrderItem = (state: OrdersState, id: string, changes: Partial<OrderItem>) => {
  const index = state.items.findIndex((item) => item.id === id);
  if (index === -1) {
    return;
  }
  const existing = state.items[index];
  const { raw, ...rest } = changes;
  state.items[index] = {
    ...mergeOrderFields(existing, rest),
    raw: mergeRawPayload(existing.raw, raw)
  };
};

const removeOrderItem = (state: OrdersState, id: string) => {
  state.items = state.items.filter((item) => item.id !== id);
};

const removeCancellingId = (state: OrdersState, id: string) => {
  state.cancellingIds = state.cancellingIds.filter((existing) => existing !== id);
};

const ordersSlice = createSlice({
  name: 'orders',
  initialState,
  reducers: {
    upsertOrder(state, action: PayloadAction<OrderItem>) {
      upsertOrderItem(state, action.payload);
    },
    updateOrder(state, action: PayloadAction<{ id: string; changes: Partial<OrderItem> }>) {
      updateOrderItem(state, action.payload.id, action.payload.changes);
    },
    removeOrder(state, action: PayloadAction<string>) {
      removeOrderItem(state, action.payload);
    },
    setOrdersSnapshot(state, action: PayloadAction<FetchOrdersResult>) {
      const { items, total, page, pageSize, hasNext, receivedAt, readStartedAt, subtotal } = action.payload;
      if (state.filters.sort && !action.payload.authoritativeQuery) return;
      if (supersededOrderRead(state, action.payload)) return;

      // 如果推送过来的订单列表为空，但本地已有数据，则保留本地数据（避免实时推送覆盖历史分页数据）
      if (!action.payload.authoritativeQuery && items.length === 0 && state.items.length > 0) {
        if (receivedAt) {
          state.lastUpdated = receivedAt;
        }
        return;
      }

      state.items = state.filters.sort ? items : mergeSnapshotItems(state.items, items);
      state.total = total;
      state.subtotal = subtotal;
      state.page = page;
      state.pageSize = pageSize;
      state.hasNext = hasNext;
      state.lastUpdated = receivedAt;
      state.readStartedAt = readStartedAt;
      state.status = 'succeeded';
      state.error = undefined;
    },
    setStatusFilter(state, action: PayloadAction<OrderItem['status'][]>) {
      state.filters.status = action.payload;
      state.page = 1;
      state.readStartedAt = undefined;
    },
    setOrderPanelFilters(state, action: PayloadAction<OrderPanelFilters>) {
      state.filters = { ...createInitialFilters(), ...action.payload, status: action.payload.status ?? [], deploymentId: action.payload.deploymentId ?? null };
      state.page = 1;
      state.activeFetchRequestId = undefined;
      state.items = [];
      state.subtotal = undefined;
      state.readStartedAt = undefined;
    },
    setOrderSort(state, action: PayloadAction<OrderSort>) {
      state.filters.sort = action.payload;
      state.page = 1;
      state.activeFetchRequestId = undefined;
      state.readStartedAt = undefined;
    },
    setSymbolFilter(state, action: PayloadAction<string>) {
      state.filters.symbol = action.payload;
      state.page = 1;
      state.readStartedAt = undefined;
    },
    setSourceFilter(state, action: PayloadAction<string>) {
      state.filters.source = action.payload;
      state.page = 1;
      state.readStartedAt = undefined;
    },
    setSourceOrDeploymentFilter(state, action: PayloadAction<{ source: string; deploymentId: number | null }>) {
      const { source, deploymentId } = action.payload;
      state.filters.source = source;
      state.filters.deploymentId = deploymentId;
      state.page = 1;
      state.readStartedAt = undefined;
    },
    setIncludeDeleted(state, action: PayloadAction<boolean>) {
      state.filters.includeDeleted = action.payload;
      state.page = 1;
      state.readStartedAt = undefined;
    },
    setPage(state, action: PayloadAction<number>) {
      if (state.page !== action.payload) state.readStartedAt = undefined;
      state.page = action.payload;
    },
    setPageSize(state, action: PayloadAction<number>) {
      if (state.pageSize !== action.payload || state.page !== 1) state.readStartedAt = undefined;
      state.pageSize = action.payload;
      state.page = 1;
    },
    resetFilters(state) {
      state.filters = createInitialFilters();
      state.subtotal = undefined;
      state.page = 1;
      state.readStartedAt = undefined;
    },
    clearOrdersError(state) {
      state.error = undefined;
    },
    resetOrderCreation(state) {
      state.submitStatus = 'idle';
      state.submitError = undefined;
      state.lastCreatedOrderId = undefined;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(initializeDashboard.pending, (state) => {
        state.error = undefined;
        state.cancellingIds = [];
        state.bulkCancelStatus = 'idle';
        state.bulkCancelError = undefined;
      })
      .addCase(initializeDashboard.fulfilled, (state, action) => {
        if (state.filters.sort) return;
        const orders = action.payload.snapshot.orders;
        if (orders.length === 0) {
          return;
        }
        state.status = 'succeeded';
        state.error = undefined;
        state.items = orders;
        state.total = orders.length;
        state.page = 1;
        state.hasNext = orders.length >= state.pageSize;
        state.lastUpdated = new Date().toISOString();
      })
      .addCase(fetchOrders.pending, (state, action) => {
        state.activeFetchRequestId = action.meta.requestId;
        state.status = 'loading';
        state.error = undefined;
      })
      .addCase(fetchOrders.fulfilled, (state, action) => {
        if (state.activeFetchRequestId !== action.meta.requestId) return;
        state.activeFetchRequestId = undefined;
        state.status = 'succeeded';
        if (supersededOrderRead(state, action.payload)) return;
        state.items = state.filters.sort ? action.payload.items : mergeSnapshotItems(state.items, action.payload.items);
        state.total = action.payload.total;
        state.subtotal = action.payload.subtotal;
        state.page = action.payload.page;
        state.pageSize = action.payload.pageSize;
        state.hasNext = action.payload.hasNext;
        state.lastUpdated = action.payload.receivedAt;
        state.readStartedAt = action.payload.readStartedAt;
      })
      .addCase(fetchOrders.rejected, (state, action) => {
        if (state.activeFetchRequestId !== action.meta.requestId) return;
        state.activeFetchRequestId = undefined;
        if (state.status === 'succeeded' && state.readStartedAt &&
            (action.meta.arg?.page ?? state.page) === state.page &&
            (action.meta.arg?.pageSize ?? state.pageSize) === state.pageSize) return;
        state.status = 'failed';
        state.error = action.error.message ?? '订单列表加载失败';
      })
      .addCase(cancelOrderById.pending, (state, action) => {
        if (!state.cancellingIds.includes(action.meta.arg.id)) {
          state.cancellingIds.push(action.meta.arg.id);
        }
        state.error = undefined;
      })
      .addCase(cancelOrderById.fulfilled, (state, action) => {
        removeCancellingId(state, action.meta.arg.id);
        upsertOrderItem(state, action.payload);
      })
      .addCase(cancelOrderById.rejected, (state, action) => {
        removeCancellingId(state, action.meta.arg.id);
        state.error = action.error.message ?? '撤单请求失败';
      })
      .addCase(cancelAllOrders.pending, (state) => {
        state.bulkCancelStatus = 'loading';
        state.bulkCancelError = undefined;
      })
      .addCase(cancelAllOrders.fulfilled, (state, action) => {
        state.bulkCancelStatus = 'succeeded';
        state.cancelAllSummary = action.payload ?? null;
      })
      .addCase(cancelAllOrders.rejected, (state, action) => {
        state.bulkCancelStatus = 'failed';
        state.bulkCancelError = action.error.message ?? '批量撤单失败';
      })
      .addCase(submitOrder.pending, (state) => {
        state.submitStatus = 'loading';
        state.submitError = undefined;
      })
      .addCase(submitOrder.fulfilled, (state, action) => {
        state.submitStatus = 'succeeded';
        state.submitError = undefined;
        state.lastCreatedOrderId = action.payload.id;
        upsertOrderItem(state, action.payload);
      })
      .addCase(submitOrder.rejected, (state, action) => {
        state.submitStatus = 'failed';
        state.submitError = action.error.message ?? '下单请求失败';
      })
      .addMatcher(isAnyOf(closePosition.pending, reversePosition.pending), (state, action) => {
        state.positionActions[action.meta.arg.positionKey] = {
          kind: closePosition.pending.match(action) ? 'close' : 'reverse',
          status: 'loading',
          requestId: action.meta.requestId
        };
      })
      .addMatcher(isAnyOf(closePosition.fulfilled, reversePosition.fulfilled), (state, action) => {
        const key = action.meta.arg.positionKey;
        const pending = state.positionActions[key];
        if (pending?.status === 'loading' && pending.requestId === action.meta.requestId) {
          delete state.positionActions[key];
        }
        state.lastCreatedOrderId = action.payload.id;
        upsertOrderItem(state, action.payload);
      })
      .addMatcher(isAnyOf(closePosition.rejected, reversePosition.rejected), (state, action) => {
        const key = action.meta.arg.positionKey;
        const pending = state.positionActions[key];
        if (pending?.status === 'loading' && pending.requestId === action.meta.requestId) {
          state.positionActions[key] = {
            kind: pending.kind,
            status: 'failed',
            error: action.error.message ?? (pending.kind === 'close' ? '平仓请求失败' : '反向下单失败')
          };
        }
      });
  }
});

export const {
  upsertOrder,
  updateOrder,
  removeOrder,
  setOrdersSnapshot,
  setOrderPanelFilters,
  setOrderSort,
  setStatusFilter,
  setSymbolFilter,
  setSourceFilter,
  setSourceOrDeploymentFilter,
  setIncludeDeleted,
  setPage,
  setPageSize,
  resetFilters,
  clearOrdersError,
  resetOrderCreation
} = ordersSlice.actions;

export default ordersSlice.reducer;
