import {useEffect, useRef, useState} from 'react';
import {subscribeWebSocket} from '@services/websocketHub';
import {normalizeTickerPayload} from '@services/marketRealtime';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import type {MarketTickerSnapshot} from '@features/dashboard/types';
import styles from '../../pages/MobileMonitorPage.module.css';

export const mobileWatchQuoteTransport = {subscribe: subscribeWebSocket};

/** Only visible watch tiles subscribe; no bar/depth/history reads or polling. */
export default function MobileWatchQuote({symbol, onOpen}: {symbol:string; onOpen:()=>void}) {
  const {scopeKey, getToken} = useAuthenticatedScope();
  const element = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  const [quote, setQuote] = useState<MarketTickerSnapshot|null>(null);
  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: element.current.closest('[data-mobile-watchlist]'), threshold: 0.5,
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setQuote(null);
    if (!visible || !scopeKey) return;
    let active = true;
    const subscription = mobileWatchQuoteTransport.subscribe({name:`mobile-watch:${symbol}`, path:'/ws/events', tokenProvider:getToken,
      onOpen: () => subscription.send({action:'subscribe', topics:['market.price.latest'], symbol}),
      onMessage: raw => {
        if (!active) return;
        try {
          const event = JSON.parse(raw);
          const snapshot = event.snapshot ?? event.payload?.snapshot ?? event.snapshots;
          const payload = Object.entries(snapshot ?? {}).find(([topic]) => topic.startsWith('market.price.latest'))?.[1]
            ?? ((String(event.event ?? event.topic ?? '').startsWith('market.price.latest')) ? event.payload ?? event.data : null);
          if (!payload) return;
          const next = normalizeTickerPayload(payload, symbol);
          if (next?.symbol.toUpperCase() === symbol.toUpperCase()) setQuote(next);
        } catch { /* Ignore unrelated envelopes; unavailable prices stay unavailable. */ }
      },
    });
    return () => {active = false; subscription.dispose();};
  }, [visible, symbol, scopeKey, getToken]);
  const price = quote?.last ?? quote?.midPrice;
  const change = quote?.changePercent;
  return <button ref={element} type="button" className={styles.watchQuote} onClick={onOpen}>
    <strong>{symbol}</strong>
    <span>{price == null ? '—' : price.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2})}</span>
    <small className={change == null ? undefined : change >= 0 ? styles.positive : styles.negative}>{change == null ? '—' : `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`}</small>
  </button>;
}
