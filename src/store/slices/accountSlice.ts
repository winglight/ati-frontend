import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { AccountSummary, PositionItem } from '@features/dashboard/types';
import { extractRootSymbol, normalizePriceByTick, getTickValue } from '@features/dashboard/utils/priceFormatting';
import { initializeDashboard } from '@store/thunks/initializeDashboard';

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const normalizeSymbol = (value: string) => value.trim().toUpperCase();

const normalizeOptionalSymbol = (value: string | null | undefined) => (value ?? '').trim().toUpperCase();

interface PositionPricingUpdate {
  symbol: string;
  contractId?: number | null;
  localSymbol?: string | null;
  price?: number | null;
  pnl?: number | null;
  updatedAt?: string | null;
}

const positionsEqual = (left: PositionItem, right: PositionItem) =>
  left.id === right.id &&
  (left.accountId ?? null) === (right.accountId ?? null) &&
  (left.contractId ?? null) === (right.contractId ?? null) &&
  left.symbol === right.symbol &&
  (left.localSymbol ?? null) === (right.localSymbol ?? null) &&
  (left.secType ?? null) === (right.secType ?? null) &&
  left.direction === right.direction &&
  left.quantity === right.quantity &&
  left.avgPrice === right.avgPrice &&
  left.markPrice === right.markPrice &&
  (left.marketPriceUpdatedAt ?? null) === (right.marketPriceUpdatedAt ?? null) &&
  left.pnl === right.pnl &&
  left.multiplier === right.multiplier;

const parseTimestamp = (value: string | null | undefined): number | null => {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const preferExistingPricing = (previous: PositionItem, latest: PositionItem): boolean => {
  if (!isFiniteNumber(previous.markPrice)) {
    return false;
  }
  if (previous.markPrice === latest.markPrice && previous.pnl === latest.pnl) {
    return false;
  }

  const previousAt = parseTimestamp(previous.marketPriceUpdatedAt);
  const latestAt = parseTimestamp(latest.marketPriceUpdatedAt);

  if (previousAt != null && latestAt != null) {
    return previousAt > latestAt;
  }
  if (previousAt != null && latestAt == null) {
    return true;
  }
  return false;
};

const mergePositionSnapshot = (previous: PositionItem, latest: PositionItem): PositionItem => {
  if (!preferExistingPricing(previous, latest)) {
    return latest;
  }
  return {
    ...latest,
    markPrice: previous.markPrice,
    marketPriceUpdatedAt: previous.marketPriceUpdatedAt ?? null,
    pnl: previous.pnl
  };
};

const reconcilePositions = (current: PositionItem[], incoming: PositionItem[]) => {
  if (current.length === 0) {
    return incoming;
  }
  if (incoming.length === 0) {
    return current.some((position) => Math.abs(position.quantity) <= 1e-9)
      ? current
      : incoming;
  }

  const currentById = new Map(current.map((position) => [position.id, position]));
  const incomingById = new Map(incoming.map((position) => [position.id, position]));
  const nextIds: string[] = [];

  for (const position of current) {
    if (incomingById.has(position.id) || Math.abs(position.quantity) <= 1e-9) {
      nextIds.push(position.id);
    }
  }
  for (const position of incoming) {
    if (!currentById.has(position.id)) {
      nextIds.push(position.id);
    }
  }

  let changed = nextIds.length !== current.length;
  const nextPositions = nextIds.map((id, index) => {
    const previous = currentById.get(id) ?? null;
    const latest = incomingById.get(id);
    if (!latest) {
      changed = true;
      return previous as PositionItem;
    }
    if (!previous) {
      changed = true;
      return latest;
    }
    if (current[index]?.id !== id) {
      changed = true;
    }
    const merged = mergePositionSnapshot(previous, latest);
    if (positionsEqual(previous, merged)) {
      return previous;
    }
    changed = true;
    return merged;
  });

  return changed ? nextPositions : current;
};

const computeFloatingPnl = (position: PositionItem, rawMarkPrice: number) => {
  const absQuantity = Math.abs(position.quantity ?? 0);
  if (!absQuantity) {
    return 0;
  }
  const directionSign = position.direction === 'short' ? -1 : 1;
  const markPrice =
    normalizePriceByTick(rawMarkPrice, position.symbol, {
      // 仅按 tickSize 对齐，不进行基于参考价格的尺度变化，避免 PnL 误差
      allowDownscale: false
    }) ?? rawMarkPrice;
  const multiplier = position.multiplier ?? getTickValue(position.symbol) ?? 1;
  const raw = (markPrice - position.avgPrice) * absQuantity * multiplier * directionSign;
  return Number(raw.toFixed(2));
};

const matchesContractSelector = (position: PositionItem, update: PositionPricingUpdate): boolean => {
  if (update.contractId != null) {
    return position.contractId === update.contractId;
  }
  const localSymbol = normalizeOptionalSymbol(update.localSymbol);
  if (localSymbol) {
    return normalizeOptionalSymbol(position.localSymbol) === localSymbol;
  }
  return false;
};

const resolvePricingTargets = (
  positions: PositionItem[],
  update: PositionPricingUpdate
): PositionItem[] => {
  if (update.contractId != null || normalizeOptionalSymbol(update.localSymbol)) {
    return positions.filter((position) => matchesContractSelector(position, update));
  }

  const normalized = normalizeSymbol(update.symbol);
  const normalizedRoot = extractRootSymbol(normalized);
  const exactMatches = positions.filter((position) => {
    const positionSymbol = normalizeSymbol(position.symbol);
    const positionLocalSymbol = normalizeOptionalSymbol(position.localSymbol);
    return positionSymbol === normalized || positionLocalSymbol === normalized;
  });
  if (exactMatches.length === 1) {
    return exactMatches;
  }
  if (exactMatches.length > 1) {
    const contractSpecificMatches = exactMatches.filter(
      (position) => position.contractId != null || Boolean(normalizeOptionalSymbol(position.localSymbol))
    );
    return contractSpecificMatches.length > 1 ? [] : exactMatches;
  }

  const rootMatches = positions.filter((position) => {
    const positionSymbol = normalizeSymbol(position.symbol);
    if (!normalizedRoot) {
      return false;
    }
    const positionRoot = extractRootSymbol(positionSymbol);
    return Boolean(positionRoot && positionRoot === normalizedRoot);
  });

  const contractSpecificMatches = rootMatches.filter(
    (position) => position.contractId != null || Boolean(normalizeOptionalSymbol(position.localSymbol))
  );
  return contractSpecificMatches.length > 1 ? [] : rootMatches;
};

type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

interface AccountState {
  summary: AccountSummary | null;
  positions: PositionItem[];
  summariesByAccount: Record<string, AccountSummary>;
  positionsByAccount: Record<string, PositionItem[]>;
  selectedAccountId: string | null;
  status: RequestStatus;
  error?: string;
  serviceWarning: string | null;
}

const initialState: AccountState = {
  summary: null,
  positions: [],
  summariesByAccount: {},
  positionsByAccount: {},
  selectedAccountId: null,
  status: 'idle',
  serviceWarning: null
};

const accountSlice = createSlice({
  name: 'account',
  initialState,
  reducers: {
    setAccountSummary(state, action: PayloadAction<AccountSummary>) {
      const accountId = action.payload.accountId.trim();
      // Older degraded responses used DEMO as if it were a broker account.
      // Remove that synthetic identity as soon as the corrected empty fallback
      // or any real account snapshot arrives, including during Vite HMR sessions.
      if (accountId !== 'DEMO') {
        delete state.summariesByAccount.DEMO;
        delete state.positionsByAccount.DEMO;
        if (state.selectedAccountId === 'DEMO') {
          const replacement = Object.values(state.summariesByAccount)[0] ?? null;
          state.selectedAccountId = replacement?.accountId ?? null;
          state.summary = replacement;
          state.positions = replacement
            ? state.positionsByAccount[replacement.accountId] ?? []
            : [];
        }
      }
      if (!accountId) {
        return;
      }
      state.summariesByAccount[accountId] = action.payload;
      if (!state.selectedAccountId || state.selectedAccountId === accountId) {
        state.selectedAccountId = accountId;
        state.summary = action.payload;
        state.positions = state.positionsByAccount[accountId] ?? state.positions;
      }
    },
    setPositions(state, action: PayloadAction<PositionItem[]>) {
      const next = reconcilePositions(state.positions, action.payload);
      if (next !== state.positions) {
        state.positions = next;
      }
    },
    setAccountPositions(
      state,
      action: PayloadAction<{ accountId: string; positions: PositionItem[] }>
    ) {
      const accountId = action.payload.accountId.trim();
      if (!accountId) {
        return;
      }
      const positions = action.payload.positions.filter((position) => {
        const positionAccountId = position.accountId?.trim();
        return !positionAccountId || positionAccountId === accountId;
      });
      const next = reconcilePositions(state.positionsByAccount[accountId] ?? [], positions);
      state.positionsByAccount[accountId] = next;
      state.selectedAccountId = state.selectedAccountId ?? accountId;
      if (state.selectedAccountId === accountId) {
        state.positions = next;
      }
    },
    selectAccount(state, action: PayloadAction<string>) {
      const accountId = action.payload;
      const summary = state.summariesByAccount[accountId];
      if (!summary) {
        return;
      }
      state.selectedAccountId = accountId;
      state.summary = summary;
      state.positions = state.positionsByAccount[accountId] ?? [];
    },
    setAccountServiceWarning(state, action: PayloadAction<string | null | undefined>) {
      state.serviceWarning = action.payload ?? null;
    },
    updateAccountSummary(state, action: PayloadAction<Partial<AccountSummary>>) {
      if (!state.summary) {
        return;
      }
      state.summary = { ...state.summary, ...action.payload };
      state.summariesByAccount[state.summary.accountId] = state.summary;
    },
    upsertPosition(state, action: PayloadAction<PositionItem>) {
      const index = state.positions.findIndex((position) => position.id === action.payload.id);
      if (index === -1) {
        state.positions.push(action.payload);
        return;
      }
      state.positions[index] = action.payload;
    },
    updatePositionPricing(
      state,
      action: PayloadAction<PositionPricingUpdate>
    ) {
      const { symbol, price, updatedAt } = action.payload;
      if (!symbol) {
        return;
      }
      if (!isFiniteNumber(price)) {
        return;
      }
      for (const position of resolvePricingTargets(state.positions, action.payload)) {
        position.markPrice = price;
        position.marketPriceUpdatedAt = updatedAt ?? position.marketPriceUpdatedAt ?? null;
        position.pnl = computeFloatingPnl(position, price);
      }
    },
    updatePositionPricingBatch(
      state,
      action: PayloadAction<PositionPricingUpdate[]>
    ) {
      for (const entry of action.payload) {
        const { symbol, price, pnl, updatedAt } = entry;
        if (!symbol || !isFiniteNumber(price)) {
          continue;
        }
        for (const position of resolvePricingTargets(state.positions, entry)) {
          const nextUpdatedAt = updatedAt ?? position.marketPriceUpdatedAt ?? null;
          const nextPnl = isFiniteNumber(pnl) ? pnl : computeFloatingPnl(position, price);
          if (
            position.markPrice === price &&
            (position.marketPriceUpdatedAt ?? null) === nextUpdatedAt &&
            position.pnl === nextPnl
          ) {
            continue;
          }
          position.markPrice = price;
          position.marketPriceUpdatedAt = nextUpdatedAt;
          position.pnl = nextPnl;
        }
      }
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(initializeDashboard.pending, (state) => {
        state.status = 'loading';
        state.error = undefined;
      })
      .addCase(initializeDashboard.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.summary = action.payload.snapshot.account;
        state.positions = action.payload.snapshot.positions;
        if (state.summary) {
          state.summariesByAccount[state.summary.accountId] = state.summary;
          state.selectedAccountId = state.selectedAccountId ?? state.summary.accountId;
        }
        if (state.selectedAccountId) {
          state.positionsByAccount[state.selectedAccountId] = state.positions;
        }
        state.serviceWarning = action.payload.snapshot.accountWarning ?? null;
      })
      .addCase(initializeDashboard.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.error.message;
      });
  }
});

export const {
  setAccountSummary,
  setPositions,
  setAccountPositions,
  selectAccount,
  setAccountServiceWarning,
  updateAccountSummary,
  upsertPosition,
  updatePositionPricing,
  updatePositionPricingBatch
} = accountSlice.actions;

export default accountSlice.reducer;
