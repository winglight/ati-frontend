import { positionPriceStyle } from '@utils/positionPriceColors';
import { displayedPositionStop } from '@pages/dashboardExitTargets';
import {wt, useWorkbenchLocale} from '@i18n/workbench';
import PositionDetailModal from '@components/modals/PositionDetailModal';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent
} from 'react';
import { useTranslation } from '@i18n';
import styles from './PositionsPanel.module.css';
import tableStyles from '@features/workbench/WorkspaceTable.module.css';
import { subscribeWebSocket, type WebSocketSubscription } from '@services/websocketHub';
import { normalizeTickerPayload } from '@services/marketNormalization';
import type {
  MarketTickerSnapshot,
  PositionItem,
  SymbolInfo,
  WatchlistGroup
} from '../types';
import { formatPriceWithTick } from '../utils/priceFormatting';
import type { StrategyPositionExitSummary } from '@services/riskApi';

type PositionExitTarget = { sl: number | null; tp: number | null; strategyPositions?: StrategyPositionExitSummary[] };

type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

type WatchlistQuoteSnapshot = MarketTickerSnapshot;

type WatchlistColumnKey =
  | 'last'
  | 'change'
  | 'changePercent'
  | 'extPercent'
  | 'bid'
  | 'ask'
  | 'close'
  | 'midPrice'
  | 'spread'
  | 'lastSize'
  | 'open'
  | 'high'
  | 'low';

type WatchlistColumnKind = 'price' | 'number' | 'percent';

interface WatchlistColumnOption {
  key: WatchlistColumnKey;
  label: string;
  kind: WatchlistColumnKind;
  signed?: boolean;
  aliases: string[];
}

const WATCHLIST_COLUMN_OPTIONS: WatchlistColumnOption[] = [
  {
    key: 'last',
    label: 'Last',
    kind: 'price',
    aliases: ['last', 'last_price', 'lastPrice', 'price', 'trade_price', 'mark', 'mark_price']
  },
  {
    key: 'change',
    label: 'Chg',
    kind: 'price',
    signed: true,
    aliases: ['change', 'chg', 'price_change', 'change_value']
  },
  {
    key: 'changePercent',
    label: 'Chg%',
    kind: 'percent',
    signed: true,
    aliases: ['changePercent', 'change_percent', 'chg_percent', 'chgPercent']
  },
  {
    key: 'extPercent',
    label: 'Ext%',
    kind: 'percent',
    signed: true,
    aliases: [
      'extPercent',
      'ext_percent',
      'extendedPercent',
      'extended_percent',
      'extendedChangePercent',
      'extended_change_percent',
      'preMarketChangePercent',
      'pre_market_change_percent',
      'postMarketChangePercent',
      'post_market_change_percent'
    ]
  },
  {
    key: 'bid',
    label: 'Bid',
    kind: 'price',
    aliases: ['bid', 'bid_price', 'bidPrice']
  },
  {
    key: 'ask',
    label: 'Ask',
    kind: 'price',
    aliases: ['ask', 'ask_price', 'askPrice']
  },
  {
    key: 'close',
    label: 'Close',
    kind: 'price',
    aliases: ['close', 'close_price', 'closePrice']
  },
  {
    key: 'midPrice',
    label: 'Mid',
    kind: 'price',
    aliases: ['midPrice', 'mid_price', 'mid', 'mark', 'mark_price']
  },
  {
    key: 'spread',
    label: 'Spread',
    kind: 'price',
    aliases: ['spread', 'bid_ask_spread', 'bidAskSpread']
  },
  {
    key: 'lastSize',
    label: 'Size',
    kind: 'number',
    aliases: ['lastSize', 'last_size', 'size', 'volume']
  },
  {
    key: 'open',
    label: 'Open',
    kind: 'price',
    aliases: ['open', 'open_price', 'openPrice']
  },
  {
    key: 'high',
    label: 'High',
    kind: 'price',
    aliases: ['high', 'high_price', 'highPrice']
  },
  {
    key: 'low',
    label: 'Low',
    kind: 'price',
    aliases: ['low', 'low_price', 'lowPrice']
  }
];

const WATCHLIST_COLUMN_OPTION_MAP = Object.fromEntries(
  WATCHLIST_COLUMN_OPTIONS.map((option) => [option.key, option])
) as Record<WatchlistColumnKey, WatchlistColumnOption>;

const WATCHLIST_DEFAULT_COLUMNS: WatchlistColumnKey[] = ['last', 'change', 'changePercent', 'extPercent'];
const WATCHLIST_COLUMNS_STORAGE_KEY = 'dashboard.watchlist.columns.v1';
const WATCHLIST_WS_NAME = 'watchlist-ticker';
const WATCHLIST_QUOTE_FLUSH_INTERVAL_MS = 500;
const WATCHLIST_GROUP_DRAG_TYPE = 'application/x-ati-watchlist-group';
const WATCHLIST_ITEM_DRAG_TYPE = 'application/x-ati-watchlist-item';

const WATCHLIST_QUOTE_FIELDS: Array<keyof WatchlistQuoteSnapshot> = [
  'symbol',
  'bid',
  'ask',
  'last',
  'lastSize',
  'close',
  'midPrice',
  'spread',
  'change',
  'changePercent',
  'updatedAt'
];

const watchlistQuoteChanged = (
  previous: WatchlistQuoteSnapshot | undefined,
  next: WatchlistQuoteSnapshot
): boolean => {
  if (!previous) {
    return true;
  }
  return WATCHLIST_QUOTE_FIELDS.some((field) => previous[field] !== next[field]);
};

interface PositionsPanelProps {
  exactExitTargets?: boolean;
  onOpenPositionDetail?: () => void;
  watchlistOnly?: boolean;
  deploymentId?: number | null;
  compact?: boolean;
  positions: PositionItem[];
  positionAccounts?: Array<{ accountId: string; label: string }>;
  selectedPositionAccountId?: string | null;
  onSelectPositionAccount?: (accountId: string) => void;
  symbols?: SymbolInfo[];
  exitTargets?: Record<string, PositionExitTarget>;
  exitAtrValues?: Record<string, number | null>;
  onSelectSymbol: (symbol: string) => void;
  onConfigureRiskRule: (position: PositionItem) => void;
  onQuickClosePosition?: (symbol: string, position: PositionItem) => void;
  onQuickReversePosition?: (symbol: string, position: PositionItem) => void;
  quickCloseStatus?: RequestStatus;
  quickCloseError?: string | null;
  quickReverseStatus?: RequestStatus;
  quickReverseError?: string | null;
  watchlistGroups?: WatchlistGroup[];
  watchlistStatus?: RequestStatus;
  watchlistError?: string | null;
  watchlistSaving?: boolean;
  onCreateWatchlistGroup?: (name: string) => void;
  onRenameWatchlistGroup?: (groupId: string, name: string) => void;
  onDeleteWatchlistGroup?: (groupId: string) => void;
  onReorderWatchlistGroups?: (groupIds: string[]) => void;
  onAddWatchlistItem?: (groupId: string, symbol: string) => void;
  onUpdateWatchlistItem?: (itemId: string, symbol: string) => void;
  onDeleteWatchlistItem?: (itemId: string) => void;
  onMoveWatchlistItem?: (itemId: string, targetGroupId: string, targetIndex: number) => void;
  watchlistTokenProvider?: () => string | null;
}

const resolveTickSize = (symbol: string, symbols?: SymbolInfo[]) => {
  if (!symbols?.length) {
    return undefined;
  }
  const normalized = symbol.toUpperCase();
  const direct = symbols.find((item) => item.symbol.toUpperCase() === normalized);
  if (direct?.tickSize) {
    return direct.tickSize;
  }
  const root = normalized.replace(/\d+.*/, '');
  return symbols.find((item) => item.symbol.toUpperCase() === root)?.tickSize ?? undefined;
};

const formatPercent = (value: number | null): string => {
  if (value === null || Number.isNaN(value)) {
    return '—';
  }
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
};

const getRowDropPosition = (event: DragEvent): 'before' | 'after' => {
  const { top, height } = event.currentTarget.getBoundingClientRect();
  return event.clientY < top + height / 2 ? 'before' : 'after';
};

const coerceNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
};

const isWatchlistColumnKey = (value: unknown): value is WatchlistColumnKey =>
  typeof value === 'string' && value in WATCHLIST_COLUMN_OPTION_MAP;

const loadInitialWatchlistColumns = (): WatchlistColumnKey[] => {
  if (typeof window === 'undefined') {
    return [...WATCHLIST_DEFAULT_COLUMNS];
  }
  try {
    const raw = window.localStorage.getItem(WATCHLIST_COLUMNS_STORAGE_KEY);
    if (!raw) {
      return [...WATCHLIST_DEFAULT_COLUMNS];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [...WATCHLIST_DEFAULT_COLUMNS];
    }
    const normalized = parsed.filter(isWatchlistColumnKey).slice(0, WATCHLIST_DEFAULT_COLUMNS.length);
    if (normalized.length !== WATCHLIST_DEFAULT_COLUMNS.length) {
      return [...WATCHLIST_DEFAULT_COLUMNS];
    }
    return normalized;
  } catch (_error) {
    return [...WATCHLIST_DEFAULT_COLUMNS];
  }
};

const formatSignedValue = (value: number, text: string, signed = false): string => {
  if (!signed) {
    return text;
  }
  if (value > 0) {
    return `+${text}`;
  }
  if (value < 0) {
    return `-${text}`;
  }
  return text;
};

interface PositionCardProps {
  position: PositionItem;
  index: number;
  symbols?: SymbolInfo[];
  target: PositionExitTarget | null;
  atrValue: number | null;
  onSelectSymbol: (symbol: string) => void;
  onConfigureRiskRule: (position: PositionItem) => void;
  onQuickClosePosition?: (symbol: string, position: PositionItem) => void;
  onQuickReversePosition?: (symbol: string, position: PositionItem) => void;
  isClosingPosition: boolean;
  isReversingPosition: boolean;
  quickActionError: string | null;
  markPriceLabel: string;
  avgPriceLabel: string;
  configureRiskLabel: string;
  quickCloseLabel: string;
  quickClosingLabel: string;
  quickReverseLabel: string;
  quickReversingLabel: string;
}

const PositionCard = memo(function PositionCard({
  position,
  index,
  symbols,
  target,
  atrValue,
  onSelectSymbol,
  onConfigureRiskRule,
  onQuickClosePosition,
  onQuickReversePosition,
  isClosingPosition,
  isReversingPosition,
  quickActionError,
  markPriceLabel,
  avgPriceLabel,
  configureRiskLabel,
  quickCloseLabel,
  quickClosingLabel,
  quickReverseLabel,
  quickReversingLabel
}: PositionCardProps) {
  const { t } = useTranslation();
  const quantityValue = position.quantity ?? 0;
  const hasPosition = Math.abs(quantityValue) > 0;
  const absoluteQuantity = Math.abs(quantityValue);
  const avgPrice = position.avgPrice ?? 0;
  const notional =
    absoluteQuantity && avgPrice
      ? absoluteQuantity * avgPrice * (position.multiplier ?? 1)
      : null;
  const pnlPercent = notional ? (position.pnl / notional) * 100 : null;
  const formattedPnlPercent = formatPercent(pnlPercent);
  const pnlPercentLabel = formattedPnlPercent === '—' ? '—' : `(${formattedPnlPercent})`;
  const localSymbolLabel =
    position.localSymbol && position.localSymbol.trim().toUpperCase() !== position.symbol.trim().toUpperCase()
      ? position.localSymbol.trim().toUpperCase()
      : null;
  const strategyPositions = target?.strategyPositions ?? [];
  const soleStrategy = strategyPositions.length === 1 &&
    hasPosition && strategyPositions[0].position_qty === quantityValue
    ? strategyPositions[0]
    : null;
  const tickSize = resolveTickSize(position.symbol, symbols);
  const markPrice = formatPriceWithTick(position.markPrice, position.symbol, { tickSize });

  const renderAtr = (row?: StrategyPositionExitSummary) => (
    <div className={styles.atrValuePill} title={t('dashboard.positions.labels.current_atr')}>
      <span className={styles.atrLabel}>ATR{row?.atr_timeframe ? ` ${row.atr_timeframe}` : ''}</span>
      <span>
        {row ? (row.atr_value == null ? '—' : row.atr_value.toFixed(2)) : formatPriceWithTick(atrValue, position.symbol, {
          tickSize, reference: position.markPrice ?? undefined, allowDownscale: true
        })}
      </span>
    </div>
  );

  return (
    <article className={styles.positionCard}>
      <div className={styles.positionHeader}>
        <div className={styles.positionHeaderMain}>
          <button
            type="button"
            className={`${styles.symbolButton} ${
              position.direction === 'long' ? styles.symbolButtonLong : styles.symbolButtonShort
            }`}
            onClick={() => onSelectSymbol(position.symbol)}
          >
            {position.symbol}
          </button>
          {localSymbolLabel ? <span className={styles.localSymbolBadge}>{localSymbolLabel}</span> : null}
          <div className={styles.inlineSummary}>
            <span className={styles.inlineQuantity}>{position.quantity.toLocaleString()}</span>
            <span
              className={`${styles.inlinePnl} ${
                position.pnl >= 0 ? styles.pnlPositive : styles.pnlNegative
              }`}
            >
              <span className={styles.pnlAmount}>{position.pnl.toFixed(2)}</span>
              <span className={styles.pnlPercent}>{pnlPercentLabel}</span>
            </span>
          </div>
        </div>
        <button
          type="button"
          className={styles.riskButtonInline}
          onClick={() => onConfigureRiskRule(position)}
        >
          {configureRiskLabel}
        </button>
      </div>
      {!soleStrategy && <div className={styles.positionDetails}>
        <div className={styles.detailItem}>
          <span className={styles.detailLabel}>{markPriceLabel}</span>
          <span className={styles.detailValue} style={positionPriceStyle('latest', position.markPrice)}>{markPrice}</span>
        </div>
        <div className={styles.detailItem}>
          <span className={styles.detailLabel}>{avgPriceLabel}</span>
          <span className={styles.detailValue} style={positionPriceStyle('cost', position.avgPrice)}>
            {formatPriceWithTick(position.avgPrice, position.symbol, {
              tickSize: resolveTickSize(position.symbol, symbols),
              reference: position.markPrice ?? undefined,
              allowDownscale: true
            })}
          </span>
        </div>
        {hasPosition ? (
          <>
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>{t('dashboard.positions.labels.sl_price')}</span>
              <span className={styles.detailValue} style={positionPriceStyle('stopLoss', target?.sl)}>
                {formatPriceWithTick(target?.sl ?? null, position.symbol, {
                  tickSize: resolveTickSize(position.symbol, symbols)
                })}
              </span>
            </div>
            <div className={styles.detailItem}>
              <span className={styles.detailLabel}>{t('dashboard.positions.labels.tp_price')}</span>
              <span className={styles.detailValue} style={positionPriceStyle('takeProfit', target?.tp)}>
                {formatPriceWithTick(target?.tp ?? null, position.symbol, {
                  tickSize: resolveTickSize(position.symbol, symbols)
                })}
              </span>
            </div>
          </>
        ) : null}
      </div>}
      {strategyPositions.length ? (
        <div className={soleStrategy ? undefined : styles.strategyPositions}>
          {strategyPositions.map((row) => (
            <div key={row.position_id} className={styles.strategyPosition}>
              <span className={styles.detailLabel}>{row.strategy_name} · #{row.deployment_id} · {row.position_qty}</span>
              <div className={styles.positionDetails}>
                <div className={styles.detailItem}><span className={styles.detailLabel}>{markPriceLabel}</span>
                  <span className={styles.detailValue} style={positionPriceStyle('latest', position.markPrice)}>{markPrice}</span></div>
                <div className={styles.detailItem}><span className={styles.detailLabel}>{avgPriceLabel}</span>
                  <span className={styles.detailValue} style={positionPriceStyle('cost', row.avg_cost)}>{formatPriceWithTick(row.avg_cost, position.symbol)}</span></div>
                <div className={styles.detailItem}><span className={styles.detailLabel}>{t('dashboard.positions.labels.initial_sl_price')}</span>
                  <span className={styles.detailValue} style={positionPriceStyle('stopLoss', row.initial_stop_loss_price ?? null)}>{formatPriceWithTick(row.initial_stop_loss_price ?? null, position.symbol)}</span></div>
                <div className={styles.detailItem}><span className={styles.detailLabel}>{t('dashboard.positions.labels.current_sl_price')}</span>
                  <span className={styles.detailValue} style={positionPriceStyle('stopLoss', row.stop_loss_price)}>{formatPriceWithTick(row.stop_loss_price, position.symbol)}</span></div>
                <div className={styles.detailItem}><span className={styles.detailLabel}>{t('dashboard.positions.labels.tp_trigger_price')}</span>
                  <span className={styles.detailValue} style={positionPriceStyle('takeProfit', row.take_profit_price)}>{formatPriceWithTick(row.take_profit_price, position.symbol)}</span></div>
                <div className={styles.detailItem}><span className={styles.detailLabel}>{t('dashboard.positions.labels.entry_atr')}</span>
                  <span className={styles.detailValue}>{row.entry_atr_value == null ? '—' : row.entry_atr_value.toFixed(2)}</span></div>
              </div>
              {!soleStrategy && <div className={styles.cardFooter}>{renderAtr(row)}</div>}
            </div>
          ))}
        </div>
      ) : null}
      <div className={styles.cardFooter}>
        {(onQuickClosePosition || onQuickReversePosition) && (
          <div className={styles.quickActions}>
            {onQuickClosePosition && (
              <button
                type="button"
                className={styles.quickButton}
                onClick={() => onQuickClosePosition(position.symbol, position)}
                disabled={isClosingPosition || isReversingPosition}
              >
                {isClosingPosition ? quickClosingLabel : quickCloseLabel}
              </button>
            )}
            {onQuickReversePosition && (
              <button
                type="button"
                className={styles.quickButton}
                onClick={() => onQuickReversePosition(position.symbol, position)}
                disabled={isClosingPosition || isReversingPosition}
              >
                {isReversingPosition ? quickReversingLabel : quickReverseLabel}
              </button>
            )}
          </div>
        )}
        {quickActionError && index === 0 ? (
          <div className={styles.quickError} role="alert">
            {quickActionError}
          </div>
        ) : null}
        {soleStrategy ? renderAtr(soleStrategy) : !strategyPositions.length && renderAtr()}
      </div>
    </article>
  );
});

function PositionsPanel({
  compact = false,
  watchlistOnly = false,
  deploymentId,
  positions,
  positionAccounts = [],
  selectedPositionAccountId,
  onSelectPositionAccount,
  symbols,
  exitTargets = {},
  exactExitTargets = false,
  onOpenPositionDetail,
  exitAtrValues = {},
  onSelectSymbol,
  onConfigureRiskRule,
  onQuickClosePosition,
  onQuickReversePosition,
  quickCloseStatus = 'idle',
  quickCloseError,
  quickReverseStatus = 'idle',
  quickReverseError,
  watchlistGroups = [],
  watchlistStatus = 'idle',
  watchlistError = null,
  watchlistSaving = false,
  onCreateWatchlistGroup,
  onRenameWatchlistGroup,
  onDeleteWatchlistGroup,
  onReorderWatchlistGroups,
  onAddWatchlistItem,
  onUpdateWatchlistItem,
  onDeleteWatchlistItem,
  onMoveWatchlistItem,
  watchlistTokenProvider
}: PositionsPanelProps) {
  useWorkbenchLocale();
  const { t } = useTranslation();
  const [detailPositionId, setDetailPositionId] = useState<string | null>(null);

  const [watchlistColumns, setWatchlistColumns] = useState<WatchlistColumnKey[]>(
    loadInitialWatchlistColumns
  );
  const [watchlistQuotes, setWatchlistQuotes] = useState<Record<string, WatchlistQuoteSnapshot>>({});
  const [watchlistAddMenuOpen, setWatchlistAddMenuOpen] = useState(false);
  const [watchlistColumnsMenuOpen, setWatchlistColumnsMenuOpen] = useState(false);
  const [composerMode, setComposerMode] = useState<'none' | 'group' | 'symbol'>('none');
  const [composerGroupName, setComposerGroupName] = useState('');
  const [composerSymbol, setComposerSymbol] = useState('');
  const [composerGroupId, setComposerGroupId] = useState<string>('');
  const [editingGroup, setEditingGroup] = useState<{ groupId: string; value: string } | null>(null);
  const [editingItem, setEditingItem] = useState<{ itemId: string; value: string } | null>(null);
  const [rowDropTarget, setRowDropTarget] = useState<{ itemId: string; position: 'before' | 'after' } | null>(null);
  const [pendingAddedItem, setPendingAddedItem] = useState<{ groupId: string; symbol: string } | null>(null);

  const addedItemRowRef = useRef<HTMLDivElement | null>(null);
  const watchlistToolbarRef = useRef<HTMLDivElement | null>(null);
  const watchlistSocketRef = useRef<WebSocketSubscription | null>(null);
  const watchlistSubscribedTopicsRef = useRef<string[]>([]);
  const watchlistDesiredSymbolsRef = useRef<string[]>([]);
  const pendingWatchlistQuotesRef = useRef<Record<string, WatchlistQuoteSnapshot>>({});
  const watchlistQuoteFlushTimerRef = useRef<number | null>(null);
  const watchlistQuotesRef = useRef<Record<string, WatchlistQuoteSnapshot>>({});

  const isClosingPosition = quickCloseStatus === 'loading';
  const isReversingPosition = quickReverseStatus === 'loading';
  const quickActionError = quickCloseStatus === 'failed'
    ? quickCloseError ?? null
    : quickReverseStatus === 'failed'
      ? quickReverseError ?? null
      : null;

  const watchlistBusy = watchlistStatus === 'loading' || watchlistSaving;

  useEffect(() => {
    if (watchlistBusy || !pendingAddedItem) return;
    addedItemRowRef.current?.scrollIntoView({ block: 'nearest' });
    setPendingAddedItem(null);
  }, [watchlistBusy, pendingAddedItem]);

  const positionAccountTabs = positionAccounts.length > 1 ? (
    <div className={styles.headerTabs}>
      <div className={styles.productTabs} role="tablist" aria-label={t('dashboard.positions.tabs.positions', '持仓')}>
        {positionAccounts.map((item) => {
          const active = item.accountId === selectedPositionAccountId;
          return (
            <button
              key={item.accountId}
              type="button"
              role="tab"
              aria-selected={active}
              title={item.accountId}
              className={`${styles.productTab} ${active ? styles.productTabActive : ''}`.trim()}
              onClick={() => onSelectPositionAccount?.(item.accountId)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  const sortedWatchlistGroups = useMemo(
    () => [...watchlistGroups].sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name)),
    [watchlistGroups]
  );

  const manualWatchlistGroups = useMemo(
    () => sortedWatchlistGroups.filter((group) => group.groupType === 'manual'),
    [sortedWatchlistGroups]
  );

  const sortedPositions = useMemo(() => {
    return [...positions].sort((left, right) => {
      const leftHasPosition = Math.abs(left.quantity ?? 0) > 1e-9;
      const rightHasPosition = Math.abs(right.quantity ?? 0) > 1e-9;
      if (leftHasPosition !== rightHasPosition) {
        return leftHasPosition ? -1 : 1;
      }
      return left.symbol.localeCompare(right.symbol, undefined, { sensitivity: 'base' });
    });
  }, [positions]);

  const watchlistSymbols = useMemo(() => {
    const seen = new Set<string>();
    for (const group of sortedWatchlistGroups) {
      for (const item of group.items) {
        const symbol = item.symbol.trim().toUpperCase();
        if (symbol) {
          seen.add(symbol);
        }
      }
    }
    return Array.from(seen);
  }, [sortedWatchlistGroups]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    window.localStorage.setItem(WATCHLIST_COLUMNS_STORAGE_KEY, JSON.stringify(watchlistColumns));
  }, [watchlistColumns]);

  useEffect(() => {
    if (!watchlistAddMenuOpen && !watchlistColumnsMenuOpen) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (!watchlistToolbarRef.current) {
        return;
      }
      if (watchlistToolbarRef.current.contains(event.target as Node)) {
        return;
      }
      setWatchlistAddMenuOpen(false);
      setWatchlistColumnsMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [watchlistAddMenuOpen, watchlistColumnsMenuOpen]);

  useEffect(() => {
    setWatchlistQuotes((previous) => {
      const next: Record<string, WatchlistQuoteSnapshot> = {};
      for (const symbol of watchlistSymbols) {
        const cached = previous[symbol];
        if (cached) {
          next[symbol] = cached;
        }
      }
      if (Object.keys(next).length === Object.keys(previous).length) {
        return previous;
      }
      return next;
    });
  }, [watchlistSymbols]);

  useEffect(() => {
    watchlistQuotesRef.current = watchlistQuotes;
  }, [watchlistQuotes]);

  const syncWatchlistSubscriptions = useCallback((symbols: string[]) => {
    const socket = watchlistSocketRef.current;
    if (!socket?.isOpen()) {
      return;
    }
    const desiredTopics = symbols.map((symbol) => `market.ticker-${symbol}`);
    const previousTopics = watchlistSubscribedTopicsRef.current;
    const previousTopicSet = new Set(previousTopics);
    const desiredTopicSet = new Set(desiredTopics);

    for (const topic of previousTopics) {
      if (!desiredTopicSet.has(topic)) {
        socket.send({
          action: 'unsubscribe',
          topics: [topic]
        });
      }
    }

    for (const symbol of symbols) {
      const topic = `market.ticker-${symbol}`;
      if (previousTopicSet.has(topic)) {
        continue;
      }
      socket.send({
        action: 'subscribe',
        topics: [topic],
        symbol
      });
    }

    watchlistSubscribedTopicsRef.current = desiredTopics;
  }, []);

  const flushWatchlistQuotes = useCallback(() => {
    watchlistQuoteFlushTimerRef.current = null;
    const pending = pendingWatchlistQuotesRef.current;
    pendingWatchlistQuotesRef.current = {};
    const pendingSymbols = Object.keys(pending);
    if (pendingSymbols.length === 0) {
      return;
    }
    setWatchlistQuotes((previous) => {
      let changed = false;
      const next = { ...previous };
      for (const symbol of pendingSymbols) {
        const quote = pending[symbol];
        if (!quote || !watchlistQuoteChanged(previous[symbol], quote)) {
          continue;
        }
        next[symbol] = quote;
        changed = true;
      }
      return changed ? next : previous;
    });
  }, []);

  const queueWatchlistQuote = useCallback((symbol: string, quote: WatchlistQuoteSnapshot) => {
    pendingWatchlistQuotesRef.current[symbol] = quote;
    if (watchlistQuoteFlushTimerRef.current !== null) {
      return;
    }
    watchlistQuoteFlushTimerRef.current = window.setTimeout(flushWatchlistQuotes, WATCHLIST_QUOTE_FLUSH_INTERVAL_MS);
  }, [flushWatchlistQuotes]);

  const teardownWatchlistSocket = useCallback(() => {
    const socket = watchlistSocketRef.current;
    if (socket?.isOpen() && watchlistSubscribedTopicsRef.current.length > 0) {
      socket.send({
        action: 'unsubscribe',
        topics: watchlistSubscribedTopicsRef.current
      });
    }
    watchlistSubscribedTopicsRef.current = [];
    pendingWatchlistQuotesRef.current = {};
    if (watchlistQuoteFlushTimerRef.current !== null) {
      window.clearTimeout(watchlistQuoteFlushTimerRef.current);
      watchlistQuoteFlushTimerRef.current = null;
    }
    watchlistSocketRef.current?.dispose();
    watchlistSocketRef.current = null;
  }, []);

  useEffect(() => {
    watchlistDesiredSymbolsRef.current = watchlistSymbols;
    const shouldStream = (!compact || watchlistOnly) &&
      watchlistSymbols.length > 0 &&
      typeof watchlistTokenProvider === 'function' &&
      Boolean(watchlistTokenProvider());

    if (!shouldStream) {
      teardownWatchlistSocket();
      return;
    }

    if (!watchlistSocketRef.current) {
      watchlistSocketRef.current = subscribeWebSocket({
        name: WATCHLIST_WS_NAME,
        tokenProvider: watchlistTokenProvider,
        onOpen: () => {
          syncWatchlistSubscriptions(watchlistDesiredSymbolsRef.current);
        },
        onMessage: (raw) => {
          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return;
          }
          const eventName = typeof payload.event === 'string' ? payload.event : '';
          if (payload.type !== 'event' || !eventName.startsWith('market.ticker')) {
            return;
          }
          const ticker = normalizeTickerPayload(payload.payload, null);
          if (!ticker?.symbol) {
            return;
          }
          const normalizedSymbol = ticker.symbol.trim().toUpperCase();
          if (!normalizedSymbol) {
            return;
          }
          const desiredSymbols = new Set(watchlistDesiredSymbolsRef.current);
          if (!desiredSymbols.has(normalizedSymbol)) {
            return;
          }
          queueWatchlistQuote(normalizedSymbol, {
            ...watchlistQuotesRef.current[normalizedSymbol],
            ...ticker,
            symbol: normalizedSymbol
          });
        }
      });
    }

    syncWatchlistSubscriptions(watchlistSymbols);
    return () => teardownWatchlistSocket();
  }, [
    queueWatchlistQuote,
    syncWatchlistSubscriptions,
    teardownWatchlistSocket,
    watchlistSymbols,
    watchlistTokenProvider, compact, watchlistOnly
  ]);

  useEffect(() => () => {
    teardownWatchlistSocket();
  }, [teardownWatchlistSocket]);

  const reorderGroupToTarget = (sourceGroupId: string, targetGroupId: string) => {
    if (!onReorderWatchlistGroups || sourceGroupId === targetGroupId) {
      return;
    }
    const ids = sortedWatchlistGroups.map((group) => group.id);
    const sourceIndex = ids.indexOf(sourceGroupId);
    const targetIndex = ids.indexOf(targetGroupId);
    if (sourceIndex < 0 || targetIndex < 0) {
      return;
    }
    const [moved] = ids.splice(sourceIndex, 1);
    ids.splice(targetIndex, 0, moved);
    onReorderWatchlistGroups(ids);
  };

  const moveItemToSlot = (itemId: string, group: WatchlistGroup, slot: number) => {
    const sourceIndex = group.items.findIndex((item) => item.id === itemId);
    // The API inserts after removing the dragged item from its source group.
    const targetIndex = sourceIndex >= 0 && sourceIndex < slot ? slot - 1 : slot;
    if (targetIndex !== sourceIndex) {
      onMoveWatchlistItem?.(itemId, group.id, targetIndex);
    }
  };

  const submitCreateGroup = () => {
    const trimmed = composerGroupName.trim();
    if (!trimmed || !onCreateWatchlistGroup) {
      return;
    }
    onCreateWatchlistGroup(trimmed);
    setComposerGroupName('');
    setComposerMode('none');
  };

  const submitAddSymbol = () => {
    const groupId = composerGroupId.trim();
    const symbol = composerSymbol.trim().toUpperCase();
    if (!groupId || !symbol || !onAddWatchlistItem) {
      return;
    }
    setPendingAddedItem({ groupId, symbol });
    onAddWatchlistItem(groupId, symbol);
    setComposerSymbol('');
    setComposerMode('none');
  };

  const submitRenameGroup = (group: WatchlistGroup) => {
    if (!editingGroup || editingGroup.groupId !== group.id) {
      return;
    }
    const trimmed = editingGroup.value.trim();
    setEditingGroup(null);
    if (!trimmed || trimmed === group.name || !onRenameWatchlistGroup) {
      return;
    }
    onRenameWatchlistGroup(group.id, trimmed);
  };

  const submitRenameItem = (itemId: string, currentSymbol: string) => {
    if (!editingItem || editingItem.itemId !== itemId || !onUpdateWatchlistItem) {
      setEditingItem(null);
      return;
    }
    const trimmed = editingItem.value.trim().toUpperCase();
    setEditingItem(null);
    if (!trimmed || trimmed === currentSymbol) {
      return;
    }
    onUpdateWatchlistItem(itemId, trimmed);
  };

  const updateWatchlistColumn = (index: number, key: WatchlistColumnKey) => {
    setWatchlistColumns((previous) => {
      if (index < 0 || index >= previous.length) {
        return previous;
      }
      if (previous[index] === key) {
        return previous;
      }
      const next = [...previous];
      next[index] = key;
      return next;
    });
  };

  const getQuoteForSymbol = (symbol: string): WatchlistQuoteSnapshot | null => {
    const normalized = symbol.trim().toUpperCase();
    return watchlistQuotes[normalized] ?? null;
  };

  const extractColumnValue = (
    quote: WatchlistQuoteSnapshot | null,
    option: WatchlistColumnOption
  ): number | null => {
    if (!quote) {
      return null;
    }
    const source = quote as unknown as Record<string, unknown>;
    for (const alias of option.aliases) {
      const value = coerceNumber(source[alias]);
      if (value !== null) {
        return value;
      }
    }

    if (option.key === 'change') {
      const last = coerceNumber(quote.last);
      const close = coerceNumber(quote.close);
      if (last !== null && close !== null) {
        return last - close;
      }
    }

    if (option.key === 'changePercent') {
      const change = coerceNumber(quote.change);
      const close = coerceNumber(quote.close);
      if (change !== null && close !== null && Math.abs(close) > 1e-9) {
        return (change / close) * 100;
      }
    }

    return null;
  };

  const formatColumnValue = (
    value: number | null,
    option: WatchlistColumnOption,
    symbol: string,
    quote: WatchlistQuoteSnapshot | null
  ): string => {
    if (value === null || Number.isNaN(value)) {
      return '—';
    }
    const signed = Boolean(option.signed);
    const absolute = signed ? Math.abs(value) : value;

    if (option.kind === 'percent') {
      const text = `${absolute.toFixed(2)}%`;
      return formatSignedValue(value, text, signed);
    }

    if (option.kind === 'price') {
      const reference = coerceNumber(quote?.last) ?? coerceNumber(quote?.close) ?? undefined;
      const priceText = formatPriceWithTick(absolute, symbol, {
        tickSize: resolveTickSize(symbol, symbols),
        reference,
        allowDownscale: true
      });
      return formatSignedValue(value, priceText, signed);
    }

    const maxFractionDigits = Math.abs(absolute) >= 100 ? 2 : 3;
    const text = absolute.toLocaleString(undefined, {
      maximumFractionDigits: maxFractionDigits
    });
    return formatSignedValue(value, text, signed);
  };

  const resolveColumnToneClass = (value: number | null, option: WatchlistColumnOption): string => {
    if (!option.signed || value === null || Math.abs(value) < 1e-9) {
      return '';
    }
    return value > 0 ? styles.valuePositive : styles.valueNegative;
  };

  const renderPositionsTab = () => {
    if (sortedPositions.length === 0) {
      return <div className={styles.emptyState}>{t('dashboard.positions.empty')}</div>;
    }
    const configureRiskLabel = t('dashboard.positions.configure_risk', 'Risk');
    const markPriceLabel = t('dashboard.positions.labels.mark_price', '最新价');
    const avgPriceLabel = t('dashboard.positions.labels.avg_price', '均价');
    const quickCloseLabel = t('dashboard.positions.quick.close', '平仓');
    const quickClosingLabel = t('dashboard.positions.quick.closing', '平仓中…');
    const quickReverseLabel = t('dashboard.positions.quick.reverse', '反手');
    const quickReversingLabel = t('dashboard.positions.quick.reversing', '反手中…');
    const symbolCounts = sortedPositions.reduce<Record<string, number>>((acc, position) => {
      const key = position.symbol.trim().toUpperCase();
      if (key) {
        acc[key] = (acc[key] ?? 0) + 1;
      }
      return acc;
    }, {});
    const resolvePositionTarget = (position: PositionItem) => {
      const contractKey = position.contractId != null ? `CONTRACT:${position.contractId}` : '';
      if (exactExitTargets) return exitTargets[`POSITION:${position.id}`] ?? null;
      const localKey = position.localSymbol?.trim().toUpperCase() ?? '';
      const symbolKey = position.symbol.trim().toUpperCase();
      return (
        (contractKey ? exitTargets[contractKey] : null) ??
        (localKey ? exitTargets[localKey] : null) ??
        (symbolCounts[symbolKey] === 1 ? (exitTargets[symbolKey] ?? null) : null)
      );
    };
    const resolvePositionAtr = (position: PositionItem) => {
      const contractKey = position.contractId != null ? `CONTRACT:${position.contractId}` : '';
      if (exactExitTargets) return exitAtrValues[`POSITION:${position.id}`] ?? null;
      const localKey = position.localSymbol?.trim().toUpperCase() ?? '';
      const symbolKey = position.symbol.trim().toUpperCase();
      return (
        (contractKey ? exitAtrValues[contractKey] : null) ??
        (localKey ? exitAtrValues[localKey] : null) ??
        (symbolCounts[symbolKey] === 1 ? (exitAtrValues[symbolKey] ?? null) : null)
      );
    };

    const renderCard = (position: PositionItem, index: number, detailTarget?: PositionExitTarget | null) => (
            <PositionCard
              key={position.id}
              position={position}
              index={index}
              symbols={symbols}
              target={detailTarget===undefined ? resolvePositionTarget(position) : detailTarget}
              atrValue={resolvePositionAtr(position)}
              onSelectSymbol={onSelectSymbol}
              onConfigureRiskRule={onConfigureRiskRule}
              onQuickClosePosition={deploymentId == null ? onQuickClosePosition : undefined}
              onQuickReversePosition={onQuickReversePosition}
              isClosingPosition={isClosingPosition}
              isReversingPosition={isReversingPosition}
              quickActionError={quickActionError}
              markPriceLabel={markPriceLabel}
              avgPriceLabel={avgPriceLabel}
              configureRiskLabel={configureRiskLabel}
              quickCloseLabel={quickCloseLabel}
              quickClosingLabel={quickClosingLabel}
              quickReverseLabel={quickReverseLabel}
              quickReversingLabel={quickReversingLabel}
            />
    );
    const detailPosition = sortedPositions.find((position) => position.id === detailPositionId);
    const accountTarget = detailPosition ? resolvePositionTarget(detailPosition) : null;
    const strategyOwners = deploymentId == null ? undefined : accountTarget?.strategyPositions?.filter(
      row=>row.deployment_id===deploymentId && row.owner_id===`spec-deployment:${deploymentId}`) ?? [];
    const detailTarget = strategyOwners ? {
      sl: strategyOwners.length===1 ? strategyOwners[0].stop_loss_price : null,
      tp: strategyOwners.length===1 ? strategyOwners[0].take_profit_price : null,
      strategyPositions: strategyOwners,
    } : accountTarget;
    const detailAtr = strategyOwners
      ? (strategyOwners.length===1 ? strategyOwners[0].atr_value : null)
      : (detailPosition ? resolvePositionAtr(detailPosition) : null);
    return compact ? <>
      <table className={tableStyles.table} aria-label={wt("当前持仓")}><thead><tr><th>{wt("品种 / 方向")}</th><th className={tableStyles.numeric}>{wt("数量")}</th><th className={tableStyles.numeric}>{wt("平均成本")}</th><th className={tableStyles.numeric}>{wt("最新价格")}</th><th className={tableStyles.numeric}>ATR</th><th className={tableStyles.numeric}>SL</th><th className={tableStyles.numeric}>TP</th><th className={tableStyles.numeric}>{wt("浮盈亏")}</th><th>{wt("操作")}</th></tr></thead><tbody>
        {sortedPositions.flatMap(position => {
          const target = resolvePositionTarget(position);
          const strategyRows = target?.strategyPositions ?? [];
          const owner = Math.abs(position.quantity)>0 && strategyRows.length===1 && strategyRows[0].position_qty===position.quantity ? strategyRows[0] : null;
          const rows = deploymentId != null
            ? strategyRows.filter(row=>row.deployment_id===deploymentId).map(row=>({key:row.position_id,qty:row.position_qty,cost:row.avg_cost,atr:row.atr_value,atrTimeframe:row.atr_timeframe,sl:row.stop_loss_price,tp:row.take_profit_price,protectiveStop:row,pnl:null,name:row.strategy_name}))
            : [{key:position.id,qty:position.quantity,cost:position.avgPrice,atr:owner?owner.atr_value:resolvePositionAtr(position),atrTimeframe:owner?.atr_timeframe,sl:owner?owner.stop_loss_price:strategyRows.length?null:target?.sl,tp:owner?owner.take_profit_price:strategyRows.length?null:target?.tp,protectiveStop:owner,pnl:position.pnl,name:position.localSymbol}];
          const price = (value:number|null|undefined) => formatPriceWithTick(value??null,position.symbol,{tickSize:resolveTickSize(position.symbol,symbols)});
          return rows.map(row=>{
            const stop=displayedPositionStop(row.sl,exactExitTargets?row.protectiveStop:null);
            const stopPrice = row.qty !== 0 ? stop.price : null;
            const savedStopPrice = row.qty !== 0 ? stop.pending : null;
            return <tr key={row.key} title={row.name??undefined}>
            <td><button type="button" className={tableStyles.symbol} onClick={()=>onSelectSymbol(position.symbol)}>{position.symbol}</button>{position.localSymbol&&position.localSymbol!==position.symbol?<span className={tableStyles.muted}> · {position.localSymbol}</span>:null}<span className={tableStyles.badge} data-tone={row.qty>0?'positive':row.qty<0?'negative':undefined}>{row.qty===0?wt("已平仓"):row.qty>0?wt("多"):wt("空")}</span></td>
            <td className={tableStyles.numeric}>{row.qty}</td>
            <td className={tableStyles.numeric} style={positionPriceStyle('cost', row.cost)}>{price(row.cost)}</td>
            <td className={tableStyles.numeric} style={positionPriceStyle('latest', position.markPrice)}>{price(position.markPrice)}</td><td className={tableStyles.numeric}>{row.atr==null?'—':row.atr.toFixed(2)}{row.atr!=null&&row.atrTimeframe?<span className={tableStyles.muted}> · {row.atrTimeframe}</span>:null}</td>
            <td className={tableStyles.numeric} style={positionPriceStyle('stopLoss', stopPrice)}
              title={stop.source==='recorded' ? t('dashboard.positions.sl_last_recorded') :
                exactExitTargets&&row.sl!=null ? row.protectiveStop?.confirmed_protection?.stop_loss_source==='broker_stp'
                ? t('dashboard.positions.sl_broker_confirmed') : t('dashboard.positions.sl_risk_trigger') : undefined}>
              {(stopPrice != null || savedStopPrice == null) && (stopPrice == null ? '—' : price(stopPrice))}
              {stopPrice!=null&&stop.source==='recorded'&&<span className={tableStyles.muted}>{' · '}{t('dashboard.positions.sl_last_recorded_short')}</span>}
              {savedStopPrice != null
                ? <div className={tableStyles.muted}>
                  {t('dashboard.positions.sl_saved_pending_price', { price: price(savedStopPrice) })}
                </div> : null}
            </td>
            <td className={tableStyles.numeric} style={positionPriceStyle('takeProfit', row.qty !== 0 ? row.tp : null)}
              title={exactExitTargets&&row.tp!=null ? t('dashboard.positions.tp_risk_trigger') : undefined}>{row.qty!==0?price(row.tp):'—'}</td>
            <td className={`${tableStyles.numeric} ${row.pnl!=null&&row.pnl>0?tableStyles.positive:row.pnl!=null&&row.pnl<0?tableStyles.negative:''}`}>{row.pnl==null||!Number.isFinite(row.pnl)?'—':`${row.pnl>0?'+':''}${row.pnl.toFixed(2)}`}</td>
            <td>
              <button type="button" onClick={()=>{setDetailPositionId(position.id);onOpenPositionDetail?.();}}>{wt("详情")}</button>
              <button type="button" onClick={()=>onConfigureRiskRule(position)}>{configureRiskLabel}</button>
              {deploymentId == null && row.qty !== 0 && onQuickClosePosition && (
                <button type="button" onClick={() => onQuickClosePosition(position.symbol, position)}
                  disabled={isClosingPosition || isReversingPosition}>
                  {isClosingPosition ? quickClosingLabel : quickCloseLabel}
                </button>
              )}
            </td>
          </tr>;});
        })}
      </tbody></table>
      {onQuickClosePosition && quickCloseStatus === 'failed' && quickCloseError && (
        <div className={styles.quickError} role="alert">{quickCloseError}</div>
      )}
      {detailPosition ? <PositionDetailModal key={detailPosition.id} position={detailPosition} symbols={symbols??[]} target={detailTarget} atr={detailAtr}
        onClose={() => setDetailPositionId(null)} actions={renderCard(detailPosition,sortedPositions.indexOf(detailPosition),detailTarget)}/> : null}
    </> : <div className={styles.cardsList}>{sortedPositions.map((position,index)=>renderCard(position,index))}</div>;
  };

  const renderWatchlistSection = () => {
    return (
      <div className={styles.watchlistSection}>
        <div className={styles.watchlistToolbar} ref={watchlistToolbarRef}>
          <div className={styles.watchlistTitle}>{t('dashboard.positions.tabs.watchlist')}</div>
          <div className={styles.watchlistToolbarActions}>
            <button
              type="button"
              className={styles.watchlistIconButton}
              title={t('dashboard.positions.watchlist.add', '添加')}
              onClick={() => {
                setWatchlistAddMenuOpen((previous) => !previous);
                setWatchlistColumnsMenuOpen(false);
              }}
              disabled={watchlistBusy || !onCreateWatchlistGroup}
            >
              +
            </button>
            <button
              type="button"
              className={styles.watchlistIconButton}
              title={t('dashboard.positions.watchlist.columns', '列设置')}
              onClick={() => {
                setWatchlistColumnsMenuOpen((previous) => !previous);
                setWatchlistAddMenuOpen(false);
              }}
            >
              ...
            </button>
          </div>

          {watchlistAddMenuOpen ? (
            <div className={styles.watchlistMenu}>
              <button
                type="button"
                className={styles.watchlistMenuButton}
                onClick={() => {
                  setComposerMode('group');
                  setComposerGroupName('');
                  setWatchlistAddMenuOpen(false);
                }}
              >
                {t('dashboard.positions.watchlist.create_group', '添加分组')}
              </button>
              <button
                type="button"
                className={styles.watchlistMenuButton}
                onClick={() => {
                  setComposerMode('symbol');
                  setComposerSymbol('');
                  setComposerGroupId((previous) => {
                    if (manualWatchlistGroups.some((group) => group.id === previous)) {
                      return previous;
                    }
                    return manualWatchlistGroups[0]?.id ?? '';
                  });
                  setWatchlistAddMenuOpen(false);
                }}
                disabled={manualWatchlistGroups.length === 0}
              >
                {t('dashboard.positions.watchlist.add_symbol', '添加 Symbol')}
              </button>
            </div>
          ) : null}

          {watchlistColumnsMenuOpen ? (
            <div className={`${styles.watchlistMenu} ${styles.watchlistColumnsMenu}`}>
              {watchlistColumns.map((column, index) => {
                const slotLabel = `${t('dashboard.positions.watchlist.column_slot', '列')} ${index + 1}`;
                return (
                  <label key={`${column}-${index}`} className={styles.watchlistColumnsRow}>
                    <span className={styles.watchlistColumnsLabel}>{slotLabel}</span>
                    <select
                      className={styles.watchlistColumnsSelect}
                      value={column}
                      onChange={(event) => updateWatchlistColumn(index, event.target.value as WatchlistColumnKey)}
                    >
                      {WATCHLIST_COLUMN_OPTIONS.map((option) => (
                        <option key={option.key} value={option.key}>
                          {t(`dashboard.positions.watchlist.column_labels.${option.key}`, option.label)}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          ) : null}
        </div>

        {composerMode === 'group' ? (
          <div className={styles.watchlistComposerRow}>
            <input
              type="text"
              className={styles.watchlistInput}
              placeholder={t('dashboard.positions.watchlist.group_placeholder', '新分组名称')}
              value={composerGroupName}
              onChange={(event) => setComposerGroupName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  submitCreateGroup();
                }
                if (event.key === 'Escape') {
                  setComposerMode('none');
                }
              }}
              disabled={watchlistBusy || !onCreateWatchlistGroup}
            />
            <button
              type="button"
              className={styles.watchlistActionButton}
              onClick={submitCreateGroup}
              disabled={watchlistBusy || !composerGroupName.trim() || !onCreateWatchlistGroup}
            >
              {t('dashboard.common.save', '保存')}
            </button>
            <button
              type="button"
              className={styles.watchlistGhostButton}
              onClick={() => setComposerMode('none')}
            >
              {t('dashboard.common.cancel', '取消')}
            </button>
          </div>
        ) : null}

        {composerMode === 'symbol' ? (
          <div className={styles.watchlistComposerRow}>
            <select
              className={styles.watchlistSelect}
              value={composerGroupId}
              onChange={(event) => setComposerGroupId(event.target.value)}
              disabled={watchlistBusy || manualWatchlistGroups.length === 0}
            >
              {manualWatchlistGroups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              className={styles.watchlistInput}
              placeholder={t('dashboard.positions.watchlist.symbol_placeholder', '输入 symbol，例如 AAPL')}
              value={composerSymbol}
              onChange={(event) => setComposerSymbol(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  submitAddSymbol();
                }
                if (event.key === 'Escape') {
                  setComposerMode('none');
                }
              }}
              disabled={watchlistBusy || !onAddWatchlistItem || manualWatchlistGroups.length === 0}
            />
            <button
              type="button"
              className={styles.watchlistActionButton}
              onClick={submitAddSymbol}
              disabled={
                watchlistBusy ||
                !composerGroupId ||
                !composerSymbol.trim() ||
                !onAddWatchlistItem ||
                manualWatchlistGroups.length === 0
              }
            >
              {t('dashboard.common.save', '保存')}
            </button>
            <button
              type="button"
              className={styles.watchlistGhostButton}
              onClick={() => setComposerMode('none')}
            >
              {t('dashboard.common.cancel', '取消')}
            </button>
          </div>
        ) : null}

        {watchlistError ? <div className={styles.watchlistError}>{watchlistError}</div> : null}

        {watchlistStatus === 'loading' && sortedWatchlistGroups.length === 0 ? (
          <div className={styles.emptyState}>{t('dashboard.positions.watchlist.loading', '加载自选股中...')}</div>
        ) : null}

        {sortedWatchlistGroups.length === 0 && watchlistStatus !== 'loading' ? (
          <div className={styles.emptyState}>{t('dashboard.positions.watchlist.empty', '暂无自选股分组')}</div>
        ) : null}

        {sortedWatchlistGroups.length > 0 ? (
          <div className={styles.watchlistTable}>
            {sortedWatchlistGroups.map((group) => {
              const groupBadge = t('dashboard.positions.watchlist.group_type.manual', '手动');

              return (
                <section
                  key={group.id}
                  className={styles.watchlistGroupBlock}
                  onDragOver={(event) => {
                    const { types } = event.dataTransfer;
                    const canMoveItem = onMoveWatchlistItem && types.includes(WATCHLIST_ITEM_DRAG_TYPE);
                    const canMoveGroup = onReorderWatchlistGroups && types.includes(WATCHLIST_GROUP_DRAG_TYPE);
                    if (watchlistBusy || (!canMoveItem && !canMoveGroup)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    setRowDropTarget(null);
                  }}
                  onDrop={(event) => {
                    if (watchlistBusy) return;
                    const itemId = event.dataTransfer.getData(WATCHLIST_ITEM_DRAG_TYPE);
                    if (itemId && onMoveWatchlistItem) {
                      event.preventDefault();
                      moveItemToSlot(itemId, group, group.items.length);
                      return;
                    }
                    const sourceGroupId = event.dataTransfer.getData(WATCHLIST_GROUP_DRAG_TYPE);
                    if (!sourceGroupId || !onReorderWatchlistGroups) return;
                    event.preventDefault();
                    reorderGroupToTarget(sourceGroupId, group.id);
                  }}
                >
                  <div
                    className={styles.watchlistGroupBar}
                    draggable={!watchlistBusy && Boolean(onReorderWatchlistGroups)}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(WATCHLIST_GROUP_DRAG_TYPE, group.id);
                      event.dataTransfer.effectAllowed = 'move';
                    }}
                  >
                    <span className={styles.watchlistDragHandle} aria-hidden />
                    {editingGroup?.groupId === group.id ? (
                      <input
                        type="text"
                        className={styles.watchlistInlineInput}
                        value={editingGroup.value}
                        onChange={(event) =>
                          setEditingGroup({
                            groupId: group.id,
                            value: event.target.value
                          })
                        }
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            submitRenameGroup(group);
                          }
                          if (event.key === 'Escape') {
                            setEditingGroup(null);
                          }
                        }}
                        onBlur={() => setEditingGroup(null)}
                        autoFocus
                      />
                    ) : (
                      <button
                        type="button"
                        className={styles.watchlistGroupTitleButton}
                        onDoubleClick={() => {
                          if (!onRenameWatchlistGroup || watchlistBusy) {
                            return;
                          }
                          setEditingGroup({ groupId: group.id, value: group.name });
                        }}
                      >
                        {group.name}
                      </button>
                    )}
                    <span
                      className={`${styles.groupTypeBadge} ${styles.groupTypeManual}`}
                    >
                      {groupBadge}
                    </span>
                    <button
                      type="button"
                      className={styles.watchlistDeleteButton}
                      aria-label={`${t('dashboard.positions.watchlist.delete_group')}: ${group.name}`}
                      title={t('dashboard.positions.watchlist.delete_group')}
                      onClick={() => onDeleteWatchlistGroup?.(group.id)}
                      disabled={watchlistBusy || !onDeleteWatchlistGroup}
                    >
                      {t('dashboard.positions.watchlist.delete_short')}
                    </button>
                  </div>

                  <div className={styles.watchlistRows}>
                    {group.items.length === 0 ? (
                      <div className={styles.watchlistEmptyGroup}>{t('dashboard.positions.watchlist.empty_group', '该分组暂无 symbol')}</div>
                    ) : null}

                    {group.items.map((item, index) => {
                      const quote = getQuoteForSymbol(item.symbol);
                      const isEditingItem = editingItem?.itemId === item.id;

                      return (
                        <div
                          key={item.id}
                          className={styles.watchlistQuoteRow}
                          ref={pendingAddedItem?.groupId === group.id && pendingAddedItem.symbol === item.symbol
                            ? addedItemRowRef : undefined}
                          data-drop-position={rowDropTarget?.itemId === item.id ? rowDropTarget.position : undefined}
                          draggable={!watchlistBusy && Boolean(onMoveWatchlistItem)}
                          onDragStart={(event) => {
                            event.dataTransfer.setData(WATCHLIST_ITEM_DRAG_TYPE, item.id);
                            event.dataTransfer.effectAllowed = 'move';
                          }}
                          onDragEnd={() => setRowDropTarget(null)}
                          onDragOver={(event) => {
                            if (watchlistBusy || !onMoveWatchlistItem ||
                              !event.dataTransfer.types.includes(WATCHLIST_ITEM_DRAG_TYPE)) return;
                            event.preventDefault();
                            event.stopPropagation();
                            event.dataTransfer.dropEffect = 'move';
                            const position = getRowDropPosition(event);
                            setRowDropTarget((previous) => previous?.itemId === item.id && previous.position === position
                              ? previous : { itemId: item.id, position });
                          }}
                          onDragLeave={(event) => {
                            if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                            setRowDropTarget((previous) => previous?.itemId === item.id ? null : previous);
                          }}
                          onDrop={(event) => {
                            const itemId = event.dataTransfer.getData(WATCHLIST_ITEM_DRAG_TYPE);
                            if (watchlistBusy || !onMoveWatchlistItem || !itemId) return;
                            event.preventDefault();
                            event.stopPropagation();
                            setRowDropTarget(null);
                            moveItemToSlot(itemId, group, index + (getRowDropPosition(event) === 'after' ? 1 : 0));
                          }}
                        >
                          <div className={styles.watchlistSymbolCell}>
                            <span className={styles.watchlistDragHandle} aria-hidden />
                            {isEditingItem ? (
                              <input
                                type="text"
                                className={styles.watchlistInlineInput}
                                value={editingItem.value}
                                onChange={(event) =>
                                  setEditingItem({ itemId: item.id, value: event.target.value })
                                }
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') {
                                    event.preventDefault();
                                    submitRenameItem(item.id, item.symbol);
                                  }
                                  if (event.key === 'Escape') {
                                    setEditingItem(null);
                                  }
                                }}
                                onBlur={() => setEditingItem(null)}
                                autoFocus
                              />
                            ) : (
                              <button
                                type="button"
                                className={styles.watchlistSymbolButton}
                                onClick={() => onSelectSymbol(item.symbol)}
                                onDoubleClick={() => {
                                  if (!onUpdateWatchlistItem || watchlistBusy) {
                                    return;
                                  }
                                  setEditingItem({ itemId: item.id, value: item.symbol });
                                }}
                              >
                                {item.symbol}
                              </button>
                            )}
                          </div>

                          {watchlistColumns.map((column, columnIndex) => {
                            const option = WATCHLIST_COLUMN_OPTION_MAP[column];
                            const value = extractColumnValue(quote, option);
                            const display = formatColumnValue(value, option, item.symbol, quote);
                            const toneClass = resolveColumnToneClass(value, option);

                            return (
                              <div
                                key={`${item.id}-${column}-${columnIndex}`}
                                className={`${styles.watchlistValueCell} ${toneClass}`.trim()}
                                title={display}
                              >
                                {display}
                              </div>
                            );
                          })}

                          <div className={styles.watchlistRowActionCell}>
                            <button
                              type="button"
                              className={styles.watchlistDeleteButton}
                              aria-label={`${t('dashboard.positions.watchlist.delete_symbol')}: ${item.symbol}`}
                              title={t('dashboard.positions.watchlist.delete_symbol')}
                              onClick={() => onDeleteWatchlistItem?.(item.id)}
                              disabled={watchlistBusy || !onDeleteWatchlistItem}
                            >
                              {t('dashboard.positions.watchlist.delete_short')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className={styles.card}>
      {positionAccountTabs}
      {!watchlistOnly ? renderPositionsTab() : null}
      {!compact && !watchlistOnly ? <div className={styles.watchlistDivider} /> : null}
      {!compact || watchlistOnly ? renderWatchlistSection() : null}
    </div>
  );
}

export default PositionsPanel;

