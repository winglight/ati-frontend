import { useEffect, useState } from 'react';
import { useTranslation } from '@i18n';
import { fetchMarketAssetQuote, fetchMarketHistorical, type MarketAssetQuote } from '@services/marketApi';
import type { MarketSubscriptionMetadata, MarketTickerSnapshot, SymbolInfo } from '../types';
import styles from './MarketNewsPanel.module.css';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const RANGE_WEEKS = 52;
type PriceRange = { low: number; high: number };

function finite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function PriceRangeRow({ label, range, last, format }: {
  label: string;
  range: PriceRange;
  last: number | null;
  format: (value: number) => string;
}) {
  const { low, high } = range;
  const position = last === null || high === low ? null : Math.max(0, Math.min(1, (last - low) / (high - low)));
  return <div className={styles.range} role="group" aria-label={label}>
    <div className={styles.rangeValues}>
      <span>{format(low)}</span>
      <span className={styles.rangeLabel}>{label}</span>
      <span>{format(high)}</span>
    </div>
    <div className={styles.rangeTrack} aria-hidden="true">
      {position !== null && <span className={styles.rangeMarker} style={{ left: `${position * 100}%` }} />}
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

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const end = Date.now();
    const start = end - RANGE_WEEKS * WEEK_MS;
    fetchMarketAssetQuote(token, symbol, signal).then(result => {
      if (!signal.aborted && result.symbol === symbol &&
        (result.status === 'ok' || result.reason === 'market_closed')) setQuote(result);
    }).catch(() => {});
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

  const live = ticker?.symbol === symbol ? ticker : null;
  const contract = subscription?.symbol === symbol ? subscription : null;
  const liveTime = Date.parse(live?.updatedAt ?? '');
  const quoteTime = Date.parse(quote?.timestamp ?? '');
  const liveIsNewer = Number.isFinite(liveTime) && (!Number.isFinite(quoteTime) || liveTime >= quoteTime);
  const last = (liveIsNewer ? [live?.last, quote?.last] : [quote?.last, live?.last]).find(finite) ?? null;
  const close = finite(quote?.close) ? quote.close : null;
  const change = last !== null && close !== null ? last - close : null;
  const tone = change === null || change === 0 ? 'flat' : change > 0 ? 'up' : 'down';
  const asOf = liveIsNewer ? liveTime : quoteTime;
  const closed = (quote?.reason === 'market_closed' || quote?.reason === 'market_closed_cached') &&
    !(liveIsNewer && liveTime !== quoteTime && finite(live?.last));
  const bid = liveIsNewer && finite(live?.bid) ? live.bid : quote?.bid;
  const ask = liveIsNewer && finite(live?.ask) ? live.ask : quote?.ask;
  const bidSize = bid === quote?.bid ? quote?.bid_size : null;
  const askSize = ask === quote?.ask ? quote?.ask_size : null;
  const range = finite(quote?.low) && finite(quote?.high) && quote.high >= quote.low
    ? { low: quote.low, high: quote.high } : null;
  const longRange = yearRange && range ? {
    low: Math.min(yearRange.low, range.low), high: Math.max(yearRange.high, range.high)
  } : yearRange;
  const exchange = quote?.exchange || contract?.exchange || instrument?.exchange;
  const currency = quote?.currency || contract?.currency;
  const description = instrument?.description?.trim();
  const hasDescription = description && description.toUpperCase() !== symbol.toUpperCase();
  const locale = i18n.resolvedLanguage;
  const number = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 8 });
  const signed = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero'
  });

  return <section className={styles.asset} aria-label={t('dashboard.news.asset')}>
    <h3 className={styles.assetName}>{hasDescription ? description : symbol}</h3>
    {(hasDescription || exchange) && <p className={styles.assetMeta}>
      {[hasDescription ? symbol : null, exchange].filter(Boolean).join(' · ')}
    </p>}
    <div className={styles.assetPrice} data-tone={tone}>
      <strong>{last === null ? '—' : number.format(last)}</strong>
      {currency && <span>{currency}</span>}
    </div>
    {change !== null && <div className={styles.assetChange} data-tone={tone}>
      <span>{signed.format(change)}</span>
      {close !== null && close !== 0 && <span>{percent.format(change / Math.abs(close))}</span>}
    </div>}
    {closed ? <p className={styles.quoteTime}>{t('dashboard.news.marketClosed')}</p> :
      Number.isFinite(asOf) && <p className={styles.quoteTime}>{t('dashboard.news.quoteTime', {
        time: new Intl.DateTimeFormat(locale, { timeStyle: 'medium' }).format(asOf)
      })}</p>}
    {(finite(bid) || finite(ask)) && <div className={styles.quoteSides}>
      {finite(bid) && <span className={styles.bid} title={t('dashboard.news.bid')}>
        {number.format(bid)}{finite(bidSize) && bidSize > 0 ? ` × ${bidSize}` : ''}
      </span>}
      {finite(ask) && <span className={styles.ask} title={t('dashboard.news.ask')}>
        {number.format(ask)}{finite(askSize) && askSize > 0 ? ` × ${askSize}` : ''}
      </span>}
    </div>}
    {range && <PriceRangeRow label={t('dashboard.news.dayRange')} range={range} last={last} format={number.format} />}
    {longRange && <PriceRangeRow label={t('dashboard.news.yearRange')} range={longRange} last={last} format={number.format} />}
  </section>;
}
