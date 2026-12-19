import PageHeader from '../components/PageHeader';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ModalDismissContext, useTopModalDismiss } from '@utils/modalDismiss';
import clsx from 'clsx';
import {
  getPnLCalendarOverview,
  PnLCalendarUnavailableError,
  PnLCalendarNoMatchesError,
  getPnLCalendarTrades,
  type PnLCalendarOverview,
  type PnLCalendarTrade
} from '@services/pnlCalendarApi';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { addToast } from '@store/slices/toastSlice';
import i18n, { useTranslation } from '@i18n';
import layoutStyles from '../PageLayout.module.css';
import styles from './PnLCalendarPage.module.css';
import StatsCards from './StatsCards';
import PnlAvailabilityNotice from './PnlAvailabilityNotice';
import PnlMatchedScopeNotice from './PnlMatchedScopeNotice';
import ChartsSection from './ChartsSection';
import Modal from '@components/modals/Modal';
import LogSidebar from './LogSidebar';
import LogModal from './LogModal';
import { buildTradeDetailRows } from './tradeDetails';
import { buildDailyLogDefaults } from './dailyLogDefaults';
import PnlShareModal from './PnlShareModal';
import { fetchBrokerAccountEquity } from '@services/pnlShareApi';
import { fetchSpecDeployments, type SpecDeploymentSummary } from '@services/specApi';
import { getPnlDeploymentId, getPnlStrategyLabel } from './pnlStrategyLabels';
import {
  buildZonedDate,
  formatDateKey,
  getMonthLayout,
  getZonedDateParts
} from '@utils/dateAggregation';
import { DEFAULT_MARKET_TIMEZONE, formatWithTimezone, normalizeTimestampToUtc } from '@utils/timezone';
import {
  createTradeLog,
  deleteTradeLog,
  listTradeLogs,
  updateTradeLog,
  type TradeLogPayload,
  type TradeLogRecord
} from '@services/tradeLogsApi';
import { fetchTradeLogAiCreditEstimate, streamTradeLogByAiGenerate } from '@services/llmApi';
import { buildDemoModeToast } from '@utils/demoMode';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;

interface MergedTradeGroup {
  key: string;
  date: string;
  symbol: string;
  instrument: string | null;
  side: 'Long' | 'Short' | 'Mixed';
  tradeTimes: number;
  matchedSegmentCount?: number | null;
  netPnl: number;
  netRoi: number | null;
  winCount: number;
  absPnl: number;
  roi: number | null;
  openDateTime: string | null;
  trades: PnLCalendarTrade[];
}

const STRATEGY_ID_LIKE_PATTERN = /^\d+$/;

interface DayAggregate {
  date: string;
  netPnl: number;
  tradeCount: number;
  matchedSegmentCount?: number | null;
  symbolCount: number;
  winRate: number | null;
  roi: number | null;
  trades: PnLCalendarTrade[];
  groups: MergedTradeGroup[];
}

interface WeeklyMetrics {
  weeklyTotalTrades: number | null;
  weeklyPnlResult: number | null;
  weeklyMaxWin: number | null;
  weeklyMaxLoss: number | null;
  weeklyWinRate: number | null;
  followsDailyLimit: boolean | null;
}

interface WeeklyDefaults {
  associatedTrades: string[];
  metrics: WeeklyMetrics;
}

interface DetailTradesState {
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  trades: PnLCalendarTrade[];
  error?: string;
}

const QUICK_RANGES = [
  { key: 'week', labelKey: 'pnl_calendar.filters.range_week' },
  { key: 'month', labelKey: 'pnl_calendar.filters.range_month' },
  { key: 'last30', labelKey: 'pnl_calendar.filters.range_last30' },
  { key: 'quarter', labelKey: 'pnl_calendar.filters.range_quarter' },
  { key: 'ytd', labelKey: 'pnl_calendar.filters.range_ytd' }
];
const PNL_TIMEZONE = DEFAULT_MARKET_TIMEZONE;
const EMPTY_OVERVIEW: PnLCalendarOverview = {
  trades: [],
  monthAnchor: null,
  strategyOptions: [],
  baseSymbolOptions: [],
  tradeDates: [],
  days: [],
  monthSummary: {
    netPnl: 0,
    tradeCount: 0,
    symbolCount: 0,
    winRate: null,
    roi: null
  },
  stats: {
    netPnl: 0,
    totalTrades: 0,
    winRate: null,
    avgTradePnl: null,
    profitFactor: null,
    avgWinLossRatio: null,
    maxDrawdown: null,
    avgDurationMinutes: null,
    avgDailyPnl: null,
    profitDayRate: null,
    winCount: 0,
    lossCount: 0,
    flatCount: 0,
    dayWinCount: 0,
    dayLossCount: 0,
    dayFlatCount: 0
  },
  charts: {
    dailyNet: { labels: [], data: [] },
    dailyCumulative: { labels: [], data: [] },
    drawdown: { labels: [], data: [] },
    durationPerformance: { labels: [], net: [], winRate: [] },
    timePerformance: { labels: [], net: [], winRate: [] },
    symbolPerformance: { labels: [], data: [] },
    topProfitableSymbols: [],
    mostLossSymbols: [],
    weeklyStats: {
      labels: [],
      net: [],
      tradeCount: [],
      winRate: [],
      profitAmount: [],
      lossAmount: [],
      avgWinLossRatio: []
    }
  }
};

const shiftDateKey = (dateKey: string, offsetDays: number): string => {
  const [yearRaw, monthRaw, dayRaw] = dateKey.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return dateKey;
  }
  const shifted = new Date(Date.UTC(year, month - 1, day));
  shifted.setUTCDate(shifted.getUTCDate() + offsetDays);
  return shifted.toISOString().slice(0, 10);
};

const normalizeBusinessTradeDate = (dateKey: string): string => {
  const parsed = parseDateKey(dateKey);
  if (!parsed) {
    return dateKey;
  }
  const parts = getZonedDateParts(parsed, PNL_TIMEZONE);
  const weekday = new Date(parts.year, parts.month - 1, parts.day).getDay();
  if (weekday === 0) {
    return shiftDateKey(dateKey, 1);
  }
  if (weekday === 6) {
    return shiftDateKey(dateKey, -1);
  }
  return dateKey;
};

const parseTradeTimestamp = (value?: string | null): Date | null => {
  if (!value) {
    return null;
  }
  const normalized = normalizeTimestampToUtc(value) ?? value;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
};

const resolveTradeDateKey = (trade: PnLCalendarTrade): string => {
  const datetime = trade.DateTime ?? null;
  const parsed = parseTradeTimestamp(datetime);
  if (parsed) {
    return normalizeBusinessTradeDate(formatDateKey(parsed, PNL_TIMEZONE));
  }
  if (trade.TradeDate) {
    return normalizeBusinessTradeDate(trade.TradeDate);
  }
  return '';
};

const resolveTradeDurationMinutes = (openTime?: string | null, closeTime?: string | null): number | null => {
  if (!openTime || !closeTime) {
    return null;
  }
  const open = parseTradeTimestamp(openTime)?.valueOf() ?? Number.NaN;
  const close = parseTradeTimestamp(closeTime)?.valueOf() ?? Number.NaN;
  if (Number.isNaN(open) || Number.isNaN(close) || close < open) {
    return null;
  }
  return (close - open) / 60000;
};

const resolveTradeEntryStrategies = (trade: PnLCalendarTrade): string[] => {
  const attributed = (trade.AttributedStrategyNames ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  const readableAttributed = attributed.filter((item) => !STRATEGY_ID_LIKE_PATTERN.test(item));
  if (readableAttributed.length > 0) {
    return Array.from(new Set(readableAttributed));
  }
  return [];
};

const parseDateKey = (value: string): Date | null => {
  const [yearRaw, monthRaw, dayRaw] = value.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }
  const parsed = buildZonedDate({ year, month: month - 1, date: day }, PNL_TIMEZONE);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
};

const buildMonthWeeks = (year: number, monthIndex: number): (string | null)[][] => {
  const { leadingWeekday, totalDays } = getMonthLayout(year, monthIndex, PNL_TIMEZONE);
  const cells: (string | null)[] = [];
  for (let index = 0; index < leadingWeekday; index += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= totalDays; day += 1) {
    const dateKey = formatDateKey(buildZonedDate({ year, month: monthIndex, date: day }, PNL_TIMEZONE), PNL_TIMEZONE);
    cells.push(dateKey);
  }
  const trailing = (7 - (cells.length % 7 || 7)) % 7;
  for (let index = 0; index < trailing; index += 1) {
    cells.push(null);
  }
  const weeks: (string | null)[][] = [];
  for (let index = 0; index < cells.length; index += 7) {
    weeks.push(cells.slice(index, index + 7));
  }
  return weeks;
};

const formatDateInput = (value: Date): string => formatDateKey(value, PNL_TIMEZONE);

const startOfDayInPnlTimezone = (value: Date): Date => {
  const parts = getZonedDateParts(value, PNL_TIMEZONE);
  return buildZonedDate({ year: parts.year, month: parts.month - 1, date: parts.day }, PNL_TIMEZONE);
};

const startOfWeek = (value: Date): Date => {
  const dayStart = startOfDayInPnlTimezone(value);
  const parts = getZonedDateParts(dayStart, PNL_TIMEZONE);
  const day = new Date(parts.year, parts.month - 1, parts.day).getDay();
  const offset = (day + 6) % 7;
  const start = new Date(dayStart);
  start.setUTCDate(start.getUTCDate() - offset);
  return startOfDayInPnlTimezone(start);
};

const startOfMonth = (value: Date): Date => {
  const parts = getZonedDateParts(value, PNL_TIMEZONE);
  return buildZonedDate({ year: parts.year, month: parts.month - 1, date: 1 }, PNL_TIMEZONE);
};

const startOfQuarter = (value: Date): Date => {
  const parts = getZonedDateParts(value, PNL_TIMEZONE);
  const quarterStartMonth = Math.floor((parts.month - 1) / 3) * 3;
  return buildZonedDate({ year: parts.year, month: quarterStartMonth, date: 1 }, PNL_TIMEZONE);
};

const startOfYear = (value: Date): Date => {
  const parts = getZonedDateParts(value, PNL_TIMEZONE);
  return buildZonedDate({ year: parts.year, month: 0, date: 1 }, PNL_TIMEZONE);
};

const sortTradeLogs = (logs: TradeLogRecord[]): TradeLogRecord[] =>
  [...logs].sort((a, b) => {
    const dateCompare = b.date.localeCompare(a.date);
    if (dateCompare !== 0) {
      return dateCompare;
    }
    if (a.id !== undefined && b.id !== undefined) {
      return b.id - a.id;
    }
    return 0;
  });

const toMultilineText = (value: unknown): string | null => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (Array.isArray(value) || (value && typeof value === 'object')) {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return null;
    }
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return null;
};

const normalizeAiPayloadToLogRecord = (payload: Record<string, unknown>): TradeLogRecord => {
  const payloadType = typeof payload.type === 'string' ? payload.type : 'daily';
  const normalizedType: TradeLogRecord['type'] =
    payloadType === 'weekly' || payloadType === 'monthly' || payloadType === 'yearly'
      ? payloadType
      : 'daily';
  const stats = payload.stats && typeof payload.stats === 'object'
    ? (payload.stats as Record<string, unknown>)
    : null;
  const tradesCountFromStats = typeof stats?.realized_trade_events === 'number'
    ? stats.realized_trade_events
    : typeof stats?.total_orders_in_range === 'number'
      ? stats.total_orders_in_range
      : undefined;
  const tradesCount = typeof payload.trades_count === 'number'
    ? payload.trades_count
    : tradesCountFromStats;

  return {
    date: typeof payload.date === 'string' ? payload.date : '',
    type: normalizedType,
    trades_count: typeof tradesCount === 'number' ? tradesCount : undefined,
    overall_feeling: toMultilineText(payload.overall_feeling),
    fact_record: toMultilineText(payload.fact_record),
    learning_points: toMultilineText(payload.learning_points),
    improvement_direction: toMultilineText(payload.improvement_direction),
    self_affirmation: toMultilineText(payload.self_affirmation),
    system_strategy_improvement: toMultilineText(payload.system_strategy_improvement),
    associated_trades: Array.isArray(payload.associated_trades) ? payload.associated_trades : undefined,
    llm_log_id: typeof payload.llm_log_id === 'string' ? payload.llm_log_id : null
  };
};

const hasMeaningfulAiContent = (record: TradeLogRecord): boolean => {
  if ((record.overall_feeling ?? '').trim()) return true;
  if ((record.fact_record ?? '').trim()) return true;
  if ((record.learning_points ?? '').trim()) return true;
  if ((record.improvement_direction ?? '').trim()) return true;
  if ((record.self_affirmation ?? '').trim()) return true;
  if ((record.system_strategy_improvement ?? '').trim()) return true;
  if (Array.isArray(record.associated_trades) && record.associated_trades.length > 0) return true;
  if (typeof record.trades_count === 'number' && Number.isFinite(record.trades_count)) return true;
  return false;
};

function PnLCalendarPage() {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const demoMode = useAppSelector((state) => Boolean(state.system.info?.demoMode));
  const authUser = useAppSelector((state) => state.auth.user);
  const accountSummary = useAppSelector((state) => state.account.summary);
  const brokerProfiles = useAppSelector((state) => state.brokerRuntime.profiles);
  const activeBrokerProfileId = useAppSelector((state) => state.brokerRuntime.activeProfileId);
  const { t, i18n } = useTranslation();
  const [overview, setOverview] = useState<PnLCalendarOverview>(EMPTY_OVERVIEW);
  const [overviewStatus, setOverviewStatus] = useState<'idle' | 'loading' | 'succeeded' | 'failed'>('idle');
  const [overviewError, setOverviewError] = useState<Error | null>(null);
  const [loadedOverviewScope, setLoadedOverviewScope] = useState('');
  const selectedBrokerAccountId = brokerProfiles.find((profile) => profile.profileId === activeBrokerProfileId)?.brokerAccountId ?? '';
  const brokerAccountScope = JSON.stringify([activeBrokerProfileId, selectedBrokerAccountId]);
  const [deploymentMetadata, setDeploymentMetadata] = useState<{ scope: string; items: SpecDeploymentSummary[] }>({ scope: '', items: [] });
  const [loadedEquityScope, setLoadedEquityScope] = useState('');
  const [equityCharts, setEquityCharts] = useState({
    equity: { labels: [] as string[], data: [] as number[] },
    drawdown: { labels: [] as string[], data: [] as number[] }
  });
  const [dateRange, setDateRange] = useState({ start: '', end: '' });
  const [symbolFilter, setSymbolFilter] = useState('');
  const [strategyFilter, setStrategyFilter] = useState('all');
  const [activeRangeKey, setActiveRangeKey] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [detailGroupKey, setDetailGroupKey] = useState<string | null>(null);
  const [detailTradesByGroup, setDetailTradesByGroup] = useState<Record<string, DetailTradesState>>({});
  const [monthAnchor, setMonthAnchor] = useState<Date>(() => {
    const nowParts = getZonedDateParts(new Date(), PNL_TIMEZONE);
    return buildZonedDate({ year: nowParts.year, month: nowParts.month - 1, date: 1 }, PNL_TIMEZONE);
  });
  const monthLockedRef = useRef(false);
  const [tradeLogs, setTradeLogs] = useState<TradeLogRecord[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logModalMode, setLogModalMode] = useState<'create' | 'view' | 'edit'>('create');
  const [activeLog, setActiveLog] = useState<TradeLogRecord | null>(null);
  const [logDate, setLogDate] = useState<string | null>(null);
  const [showLogSidebar, setShowLogSidebar] = useState(false);
  const logSidebarRef = useRef<HTMLDivElement>(null);
  const logSidebarDismiss = useTopModalDismiss(showLogSidebar, () => setShowLogSidebar(false), { dialogRef: logSidebarRef });
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [logAiGenerating, setLogAiGenerating] = useState(false);
  const [logAiMessage, setLogAiMessage] = useState<string | null>(null);
  const [logAiMessageLevel, setLogAiMessageLevel] = useState<'info' | 'error' | 'success'>('info');
  const [logAiCreditEstimate, setLogAiCreditEstimate] = useState<number | null>(null);
  const [logSaving, setLogSaving] = useState(false);
  const logAiRequestSeqRef = useRef(0);
  const logAiInFlightRef = useRef(false);

  const locale = i18n.language === 'en' ? 'en-US' : 'zh-CN';

  const blockDemoOperation = useCallback(() => {
    dispatch(addToast(buildDemoModeToast()));
  }, [dispatch]);

  useEffect(() => {
    if (!token || !logModalOpen || logModalMode === 'view') {
      setLogAiCreditEstimate(null);
      return;
    }
    let cancelled = false;
    fetchTradeLogAiCreditEstimate(token)
      .then((response) => {
        if (!cancelled) {
          const credits = Number(response.estimate?.credits);
          setLogAiCreditEstimate(Number.isFinite(credits) ? credits : null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLogAiCreditEstimate(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [logModalMode, logModalOpen, token]);

  const monthAnchorKey = useMemo(() => formatDateKey(monthAnchor, PNL_TIMEZONE), [monthAnchor]);
  const overviewScope = JSON.stringify([token, brokerAccountScope, dateRange.start, dateRange.end, monthAnchorKey, strategyFilter, symbolFilter]);
  const overviewScopeRef = useRef(overviewScope);
  overviewScopeRef.current = overviewScope;
  const performanceAvailable = overviewStatus === 'succeeded' && loadedOverviewScope === overviewScope;

  const matchedScope = performanceAvailable ? overview.reportingScope
    : loadedOverviewScope === overviewScope && overviewError instanceof PnLCalendarNoMatchesError ? overviewError.reportingScope : undefined;

  const equityScope = JSON.stringify([token, brokerAccountScope, dateRange.start, dateRange.end]);
  const equityScopeRef = useRef(equityScope);
  equityScopeRef.current = equityScope;

  useEffect(() => {
    setShareModalOpen(false);
  }, [brokerAccountScope]);

  useEffect(() => {
    if (!token || !selectedBrokerAccountId) {
      setEquityCharts({ equity: { labels: [], data: [] }, drawdown: { labels: [], data: [] } });
      return;
    }
    let cancelled = false;
    fetchBrokerAccountEquity(token, selectedBrokerAccountId, {
      start: dateRange.start || undefined,
      end: dateRange.end || undefined
    }).then((payload) => {
      if (cancelled || equityScopeRef.current !== equityScope) return;
      const labels = payload.items.map((item) => item.trading_date_ny);
      const values = payload.items.map((item) => Number(item.latest_equity));
      let peak = Number.NEGATIVE_INFINITY;
      const drawdown = values.map((value) => {
        peak = Math.max(peak, value);
        return value - peak;
      });
      setEquityCharts({ equity: { labels, data: values }, drawdown: { labels, data: drawdown } });
      setLoadedEquityScope(equityScope);
    }).catch(() => {
      if (!cancelled) setEquityCharts({ equity: { labels: [], data: [] }, drawdown: { labels: [], data: [] } });
    });
    return () => { cancelled = true; };
  }, [dateRange.end, dateRange.start, equityScope, selectedBrokerAccountId, token]);

  const formatPnlValue = (value: number): string => {
    const formatter = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    const sign = value > 0 ? '+' : '';
    return `${sign}${formatter.format(value)}`;
  };

  const formatPercent = (value: number | null): string => {
    if (value === null) {
      return '';
    }
    const percent = value * 100;
    return `${percent.toFixed(1)}%`;
  };

  const formatDateTime = (value?: string | null): string => {
    if (!value) {
      return t('pnl_calendar.common.empty');
    }
    const formatted = formatWithTimezone(
      value,
      {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      },
      locale,
      PNL_TIMEZONE
    );
    if (!formatted) {
      return value;
    }
    return formatted;
  };

  const formatInstrument = (value?: string | null): string => {
    if (!value) {
      return t('pnl_calendar.common.empty');
    }
    const trimmed = value.trim();
    return trimmed || t('pnl_calendar.common.empty');
  };

  const formatTradeDuration = (minutes: number | null): string => {
    if (minutes === null) {
      return t('pnl_calendar.common.empty');
    }
    const rounded = Math.max(Math.round(minutes), 1);
    if (rounded < 60) {
      return t('pnl_calendar.duration.minutes', { count: rounded });
    }
    const hours = Math.floor(rounded / 60);
    const remaining = rounded % 60;
    if (!remaining) {
      return t('pnl_calendar.duration.hours', { count: hours });
    }
    return t('pnl_calendar.duration.hours_minutes', { hours, minutes: remaining });
  };

  const formatDayNumber = (date: string): string => {
    const parsed = parseDateKey(date);
    return parsed ? String(getZonedDateParts(parsed, PNL_TIMEZONE).day) : date.split('-').pop() ?? date;
  };

  const formatDetailTitleDate = (date: string): string => {
    const parsed = parseDateKey(date);
    if (!parsed) {
      return date;
    }
    const parts = getZonedDateParts(parsed, PNL_TIMEZONE);
    if (i18n.language === 'en') {
      return formatWithTimezone(
        parsed,
        { year: 'numeric', month: 'short', day: 'numeric' },
        locale,
        PNL_TIMEZONE
      ) ?? date;
    }
    return l(`${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`, `${parts.year}年${String(parts.month).padStart(2, '0')}月${String(parts.day).padStart(2, '0')}日`);
  };

  const deriveOverallFeeling = useCallback((netPnl: number, tradeCount: number): string => {
    if (tradeCount === 0) {
      return t('pnl_calendar.overview.feeling_none');
    }
    if (netPnl > 0) {
      return t('pnl_calendar.overview.feeling_positive');
    }
    if (netPnl < 0) {
      return t('pnl_calendar.overview.feeling_negative');
    }
    return t('pnl_calendar.overview.feeling_flat');
  }, [t]);

  useEffect(() => {
    let active = true;

    if (!token) {
      setOverview(EMPTY_OVERVIEW);
      setOverviewStatus('idle');
      setOverviewError(null);
      return () => {
        active = false;
      };
    }

    setOverviewStatus('loading');
    setOverviewError(null);
    getPnLCalendarOverview(token, {
      start: dateRange.start || undefined,
      end: dateRange.end || undefined,
      symbol: symbolFilter.trim() || undefined,
      strategy: strategyFilter,
      monthAnchor: monthAnchorKey
    }, brokerAccountScope)
      .then((nextOverview) => {
        if (!active || overviewScopeRef.current !== overviewScope) {
          return;
        }
        setOverview(nextOverview);
        setLoadedOverviewScope(overviewScope);
        setOverviewStatus('succeeded');
        setDetailTradesByGroup({});
      })
      .catch((error: unknown) => {
        if (!active || overviewScopeRef.current !== overviewScope) {
          return;
        }
        setOverview((previous) => ({
          ...EMPTY_OVERVIEW,
          strategyOptions: error instanceof PnLCalendarUnavailableError ? error.strategyOptions ?? previous.strategyOptions : previous.strategyOptions,
          baseSymbolOptions: error instanceof PnLCalendarUnavailableError ? error.baseSymbolOptions ?? previous.baseSymbolOptions : previous.baseSymbolOptions
        }));
        setOverviewError(error instanceof Error ? error : new Error(l('Failed to load PnL Calendar', '加载盈亏日历失败')));
        setLoadedOverviewScope(overviewScope);
        setOverviewStatus('failed');
        setDetailTradesByGroup({});
      });

    return () => {
      active = false;
    };
  }, [brokerAccountScope, dateRange.end, dateRange.start, monthAnchorKey, overviewScope, strategyFilter, symbolFilter, token]);

  const strategyOptions = overview.strategyOptions;
  const baseSymbolOptions = overview.baseSymbolOptions;
  const needsDeploymentMetadata = strategyOptions.some((strategy) => getPnlDeploymentId(strategy) !== null);
  const metadataScope = JSON.stringify([token, brokerAccountScope]);
  const deployments = deploymentMetadata.scope === metadataScope ? deploymentMetadata.items : [];

  useEffect(() => {
    if (!token || !needsDeploymentMetadata) return;
    let active = true;
    fetchSpecDeployments(token).then((items) => {
      if (active) setDeploymentMetadata({ scope: metadataScope, items });
    }).catch(() => {
      if (active) setDeploymentMetadata({ scope: metadataScope, items: [] });
    });
    return () => { active = false; };
  }, [metadataScope, needsDeploymentMetadata, token]);

  const baseSymbolSuggestions = useMemo(
    () =>
      baseSymbolOptions.flatMap((symbol) => {
        const trimmed = symbol.trim();
        if (!trimmed) {
          return [];
        }
        return [trimmed, `${trimmed}*`];
      }),
    [baseSymbolOptions]
  );

  const filteredTrades = useMemo(() => performanceAvailable ? overview.trades : [], [overview.trades, performanceAvailable]);

  const { dayMap, tradeDates } = useMemo(() => {
    return {
      dayMap: new Map((performanceAvailable ? overview.days : []).map((day) => [day.date, day as DayAggregate])),
      tradeDates: performanceAvailable ? overview.tradeDates : []
    };
  }, [overview.days, overview.tradeDates, performanceAvailable]);

  useEffect(() => {
    if (selectedDate && !dayMap.has(selectedDate)) {
      setSelectedDate(null);
      setDetailGroupKey(null);
    }
  }, [dayMap, selectedDate]);

  const logRange = useMemo(() => {
    const anchorParts = getZonedDateParts(monthAnchor, PNL_TIMEZONE);
    const monthStart = formatDateKey(
      buildZonedDate({ year: anchorParts.year, month: anchorParts.month - 1, date: 1 }, PNL_TIMEZONE),
      PNL_TIMEZONE
    );
    const monthEnd = formatDateKey(
      buildZonedDate({ year: anchorParts.year, month: anchorParts.month, date: 0 }, PNL_TIMEZONE),
      PNL_TIMEZONE
    );
    return {
      start: dateRange.start || monthStart,
      end: dateRange.end || monthEnd
    };
  }, [dateRange.end, dateRange.start, monthAnchor]);

  const tradeLogIdentity = useMemo(
    () => ({
      userId: authUser?.username,
      accountId: accountSummary?.accountId
    }),
    [accountSummary?.accountId, authUser?.username]
  );

  useEffect(() => {
    let active = true;
    if (!token) {
      setTradeLogs([]);
      return () => {
        active = false;
      };
    }
    if (!showLogSidebar) {
      return () => {
        active = false;
      };
    }
    setLogsLoading(true);
    listTradeLogs(token, logRange, tradeLogIdentity)
      .then((logs) => {
        if (!active) {
          return;
        }
        setTradeLogs(sortTradeLogs(logs));
      })
      .catch(() => {
        if (!active) {
          return;
        }
        setTradeLogs([]);
      })
      .finally(() => {
        if (!active) {
          return;
        }
        setLogsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [logRange, showLogSidebar, token, tradeLogIdentity]);

  const anchorParts = getZonedDateParts(monthAnchor, PNL_TIMEZONE);
  const monthYear = anchorParts.year;
  const monthIndex = anchorParts.month - 1;
  const monthWeeks = useMemo(() => buildMonthWeeks(monthYear, monthIndex), [monthYear, monthIndex]);
  const monthSummary = overview.monthSummary;

  const resolveWeeklyMetrics = useCallback((dateKey: string): WeeklyMetrics => {
    const parsed = parseDateKey(dateKey);
    if (!parsed || !performanceAvailable) {
      return {
        weeklyTotalTrades: null,
        weeklyPnlResult: null,
        weeklyMaxWin: null,
        weeklyMaxLoss: null,
        weeklyWinRate: null,
        followsDailyLimit: null
      };
    }
    const weekStart = startOfWeek(parsed);
    const weekStartKey = formatDateKey(weekStart, PNL_TIMEZONE);
    const metrics = overview.weeklyMetrics?.find(week => week.weekStart === weekStartKey);
    return {
      weeklyTotalTrades: metrics?.tradeCount ?? null,
      weeklyPnlResult: metrics?.netPnl ?? null,
      weeklyMaxWin: metrics?.maxWin ?? null,
      weeklyMaxLoss: metrics?.maxLoss ?? null,
      weeklyWinRate: metrics?.winRate ?? null,
      followsDailyLimit: metrics?.followsDailyLimit ?? null
    };
  }, [overview.weeklyMetrics, performanceAvailable]);

  const resolveWeeklyDefaults = useCallback((dateKey: string): WeeklyDefaults => {
    const parsed = parseDateKey(dateKey);
    if (!parsed) {
      return {
        associatedTrades: [],
        metrics: resolveWeeklyMetrics(dateKey)
      };
    }
    const weekStart = startOfWeek(parsed);
    const weekStartKey = formatDateKey(weekStart, PNL_TIMEZONE);
    const weekEnd = new Date(weekStart);
    weekEnd.setUTCDate(weekStart.getUTCDate() + 6);
    const weekEndKey = formatDateKey(weekEnd, PNL_TIMEZONE);
    const associatedTrades = filteredTrades
      .filter((trade) => {
        const tradeDate = resolveTradeDateKey(trade);
        return tradeDate >= weekStartKey && tradeDate <= weekEndKey;
      })
      .map((trade) => trade.TransactionID);
    return {
      associatedTrades,
      metrics: resolveWeeklyMetrics(dateKey)
    };
  }, [filteredTrades, resolveWeeklyMetrics]);

  const selectedDay = selectedDate ? dayMap.get(selectedDate) : null;
  const logDay = logDate ? dayMap.get(logDate) : null;

  const dailyDefaults = useMemo(() => buildDailyLogDefaults(
    logDate ?? formatDateKey(new Date(), PNL_TIMEZONE),
    logDay,
    performanceAvailable,
    deriveOverallFeeling
  ), [deriveOverallFeeling, logDate, logDay, performanceAvailable]);

  const weeklyDefaults = useMemo(
    () => resolveWeeklyDefaults(logDate ?? formatDateKey(new Date(), PNL_TIMEZONE)),
    [logDate, resolveWeeklyDefaults]
  );

  const stats = overview.stats;
  const chartsData = overview.charts;

  const selectedGroup = useMemo(() => {
    if (!detailGroupKey || !selectedDay) {
      return null;
    }
    const group = selectedDay.groups.find((item) => item.key === detailGroupKey) ?? null;
    if (!group) {
      return null;
    }
    const detailTrades = detailTradesByGroup[detailGroupKey]?.trades;
    return detailTrades ? { ...group, trades: detailTrades } : group;
  }, [detailGroupKey, detailTradesByGroup, selectedDay]);

  const selectedTradeRows = useMemo(() => buildTradeDetailRows(selectedGroup?.trades ?? []), [selectedGroup]);

  const selectedGroupDetailState = detailGroupKey ? detailTradesByGroup[detailGroupKey] ?? null : null;

  const tradeDateIndex = selectedDate ? tradeDates.indexOf(selectedDate) : -1;
  const previousTradeDate = tradeDateIndex > 0 ? tradeDates[tradeDateIndex - 1] : null;
  const nextTradeDate = tradeDateIndex >= 0 && tradeDateIndex < tradeDates.length - 1 ? tradeDates[tradeDateIndex + 1] : null;

  const handleSelectDate = (date: string) => {
    setSelectedDate(date);
    setDetailGroupKey(null);
  };

  const handleOpenGroupDetails = (group: MergedTradeGroup) => {
    setDetailGroupKey(group.key);
    if (!token || group.trades.length > 0 || detailTradesByGroup[group.key]?.status === 'loading' || detailTradesByGroup[group.key]?.status === 'succeeded') {
      return;
    }
    setDetailTradesByGroup((previous) => ({
      ...previous,
      [group.key]: {
        status: 'loading',
        trades: previous[group.key]?.trades ?? []
      }
    }));
    const detailScope = overviewScope;
    getPnLCalendarTrades(token, {
      date: group.date,
      symbol: group.symbol,
      strategy: strategyFilter
    })
      .then((response) => {
        if (overviewScopeRef.current !== detailScope) return;
        setDetailTradesByGroup((previous) => ({
          ...previous,
          [group.key]: {
            status: 'succeeded',
            trades: response.trades
          }
        }));
      })
      .catch((error: unknown) => {
        if (overviewScopeRef.current !== detailScope) return;
        const message = error instanceof Error ? error.message : t('pnl_calendar.detail.empty');
        setDetailTradesByGroup((previous) => ({
          ...previous,
          [group.key]: {
            status: 'failed',
            trades: previous[group.key]?.trades ?? [],
            error: message
          }
        }));
      });
  };

  const handleOpenLog = (log: TradeLogRecord) => {
    setLogAiMessage(null);
    setLogDate(log.date);
    setActiveLog(log);
    setLogModalMode('view');
    setLogModalOpen(true);
    setShowLogSidebar(true);
  };

  const handleEditLog = (log: TradeLogRecord) => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    setLogAiMessage(null);
    setLogDate(log.date);
    setActiveLog(log);
    setLogModalMode('edit');
    setLogModalOpen(true);
    setShowLogSidebar(true);
  };

  const handleCreateLog = () => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    setLogAiMessage(null);
    const targetDate = logDate ?? selectedDate ?? formatDateKey(new Date(), PNL_TIMEZONE);
    setLogDate(targetDate);
    setActiveLog(null);
    setLogModalMode('create');
    setLogModalOpen(true);
    setShowLogSidebar(true);
  };

  const handleOpenLogForDate = (date: string, logType: TradeLogRecord['type'] = 'daily', log?: TradeLogRecord | null) => {
    setLogAiMessage(null);
    setLogDate(date);
    setLogModalOpen(true);
    setShowLogSidebar(true);
    const cachedLog = log ?? tradeLogs.find((entry) => entry.date === date && entry.type === logType) ?? null;
    if (demoMode && !cachedLog) {
      setLogModalOpen(false);
      blockDemoOperation();
      return;
    }
    setActiveLog(cachedLog ?? ({ date, type: logType } as TradeLogRecord));
    setLogModalMode(cachedLog ? 'view' : 'create');
    if (cachedLog || !token) {
      return;
    }
    setLogsLoading(true);
    listTradeLogs(token, { start: date, end: date }, tradeLogIdentity)
      .then((logs) => {
        const matchedLog = logs.find((entry) => entry.date === date && entry.type === logType) ?? null;
        if (matchedLog) {
          setTradeLogs((previous) => {
            const next = previous.filter((entry) =>
              matchedLog.id !== undefined ? entry.id !== matchedLog.id : !(entry.date === matchedLog.date && entry.type === matchedLog.type)
            );
            next.push(matchedLog);
            return sortTradeLogs(next);
          });
          setActiveLog(matchedLog);
          setLogModalMode('view');
          return;
        }
      })
      .catch(() => {
      })
      .finally(() => {
        setLogsLoading(false);
      });
  };

  const handleDeleteLog = (log: TradeLogRecord) => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token || log.id === undefined) {
      return;
    }
    const confirmed = window.confirm(
      t('pnl_calendar.logs.confirm_delete', {
        date: log.date,
        type:
          log.type === 'weekly'
            ? t('pnl_calendar.logs.weekly')
            : log.type === 'monthly'
              ? l('Monthly Review', '月复盘')
              : log.type === 'yearly'
                ? l('Annual Review', '年复盘')
                : t('pnl_calendar.logs.daily')
      })
    );
    if (!confirmed) {
      return;
    }
    deleteTradeLog(token, log.id, tradeLogIdentity)
      .then(() => {
        setTradeLogs((prev) => sortTradeLogs(prev.filter((entry) => entry.id !== log.id)));
      })
      .catch(() => {
        // ignore errors
      });
  };

  const handleSaveLog = (payload: TradeLogPayload, logId?: number) => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token) {
      setLogAiMessage(l('Your session has expired. Sign in again before saving.', '登录状态已失效，请重新登录后保存'));
      setLogAiMessageLevel('error');
      return;
    }
    setLogSaving(true);
    setLogAiMessage(l('Saving review log…', '正在保存复盘日志…'));
    setLogAiMessageLevel('info');
    const request = logModalMode === 'edit' && logId
      ? updateTradeLog(token, logId, payload, tradeLogIdentity)
      : createTradeLog(token, payload, tradeLogIdentity);

    request
      .then((saved) => {
        setTradeLogs((prev) => {
          const next = prev.filter((entry) => entry.id !== saved.id);
          next.push(saved);
          return sortTradeLogs(next);
        });
        setLogModalOpen(false);
        setActiveLog(null);
        setLogAiMessage(null);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : l('Failed to save review log', '保存复盘日志失败');
        setLogAiMessage(message);
        setLogAiMessageLevel('error');
      })
      .finally(() => {
        setLogSaving(false);
      });
  };

  const handleGenerateLogAi = (payload: {
    type: 'daily' | 'weekly' | 'monthly' | 'yearly';
    date: string;
    current: TradeLogPayload;
    logId?: number;
  }) => {
    if (demoMode) {
      blockDemoOperation();
      return;
    }
    if (!token) {
      return;
    }
    if (logAiInFlightRef.current) {
      return;
    }
    logAiInFlightRef.current = true;
    const requestSeq = logAiRequestSeqRef.current + 1;
    logAiRequestSeqRef.current = requestSeq;
    let hasResultEvent = false;
    let pendingStreamError: string | null = null;
    setLogAiGenerating(true);
    setLogAiMessage(l('AI is analyzing. Please wait…', 'AI 正在分析中，请稍候…'));
    setLogAiMessageLevel('info');
    streamTradeLogByAiGenerate(
      token,
      {
        period_type: payload.type,
        date: payload.date,
        current_log: payload.current as unknown as Record<string, unknown>
      },
      {
        onEvent: (event) => {
          if (requestSeq !== logAiRequestSeqRef.current) {
            return;
          }
          if (event.type === 'processing') {
            setLogAiMessage(event.message?.trim() || l('AI is analyzing. Please wait…', 'AI 正在分析中，请稍候…'));
            setLogAiMessageLevel('info');
            return;
          }
          if (event.type === 'error') {
            pendingStreamError = (event.message || '').trim() || l('AI generation failed. Try again later.', 'AI 生成失败，请稍后重试');
            if (!hasResultEvent) {
              setLogAiMessage(l('AI returned stage information and is continuing…', 'AI 返回阶段信息，正在继续处理…'));
              setLogAiMessageLevel('info');
            }
            return;
          }
          hasResultEvent = true;
          const generatedRaw = (event.payload ?? {}) as Record<string, unknown>;
          const generated = normalizeAiPayloadToLogRecord(generatedRaw);
          const logIdFromEvent = event.llm?.log_id ?? generated.llm_log_id ?? null;
          const mergedWithPrevious = (previous: TradeLogRecord | null): TradeLogRecord => ({
            ...(previous ?? {}),
            ...generated,
            id: payload.logId ?? previous?.id,
            llm_log_id: logIdFromEvent ?? previous?.llm_log_id ?? null
          });
          setActiveLog((previous) => mergedWithPrevious(previous));
          const ok = Boolean(event.llm?.ok);
          const hasGeneratedFields = hasMeaningfulAiContent(generated);
          if (ok && hasGeneratedFields) {
            setLogAiMessage(l('AI generation completed and the result was filled in', 'AI 生成完成，结果已填充'));
            setLogAiMessageLevel('success');
            return;
          }

          setLogAiMessage(event.llm?.error || l('AI returned without fields that can be filled in', 'AI 已返回，但未包含可填充字段'));
          setLogAiMessageLevel('error');
        }
      }
    )
      .then(() => {
        if (requestSeq !== logAiRequestSeqRef.current) {
          return;
        }
        if (!hasResultEvent && pendingStreamError) {
          setLogAiMessage(pendingStreamError);
          setLogAiMessageLevel('error');
        }
      })
      .catch(() => {
        if (requestSeq !== logAiRequestSeqRef.current) {
          return;
        }
        setLogAiMessage(l('AI generation failed. Try again later.', 'AI 生成失败，请稍后重试'));
        setLogAiMessageLevel('error');
      })
      .finally(() => {
        logAiInFlightRef.current = false;
        if (requestSeq === logAiRequestSeqRef.current) {
          setLogAiGenerating(false);
        }
      });
  };

  const handleCloseModal = () => {
    setSelectedDate(null);
    setDetailGroupKey(null);
  };

  const handleCloseLogModal = () => {
    logAiRequestSeqRef.current += 1;
    logAiInFlightRef.current = false;
    setLogModalOpen(false);
    setActiveLog(null);
    setLogAiGenerating(false);
    setLogSaving(false);
    setLogAiMessage(null);
  };

  const handleDateInputChange = (key: 'start' | 'end') => (event: ChangeEvent<HTMLInputElement>) => {
    setDateRange((prev) => ({ ...prev, [key]: event.target.value }));
    setActiveRangeKey(null);
  };

  const handleQuickRangeSelect = (key: string) => {
    const today = startOfDayInPnlTimezone(new Date());
    const end = new Date(today);
    let start = new Date(today);

    switch (key) {
      case 'week':
        start = startOfWeek(today);
        break;
      case 'month':
        start = startOfMonth(today);
        break;
      case 'last30':
        start = new Date(today);
        start.setUTCDate(today.getUTCDate() - 29);
        break;
      case 'quarter':
        start = startOfQuarter(today);
        break;
      case 'ytd':
        start = startOfYear(today);
        break;
      default:
        start = today;
        break;
    }

    setDateRange({
      start: formatDateInput(start),
      end: formatDateInput(end)
    });
    setActiveRangeKey(key);
  };

  const handleNavigateMonth = (offset: number) => {
    const newDate = buildZonedDate({ year: monthYear, month: monthIndex + offset, date: 1 }, PNL_TIMEZONE);
    setMonthAnchor(newDate);
    monthLockedRef.current = true;
  };

  const handleShowLogSidebar = () => {
    setShowLogSidebar(true);
  };

  const monthLabel = formatWithTimezone(
    monthAnchor,
    { year: 'numeric', month: '2-digit' },
    locale,
    PNL_TIMEZONE
  ) ?? '';

  const renderCalendarLogButton = (date: string, type: 'daily' | 'weekly', log?: TradeLogRecord) => {
    const label = type === 'weekly'
      ? log ? l('Open weekly journal', '打开周复盘') : l('Create weekly journal', '创建周复盘')
      : t(log ? 'pnl_calendar.logs.open' : 'pnl_calendar.logs.create');

    return (
      <button
        type="button"
        className={styles.logButton}
        aria-label={label}
        title={label}
        onClick={(event) => {
          event.stopPropagation();
          handleOpenLogForDate(date, type, log);
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 5h14v14H5z" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 9h8M8 13h8M8 17h5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
    );
  };

  return (
    <div className={clsx(layoutStyles.page, styles.page)}>
      <div className={styles.performanceCalendarLayout}>
        <div className={styles.overviewColumn}>
          <PageHeader title={l("PnL Calendar", "盈亏日历")} description={l("Trading days, account results and journals.", "按交易日查看账户结果与复盘日志。")}/>
          <section className={styles.filterToolbar}>
            <div className={styles.filterToolbarHeader}>
              <button
                type="button"
                className={clsx(styles.filterToggleButton, {
                  [styles.filterToggleButtonOpen]: filtersOpen
                })}
                aria-expanded={filtersOpen}
                aria-controls="pnl-calendar-filters"
                onClick={() => setFiltersOpen((previous) => !previous)}
              >
                <span className={styles.filterToggleIcon}>▾</span>
                <span className={styles.filterToggleLabel}>{t('pnl_calendar.filters.toggle')}</span>
              </button>
              <div className={styles.filterHeaderActions}>
                <button
                  type="button"
                  className={styles.iconToolbarButton}
                  aria-label={l('Share PnL calendar', '分享 PnL 日历')}
                  title={matchedScope ? l('Sharing unavailable for this data scope', '当前数据范围暂不支持分享') : l('Share PnL calendar', '分享 PnL 日历')}
                  disabled={!performanceAvailable || Boolean(matchedScope)}
                  onClick={() => setShareModalOpen(true)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="18" cy="5" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    <circle cx="6" cy="12" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    <circle cx="18" cy="19" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    <path d="m8.2 10.8 7.6-4.5M8.2 13.2l7.6 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={clsx(styles.iconToolbarButton, {
                    [styles.toolbarButtonActive]: showLogSidebar
                  })}
                  aria-pressed={showLogSidebar}
                  aria-label={t('pnl_calendar.logs.open')}
                  title={t('pnl_calendar.logs.open')}
                  onClick={handleShowLogSidebar}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M5 5h14v14H5z" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    <path d="M8 9h8M8 13h8M8 17h5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={styles.iconToolbarButton}
                  aria-label={t('pnl_calendar.logs.create')}
                  title={t('pnl_calendar.logs.create')}
                  onClick={handleCreateLog}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
            </div>
            <div id="pnl-calendar-filters" className={styles.filterContent} hidden={!filtersOpen}>
              <div className={styles.filterRow}>
                <div className={styles.filterField}>
                  <div className={styles.dateInputs}>
                    <input
                      id="pnl-date-start"
                      type="date"
                      className={styles.filterInput}
                      value={dateRange.start}
                      onChange={handleDateInputChange('start')}
                      aria-label={t('pnl_calendar.filters.start_date')}
                    />
                    <span className={styles.dateSeparator}>{t('pnl_calendar.filters.to')}</span>
                    <input
                      id="pnl-date-end"
                      type="date"
                      className={styles.filterInput}
                      value={dateRange.end}
                      onChange={handleDateInputChange('end')}
                      aria-label={t('pnl_calendar.filters.end_date')}
                    />
                  </div>
                  <div className={styles.quickRanges}>
                    {QUICK_RANGES.map((range) => (
                      <button
                        key={range.key}
                        type="button"
                        className={clsx(styles.quickButton, {
                          [styles.quickButtonActive]: activeRangeKey === range.key
                        })}
                        onClick={() => handleQuickRangeSelect(range.key)}
                      >
                        {t(range.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className={styles.filterField}>
                  <input
                    id="pnl-symbol-filter"
                    type="search"
                    className={styles.filterInput}
                    placeholder={t('pnl_calendar.filters.symbol_placeholder')}
                    list="pnl-symbol-options"
                    value={symbolFilter}
                    onChange={(event) => setSymbolFilter(event.target.value)}
                  />
                  <datalist id="pnl-symbol-options">
                    {baseSymbolSuggestions.map((symbol) => (
                      <option key={symbol} value={symbol} />
                    ))}
                  </datalist>
                </div>
                <div className={styles.filterField}>
                  <select
                    id="pnl-strategy-filter"
                    aria-label={l('Strategy', '策略')}
                    className={styles.filterSelect}
                    value={strategyFilter}
                    onChange={(event) => setStrategyFilter(event.target.value)}
                  >
                    <option value="all">{t('pnl_calendar.filters.strategy_all')}</option>
                    {strategyOptions.map((strategy) => (
                      <option key={strategy} value={strategy}>
                        {getPnlStrategyLabel(strategy, deployments, (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en'))}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </section>
          {performanceAvailable && matchedScope ? <PnlMatchedScopeNotice scope={matchedScope} /> : null}
          {performanceAvailable ? <StatsCards
            matchedOnly={Boolean(matchedScope)}
            netPnl={stats.netPnl}
            totalTrades={stats.totalTrades}
            matchedSegmentCount={stats.matchedSegmentCount}
            winRate={stats.winRate}
            winCount={stats.winCount}
            lossCount={stats.lossCount}
            flatCount={stats.flatCount}
            avgTradePnl={stats.avgTradePnl}
            profitFactor={stats.profitFactor}
            avgWinLossRatio={stats.avgWinLossRatio}
            maxDrawdown={stats.maxDrawdown}
            avgDurationMinutes={stats.avgDurationMinutes}
            avgDailyPnl={stats.avgDailyPnl}
            profitDayRate={stats.profitDayRate}
            dayWinCount={stats.dayWinCount}
            dayLossCount={stats.dayLossCount}
            dayFlatCount={stats.dayFlatCount}
          /> : <PnlAvailabilityNotice
            loading={Boolean(token) && (overviewStatus === 'loading' || loadedOverviewScope !== overviewScope)}
            error={loadedOverviewScope === overviewScope ? overviewError : null}
          />}
          {performanceAvailable ? <section className={styles.monthSummaryCard}>
            <h2 className={styles.sectionTitle}>{l('Month summary', '月度汇总')} · {monthLabel}</h2>
            <div className={styles.monthSummaryRow} title={monthSummary.matchedSegmentCount != null ? t('pnl_calendar.detail.matched_segments', { count: monthSummary.matchedSegmentCount }) : undefined}>
              <div className={styles.monthSummaryItem}>
                <span className={styles.summaryLabel}>{t('pnl_calendar.calendar.summary_net')}</span>
                <strong
                  className={clsx(styles.summaryValueCompact, {
                    [styles.positive]: monthSummary.netPnl > 0,
                    [styles.negative]: monthSummary.netPnl < 0
                  })}
                >
                  {formatPnlValue(monthSummary.netPnl)}
                </strong>
              </div>
              <div className={styles.monthSummaryItem}>
                <span className={styles.summaryLabel}>{t('pnl_calendar.calendar.summary_trades_symbols')}</span>
                <strong className={styles.summaryValueCompact}>
                  {monthSummary.tradeCount} / {monthSummary.symbolCount}
                </strong>
              </div>
              <div className={styles.monthSummaryItem}>
                <span className={styles.summaryLabel}>{t('pnl_calendar.calendar.summary_win_rate')}</span>
                <strong className={styles.summaryValueCompact}>
                  {formatPercent(monthSummary.winRate)}
                </strong>
              </div>
              <div className={styles.monthSummaryItem}>
                <span className={styles.summaryLabel}>{t('pnl_calendar.calendar.summary_roi')}</span>
                <strong className={styles.summaryValueCompact}>
                  {formatPercent(monthSummary.roi)}
                </strong>
              </div>
            </div>
          </section> : null}
        </div>
        <section className={styles.calendarLayout}>
          <div className={styles.calendarCard}>
            <div className={styles.calendarHeader}>
              <h2 className={styles.calendarTitle}>{l('PnL Calendar', '盈亏日历')}</h2>
              <div className={styles.calendarActions}>
                <button type="button" className={styles.navButton} onClick={() => handleNavigateMonth(-1)}>
                  {t('pnl_calendar.calendar.prev_month')}
                </button>
                <span className={styles.monthLabel}>{monthLabel}</span>
                <button type="button" className={styles.navButton} onClick={() => handleNavigateMonth(1)}>
                  {t('pnl_calendar.calendar.next_month')}
                </button>
              </div>
            </div>
            <div className={styles.calendarGrid} role="grid">
              <div className={styles.weekdayHeader}>
                {WEEKDAYS.map((day) => (
                  <div key={day} className={styles.weekday}>
                    {t(`pnl_calendar.weekdays.${day}`)}
                  </div>
                ))}
                <div className={clsx(styles.weekday, styles.weekSummaryHeader)}>
                  {t('pnl_calendar.calendar.week_summary')}
                </div>
              </div>
              {monthWeeks.map((week, weekIndex) => {
                const weekdays = week.slice(0, WEEKDAYS.length);
                const saturday = week[WEEKDAYS.length];
                const weekDaysWithData = week.flatMap((date) => {
                  const day = date ? dayMap.get(date) : undefined;
                  return day ? [day] : [];
                });
                const weeklyLog = saturday ? tradeLogs.find((log) => log.type === 'weekly' && log.date === saturday) : undefined;
                if (!weekdays.some(Boolean) && !weekDaysWithData.length && !weeklyLog) {
                  return null;
                }
                const weekTradeCount = weekDaysWithData.reduce((total, day) => total + day.tradeCount, 0);
                const weekNetPnl = weekDaysWithData.reduce((total, day) => total + day.netPnl, 0);
                return (
                  <Fragment key={weekIndex}>
                    {weekdays.map((date, dayIndex) => {
                      if (!date) {
                        return <div key={dayIndex} className={styles.emptyCell} />;
                      }
                      const dayData = dayMap.get(date);
                      const hasTrades = Boolean(dayData && (dayData.tradeCount > 0 || (dayData.matchedSegmentCount ?? 0) > 0));
                      const dayLog = tradeLogs.find((log) => log.type === 'daily' && log.date === date);
                      return (
                        <div
                          key={date}
                          role={hasTrades ? 'button' : undefined}
                          tabIndex={hasTrades ? 0 : undefined}
                          className={clsx(styles.dayCell, hasTrades ? styles.dayCellActive : styles.dayCellInactive)}
                          title={hasTrades ? date : undefined}
                          onClick={hasTrades ? () => handleSelectDate(date) : undefined}
                          onKeyDown={hasTrades ? (event) => {
                            if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                              event.preventDefault();
                              handleSelectDate(date);
                            }
                          } : undefined}
                        >
                          <div className={styles.dayHeader}>
                            <div className={styles.dayNumber}>{formatDayNumber(date)}</div>
                            {hasTrades ? (
                              <div className={styles.dayHeaderActions}>
                                <span className={styles.dayBadge} title={t('pnl_calendar.calendar.week_summary_trades', { count: dayData?.tradeCount ?? 0 })}>
                                  {t('pnl_calendar.calendar.cell_trades', { count: dayData?.tradeCount ?? 0 })}
                                </span>
                                {renderCalendarLogButton(date, 'daily', dayLog)}
                              </div>
                            ) : null}
                          </div>
                          {dayData ? (
                            <div className={clsx(styles.dayPnl, {
                              [styles.positive]: dayData.netPnl > 0,
                              [styles.negative]: dayData.netPnl < 0
                            })}>
                              {formatPnlValue(dayData.netPnl)}
                            </div>
                          ) : null}
                          {hasTrades ? (
                            <div className={styles.dayMeta} title={dayData?.matchedSegmentCount != null ? t('pnl_calendar.detail.matched_segments', { count: dayData.matchedSegmentCount }) : undefined}>
                              <span className={styles.dayMetaPrimary}>
                                {t('pnl_calendar.calendar.cell_symbols', { count: dayData?.symbolCount ?? 0 })}
                              </span>
                              <span className={styles.dayMetaSecondary}>
                                {t('pnl_calendar.calendar.cell_win_rate', { value: formatPercent(dayData?.winRate ?? null) })}
                              </span>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                    <div className={clsx(styles.dayCell, styles.weekSummaryCell)}>
                      {performanceAvailable ? (
                        <div className={styles.dayWeekSummary}>
                          <strong className={clsx(styles.weekSummaryValue, {
                            [styles.positive]: weekNetPnl > 0,
                            [styles.negative]: weekNetPnl < 0
                          })}>{formatPnlValue(weekNetPnl)}</strong>
                          <span className={styles.weekSummaryMetaPrimary} title={t('pnl_calendar.calendar.week_summary_trades', { count: weekTradeCount })}>
                            {t('pnl_calendar.calendar.cell_trades', { count: weekTradeCount })}
                          </span>
                        </div>
                      ) : null}
                      {saturday ? renderCalendarLogButton(saturday, 'weekly', weeklyLog) : null}
                    </div>
                  </Fragment>
                );
              })}
            </div>
          </div>
          <div
            className={clsx(styles.logSidebarWrapper, {
              [styles.logSidebarHidden]: !showLogSidebar
            })}
            ref={logSidebarRef}
            role={showLogSidebar ? 'dialog' : undefined}
            aria-modal={showLogSidebar ? true : undefined}
            aria-label={t('pnl_calendar.logs.title')}
            tabIndex={-1}
            aria-hidden={!showLogSidebar}
          >
            <LogSidebar
              logs={tradeLogs}
              loading={logsLoading}
              activeLogId={activeLog?.id ?? null}
              onOpen={handleOpenLog}
              onEdit={handleEditLog}
              onDelete={handleDeleteLog}
            />
          </div>
        </section>
      </div>
      {showLogSidebar ? (
        <button
          type="button"
          className={styles.logSidebarBackdrop}
          aria-label={t('pnl_calendar.logs.close_sidebar')}
          onClick={logSidebarDismiss.handleBackdropClick}
        />
      ) : null}

      {performanceAvailable ? <ChartsSection
        matchedOnly={Boolean(matchedScope)}
        dailyNet={chartsData.dailyNet}
        dailyCumulative={matchedScope ? chartsData.dailyCumulative : loadedEquityScope === equityScope ? equityCharts.equity : EMPTY_OVERVIEW.charts.dailyCumulative}
        drawdown={matchedScope ? chartsData.drawdown : loadedEquityScope === equityScope ? equityCharts.drawdown : EMPTY_OVERVIEW.charts.drawdown}
        durationPerformance={chartsData.durationPerformance}
        timePerformance={chartsData.timePerformance}
        symbolPerformance={chartsData.symbolPerformance}
        topProfitableSymbols={chartsData.topProfitableSymbols}
        mostLossSymbols={chartsData.mostLossSymbols}
        weeklyStats={chartsData.weeklyStats}
      /> : null}
      <PnlShareModal
        key={brokerAccountScope}
        open={shareModalOpen && performanceAvailable && !matchedScope}
        token={token ?? ''}
        brokerAccountId={selectedBrokerAccountId || null}
        english={(i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en')}
        onClose={() => setShareModalOpen(false)}
      />
      <Modal
        open={performanceAvailable && Boolean(selectedDate)}
        title={
          selectedDate
            ? `${t('pnl_calendar.detail.summary_title')} ${formatDetailTitleDate(selectedDate)}`
            : t('pnl_calendar.detail.summary_title')
        }
        subtitle={
          selectedDay
            ? t('pnl_calendar.detail.subtitle', {
                pnl: formatPnlValue(selectedDay.netPnl),
                trades: selectedDay.tradeCount
              })
            : undefined
        }
        onClose={handleCloseModal}
        size="lg"
        headerActions={
          <div className={styles.modalNav}>
            <button
              type="button"
              className={styles.modalNavButton}
              onClick={() => previousTradeDate && handleSelectDate(previousTradeDate)}
              disabled={!previousTradeDate}
            >
              {t('pnl_calendar.detail.prev_day')}
            </button>
            <button
              type="button"
              className={styles.modalNavButton}
              onClick={() => nextTradeDate && handleSelectDate(nextTradeDate)}
              disabled={!nextTradeDate}
            >
              {t('pnl_calendar.detail.next_day')}
            </button>
          </div>
        }
      >
        {selectedDay ? (
          <div className={styles.modalContent}>
            <div className={styles.modalSummary}>
              <div className={styles.modalSummaryItem}>
                <span>{t('pnl_calendar.detail.summary_net')}</span>
                <strong className={clsx({
                  [styles.positive]: selectedDay.netPnl > 0,
                  [styles.negative]: selectedDay.netPnl < 0
                })}>
                  {formatPnlValue(selectedDay.netPnl)}
                </strong>
              </div>
              <div className={styles.modalSummaryItem}>
                <span>{t('pnl_calendar.detail.summary_trades_symbols')}</span>
                <strong>{selectedDay.tradeCount} / {selectedDay.symbolCount}</strong>
              </div>
              <div className={styles.modalSummaryItem}>
                <span>{t('pnl_calendar.detail.summary_win_rate')}</span>
                <strong>{formatPercent(selectedDay.winRate)}</strong>
              </div>
              <div className={styles.modalSummaryItem}>
                <span>{t('pnl_calendar.detail.summary_roi')}</span>
                <strong>{formatPercent(selectedDay.roi)}</strong>
              </div>
            </div>
            {selectedDay.matchedSegmentCount != null ? <p>{t('pnl_calendar.detail.matched_segments', { count: selectedDay.matchedSegmentCount })}</p> : null}
            {selectedGroup ? (
              <div className={styles.detailSection}>
                <div className={styles.detailHeader}>
                  <div>
                    <h3 className={styles.detailTitle}>
                      {selectedGroup.symbol} · {t(`pnl_calendar.detail.side.${selectedGroup.side.toLowerCase()}`)}
                    </h3>
                    <p className={styles.detailSubtitle}>
                      {t('pnl_calendar.detail.merged_subtitle', {
                        trades: selectedGroup.tradeTimes,
                        pnl: formatPnlValue(selectedGroup.netPnl)
                      })}
                    </p>
                    {selectedGroup.matchedSegmentCount != null ? <p>{t('pnl_calendar.detail.matched_segments', { count: selectedGroup.matchedSegmentCount })}</p> : null}
                  </div>
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => setDetailGroupKey(null)}
                  >
                    {t('pnl_calendar.detail.back_to_groups')}
                  </button>
                </div>
                <div className={styles.tableWrapper}>
                  <table className={styles.detailTable}>
                    <thead>
                      <tr>
                        <th>{t('pnl_calendar.detail.table.id')}</th>
                        <th>{t('pnl_calendar.detail.table.open_time')}</th>
                        <th>{t('pnl_calendar.detail.table.close_time')}</th>
                        <th>{t('pnl_calendar.detail.table.entry_strategies')}</th>
                        <th>{t('pnl_calendar.detail.table.instrument')}</th>
                        <th>{t('pnl_calendar.detail.table.side')}</th>
                        <th>{t('pnl_calendar.detail.table.quantity')}</th>
                        <th>{t('pnl_calendar.detail.table.trade_times')}</th>
                        <th>{t('pnl_calendar.detail.table.net_pnl')}</th>
                        <th>{t('pnl_calendar.detail.table.net_roi')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedGroupDetailState?.status === 'loading' ? (
                        <tr>
                          <td colSpan={10} className={styles.tableStatusCell}>
                            {t('pnl_calendar.common.loading')}
                          </td>
                        </tr>
                      ) : selectedGroupDetailState?.status === 'failed' ? (
                        <tr>
                          <td colSpan={10} className={styles.tableStatusCell}>
                            {selectedGroupDetailState.error ?? t('pnl_calendar.detail.empty')}
                          </td>
                        </tr>
                      ) : selectedGroup.trades.length === 0 ? (
                        <tr>
                          <td colSpan={10} className={styles.tableStatusCell}>
                            {t('pnl_calendar.detail.empty')}
                          </td>
                        </tr>
                      ) : (
                        selectedTradeRows.map((trade) => (
                          <tr key={trade.detailKey}>
                            <td className={styles.cellId} title={trade.TransactionID}>
                              {trade.detailStatus === 'segment' ? trade.TransactionID || t('pnl_calendar.common.empty') : trade.TransactionID.slice(0, 12)}
                              <div>{trade.detailStatus === 'completed' ? l('Completed trade', '完成交易') : trade.detailStatus === 'partial' ? l('Partial realization', '部分平仓') : l('Execution segment', '成交片段')}</div>
                              {trade.detailStatus !== 'segment' ? <small>{l(`${trade.segmentCount} matched segments · this day`, `当日 ${trade.segmentCount} 个成交片段`)}</small> : null}
                            </td>
                            <td>{formatDateTime(trade.OpenDateTime)}</td>
                            <td>{formatDateTime(trade.DateTime)}</td>
                            <td>
                              {(() => {
                                const entryStrategies = resolveTradeEntryStrategies(trade);
                                if (entryStrategies.length === 0) {
                                  return t('pnl_calendar.common.empty');
                                }
                                return (
                                  <div className={styles.strategyList}>
                                    {entryStrategies.map((strategyName) => (
                                      <span key={`${trade.TransactionID}-${strategyName}`} className={styles.strategyListItem}>
                                        {strategyName}
                                      </span>
                                    ))}
                                  </div>
                                );
                              })()}
                            </td>
                            <td>{formatInstrument(trade.Instrument)}</td>
                            <td>
                              {trade.PositionSide
                                ? t(`pnl_calendar.detail.side.${trade.PositionSide.toLowerCase()}`)
                                : t('pnl_calendar.common.empty')}
                            </td>
                            <td>{trade.Quantity}</td>
                            <td>{formatTradeDuration(resolveTradeDurationMinutes(trade.OpenDateTime, trade.DateTime))}</td>
                            <td
                              title={trade.PnlAllocation === 'quantity' ? l('Entry fill data is unavailable; PnL is allocated by matched quantity.', '缺少开仓成交数据；PnL 按匹配数量分摊。') : undefined}
                              className={clsx({
                                [styles.positive]: trade.FifoPnlRealized > 0,
                                [styles.negative]: trade.FifoPnlRealized < 0
                              })}
                            >
                              {formatPnlValue(trade.FifoPnlRealized ?? 0)}
                            </td>
                            <td>{formatPercent(trade.NetRoi ?? null)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className={styles.detailSection}>
                <h3 className={styles.detailTitle}>{t('pnl_calendar.detail.group_title')}</h3>
                <div className={styles.tableWrapper}>
                  <table className={styles.detailTable}>
                    <thead>
                      <tr>
                        <th>{t('pnl_calendar.detail.table.instrument')}</th>
                        <th>{t('pnl_calendar.detail.table.symbol')}</th>
                        <th>{t('pnl_calendar.detail.table.merged_trades')}</th>
                        {selectedDay.groups.some(group => group.matchedSegmentCount != null) ? <th>{t('pnl_calendar.detail.table.matched_segments')}</th> : null}
                        <th>{t('pnl_calendar.detail.table.net_pnl')}</th>
                        <th>{t('pnl_calendar.detail.table.net_roi')}</th>
                        <th>{t('pnl_calendar.detail.table.win_rate')}</th>
                        <th>{t('pnl_calendar.detail.table.roi')}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {selectedDay.groups.map((group) => {
                        return (
                          <tr key={group.key}>
                            <td>{formatInstrument(group.instrument)}</td>
                            <td>{group.symbol}</td>
                            <td>{group.tradeTimes}</td>
                            {selectedDay.groups.some(item => item.matchedSegmentCount != null) ? <td>{group.matchedSegmentCount ?? t('pnl_calendar.common.empty')}</td> : null}
                            <td
                              className={clsx({
                                [styles.positive]: group.netPnl > 0,
                                [styles.negative]: group.netPnl < 0
                              })}
                            >
                              {formatPnlValue(group.netPnl)}
                            </td>
                            <td>{formatPercent(group.netRoi)}</td>
                            <td>{formatPercent(group.tradeTimes ? group.winCount / group.tradeTimes : null)}</td>
                            <td>{formatPercent(group.roi)}</td>
                            <td>
                              <button
                                type="button"
                                className={styles.linkButton}
                                onClick={() => handleOpenGroupDetails(group)}
                              >
                                {t('pnl_calendar.detail.view_details')}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className={styles.modalEmpty}>{t('pnl_calendar.detail.empty')}</div>
        )}
      </Modal>
      <ModalDismissContext.Provider value={logSidebarDismiss.layer}>
      <LogModal
        open={logModalOpen}
        mode={logModalMode}
        log={activeLog}
        date={logDate}
        dailyDefaults={dailyDefaults}
        weeklyDefaults={weeklyDefaults}
        onClose={handleCloseLogModal}
        onSave={handleSaveLog}
        onEdit={() => {
          if (demoMode) {
            blockDemoOperation();
            return;
          }
          setLogModalMode('edit');
        }}
        onGenerateAi={handleGenerateLogAi}
        aiCreditEstimate={logAiCreditEstimate}
        aiGenerating={logAiGenerating}
        saving={logSaving}
        aiMessage={logAiMessage}
        aiMessageLevel={logAiMessageLevel}
      />
      </ModalDismissContext.Provider>
    </div>
  );
}

export default PnLCalendarPage;
