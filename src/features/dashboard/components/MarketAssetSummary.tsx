import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import { fetchMarketAssetQuote, fetchMarketHistorical, type MarketAssetQuote } from '@services/marketApi';
import type { MarketSubscriptionMetadata, MarketTickerSnapshot, SymbolInfo } from '../types';
import styles from './MarketNewsPanel.module.css';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const RANGE_WEEKS = 52;
type PriceRange = { low: number; high: number };

function finite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function PriceRangeRow({ label, range, last, open, format }: {
  label: string;
  range: PriceRange;
  last: number | null;
  open: number | null;
  format: (value: number) => string;
}) {
  const { low, high } = range;
  const position = (price: number | null) => price === null || high === low ? null
    : Math.max(0, Math.min(100, (price - low) * 100 / (high - low)));
  const currentPosition = position(last);
  const openPosition = position(open);
  const direction = last === null || open === null || last === open ? null : last > open ? 'up' : 'down';
  return <div className={styles.range} role="group" aria-label={label}>
    <div className={styles.rangeValues}>
      <span>{format(low)}</span>
      <span className={styles.rangeLabel}>{label}</span>
      <span>{format(high)}</span>
    </div>
    <div className={styles.rangeTrack} aria-hidden="true">
      {direction && openPosition !== null && currentPosition !== null && (
        <span className={styles.rangeFill} data-tone={direction} style={{
          left: `${Math.min(openPosition, currentPosition)}%`,
          width: `${Math.abs(openPosition - currentPosition)}%`
        }} />
      )}
      {currentPosition !== null && (
        <span className={styles.rangeMarker} style={{ left: `${currentPosition}%` }} />
      )}
    </div>
  </div>;
}

export default function MarketAssetSummary({ token, symbol, instrument, ticker, subscription }: {
  token: string;
  symbol: string;
  instrument?: SymbolInfo;
  ticker: MarketTickerSnapshot | null;
  subscription: MarketSubscriptionMetadata | null;
}) {
  const { t, i18n } = useTranslation();
  const [quote, setQuote] = useState<MarketAssetQuote | null>(null);
  const [yearRange, setYearRange] = useState<PriceRange | null>(null);
  const [sessionTime, setSessionTime] = useState(Date.now);
  const [quoteRefreshAt, setQuoteRefreshAt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchMarketAssetQuote(token, symbol, controller.signal).then(result => {
      if (!controller.signal.aborted && result.symbol === symbol) setQuote(result);
    }).catch(() => {});
    return () => controller.abort();
  }, [token, symbol, quoteRefreshAt]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const end = Date.now();
    const start = end - RANGE_WEEKS * WEEK_MS;
    fetchMarketHistorical(token, {
      symbol, timeframe: '1d', start: new Date(start).toISOString(), end: new Date(end).toISOString(),
      scheduleBackfill: false, signal
    }).then(result => {
      if (signal.aborted || result.symbol !== symbol) return;
      const bars = result.items.filter(bar => {
        const stamp = Date.parse(bar.timestamp);
        return stamp >= start && stamp <= end && finite(bar.low) && finite(bar.high) && bar.high >= bar.low;
      });
      const weeks = new Set(bars.map(bar => Math.min(
        RANGE_WEEKS - 1, Math.floor((Date.parse(bar.timestamp) - start) / WEEK_MS)
      )));
      if (weeks.size !== RANGE_WEEKS) return;
      setYearRange({ low: Math.min(...bars.map(bar => bar.low)), high: Math.max(...bars.map(bar => bar.high)) });
    }).catch(() => {});
    return () => controller.abort();
  }, [token, symbol]);

  const marketSession = quote?.market_session;
  useEffect(() => {
    if (!marketSession) return;
    let timer: number | undefined;
    const update = () => {
      const now = Date.now();
      setSessionTime(now);
      const next = marketSession.transitions.find(change => Date.parse(change.at) > now);
      if (next) timer = window.setTimeout(update, Date.parse(next.at) - now);
    };
    update();
    return () => window.clearTimeout(timer);
  }, [marketSession]);

  const live = ticker?.symbol === symbol ? ticker : null;
  const contract = subscription?.symbol === symbol ? subscription : null;
  const liveTime = Date.parse(live?.updatedAt ?? '');
  const quoteTime = Date.parse(quote?.timestamp ?? '');
  const reopenedAt = marketSession?.transitions.reduce((latest, change) => {
    const timestamp = Date.parse(change.at);
    return change.is_open && timestamp <= liveTime ? Math.max(latest, timestamp) : latest;
  }, 0) ?? 0;
  // A live quote in the next session triggers one snapshot for its open and
  // daily extremes. The session clock itself does not make network requests.
  useEffect(() => {
    if (reopenedAt) setQuoteRefreshAt(previous => Math.max(previous, reopenedAt));
  }, [reopenedAt]);

  const liveIsNewer = Number.isFinite(liveTime) && (!Number.isFinite(quoteTime) || liveTime >= quoteTime);
  const last = (liveIsNewer ? [live?.last, quote?.last] : [quote?.last, live?.last]).find(finite) ?? null;
  const rangeSession = Math.max(reopenedAt, quoteRefreshAt);
  const quoteBelongsToSession = !rangeSession || quoteTime >= rangeSession;
  const close = quoteBelongsToSession && finite(quote?.close) ? quote.close : null;
  const change = last !== null && close !== null ? last - close : null;
  const tone = change === null || change === 0 ? 'flat' : change > 0 ? 'up' : 'down';
  const asOf = liveIsNewer ? liveTime : quoteTime;
  const marketOpen = marketSession?.transitions.reduce(
    (opened, change) => Date.parse(change.at) <= sessionTime ? change.is_open : opened,
    marketSession.is_open
  );
  const marketStatusLabel = marketOpen === undefined ? undefined
    : t(marketOpen ? 'dashboard.news.marketOpen' : 'dashboard.news.marketClosed');
  const sessionOpenPrice = quoteBelongsToSession && finite(quote?.open) ? quote.open : null;
  const bid = liveIsNewer && finite(live?.bid) ? live.bid : quote?.bid;
  const ask = liveIsNewer && finite(live?.ask) ? live.ask : quote?.ask;
  const bidSize = bid === quote?.bid ? quote?.bid_size : null;
  const askSize = ask === quote?.ask ? quote?.ask_size : null;
  const range = quoteBelongsToSession && finite(quote?.low) && finite(quote?.high) && quote.high >= quote.low
    ? { low: quote.low, high: quote.high } : null;
  const longRange = yearRange && range ? {
    low: Math.min(yearRange.low, range.low), high: Math.max(yearRange.high, range.high)
  } : yearRange;
  const exchange = quote?.exchange || contract?.exchange || instrument?.exchange;
  const currency = quote?.currency || contract?.currency;
  const secType = instrument?.secType || contract?.secType || live?.secType || quote?.sec_type;
  const liveSuppliesLast = finite(live?.last) && (liveIsNewer || !finite(quote?.last));
  const preferLiveIdentity = liveSuppliesLast || (last === null && liveIsNewer);
  const quoteSymbol = quote?.local_symbol?.trim() || quote?.localSymbol?.trim();
  const liveSymbol = live?.localSymbol?.trim();
  const contractCodes = preferLiveIdentity ? [liveSymbol, quoteSymbol] : [quoteSymbol, liveSymbol];
  const displaySymbol = secType?.toUpperCase() === 'FUT'
    ? [...contractCodes, contract?.localSymbol?.trim()].find(code => code && code.toUpperCase() !== symbol.toUpperCase()) ?? symbol
    : symbol;
  const description = instrument?.description?.trim();
  const hasDescription = description && description.toUpperCase() !== symbol.toUpperCase();
  const locale = i18n.resolvedLanguage;
  const number = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 8 });
  const signed = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero'
  });

  return <section className={styles.asset} aria-label={t('dashboard.news.asset')}>
    <div className={styles.assetHeader}>
      <div>
        {hasDescription && <h3 className={styles.assetName}>{description}</h3>}
        <div className={styles.assetPrice} data-tone={tone}>
          <strong>{last === null ? '—' : number.format(last)}</strong>
          <div className={styles.assetIdentity}>
            <b>{exchange && exchange !== '—' ? `${displaySymbol}/${exchange}` : displaySymbol}</b>
            {currency && <span>{currency}</span>}
          </div>
        </div>
        {change !== null && <div className={styles.assetChange} data-tone={tone}>
          <span>{signed.format(change)}</span>
          {close !== null && close !== 0 && <span>{percent.format(change / Math.abs(close))}</span>}
        </div>}
        {Number.isFinite(asOf) && <p className={styles.quoteTime}>{t('dashboard.news.quoteTime', {
          time: new Intl.DateTimeFormat(locale, { timeStyle: 'medium' }).format(asOf)
        })}</p>}
      </div>
      {(marketStatusLabel || finite(bid) || finite(ask)) && <div className={styles.marketDetails}>
        {marketStatusLabel && <span className={styles.marketStatus} role="img" aria-label={marketStatusLabel}
          title={marketStatusLabel} data-tone={marketOpen ? 'up' : 'down'}>
          <WorkspaceIcon name={marketOpen ? 'circleCheck' : 'circleMinus'} />
        </span>}
        {(finite(bid) || finite(ask)) && <div className={styles.quoteSides}>
          {finite(bid) && <span className={styles.bid} title={t('dashboard.news.bid')}>
            {number.format(bid)}{finite(bidSize) && bidSize > 0 ? ` × ${bidSize}` : ''}
          </span>}
          {finite(ask) && <span className={styles.ask} title={t('dashboard.news.ask')}>
            {number.format(ask)}{finite(askSize) && askSize > 0 ? ` × ${askSize}` : ''}
          </span>}
        </div>}
      </div>}
    </div>
    {range && <PriceRangeRow label={t('dashboard.news.dayRange')} range={range}
      last={last} open={sessionOpenPrice} format={number.format} />}
    {longRange && <PriceRangeRow label={t('dashboard.news.yearRange')} range={longRange}
      last={last} open={sessionOpenPrice} format={number.format} />}
  </section>;
}
