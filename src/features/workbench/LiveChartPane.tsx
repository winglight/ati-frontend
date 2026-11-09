import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import type { AnyAction } from 'redux';
import type { AppDispatch } from '@store/index';
import { useAppDispatch } from '@store/hooks';
import { useAuthenticatedScope } from '../../hooks/useAuthenticatedScope';
import marketReducer, { setMarketKlineSnapshot, setSelectedSymbol, setSelectedTimeframe, setTickerSnapshot } from '@store/slices/marketSlice';
import { loadMarketSnapshot } from '@services/marketApi';
import { MarketRealtimeClient } from '@services/marketRealtime';
import CandlestickChart, { type PriceOverlay } from '@features/dashboard/components/CandlestickChart';
import { buildOrderTradeMarkers } from '@features/market/tradeMarkers';
import type { OrderItem, SymbolInfo, TradeMarker } from '@features/dashboard/types';
import styles from './LiveChartPane.module.css';

/** Each visible pane owns its bars and subscription; switching one never replaces another. */
export default function LiveChartPane({initialSymbol, symbols = [], orders = [], overlays = [], tradeMarkers = [], height = 320, fitViewport = false}: {
  initialSymbol: string; symbols?: SymbolInfo[]; orders?: OrderItem[]; overlays?: PriceOverlay[]; tradeMarkers?: TradeMarker[]; height?: number; fitViewport?: boolean;
}) {
  useWorkbenchLocale();
  const paneId = useId();
  const appDispatch = useAppDispatch();
  const {scopeKey, getToken} = useAuthenticatedScope();
  const [symbol, setSymbol] = useState(initialSymbol);
  const [timeframe, setTimeframe] = useState('5m');
  const [locked, setLocked] = useState(true);
  const [revision, setRevision] = useState(0);
  const [state, dispatch] = useReducer(marketReducer, undefined, () => marketReducer(undefined, {type: '@@init'}));
  const symbolsRef = useRef(symbols);
  symbolsRef.current = symbols;
  const stateRef = useRef(state);
  stateRef.current = state;
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [fittedHeight,setFittedHeight] = useState(height);
  useEffect(() => {
    if (!fitViewport || !frameRef.current) return;
    const frame = frameRef.current;
    const measure = () => setFittedHeight(Math.max(1,Math.floor(frame.getBoundingClientRect().height)));
    const observer = new ResizeObserver(measure);observer.observe(frame);measure();
    return () => observer.disconnect();
  }, [fitViewport]);
  useEffect(() => {if (!locked || !symbol) setSymbol(initialSymbol);}, [initialSymbol, locked, symbol]);
  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  useEffect(() => {
    if (!scopeKey || !symbol) return;
    const token = getToken();
    if (!token) return;
    let active = true;
    let pushed = false;
    setLoading(true); setError(null);
    dispatch(setSelectedSymbol(symbol)); dispatch(setSelectedTimeframe(timeframe)); dispatch(setMarketKlineSnapshot(null));
    const paneDispatch = ((action: AnyAction) => {
      if (typeof action === 'function') return appDispatch(action);
      if (!active) return action;
      if (/market\/(upsertMarketBar|setMarketKlineSnapshot)/.test(action.type)) pushed = true;
      dispatch(action);
      if (action.type.startsWith('account/')) appDispatch(action);
      return action;
    }) as AppDispatch;
    const client = new MarketRealtimeClient({socketPath: `/ws/events?chart=${encodeURIComponent(paneId)}`, dispatch: paneDispatch, tokenProvider: getToken,
      symbolProvider: () => symbol, timeframeProvider: () => timeframe,
      symbolMetadataProvider: (value) => symbolsRef.current.find((item) => item.symbol === value) ?? null});
    void client.connect();
    void loadMarketSnapshot(token, {symbol, timeframe, targetBars: 180, requireRealtime: true}).then((snapshot) => {
      if (!active) return;
      const latest = stateRef.current.kline;
      if (snapshot.kline && pushed && latest?.symbol === symbol && latest.timeframe === timeframe) {
        const bars = new Map(snapshot.kline.bars.map((bar) => [bar.timestamp, bar]));
        latest.bars.forEach((bar) => bars.set(bar.timestamp, bar));
        dispatch(setMarketKlineSnapshot({...snapshot.kline, bars: [...bars.values()].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))}));
      } else if (!pushed) dispatch(setMarketKlineSnapshot(snapshot.kline));
      if (!pushed) dispatch(setTickerSnapshot(snapshot.ticker));
    }).catch((reason) => {if (active) setError(reason instanceof Error ? reason.message : String(reason));})
      .finally(() => {if (active) setLoading(false);});
    return () => {active = false; void client.disconnect();};
  // The catalog is a label/metadata cache, not a reason to reread the active chart.
  }, [scopeKey, getToken, symbol, timeframe, revision, appDispatch, paneId]);
  const options = useMemo(() => Array.from(new Set([symbol, initialSymbol, ...symbols.map((item) => item.symbol)].filter(Boolean))), [initialSymbol, symbol, symbols]);
  return <div ref={rootRef} className={`${styles.pane} ${fitViewport ? styles.fitted : ''}`}>
    <div className={styles.toolbar}>
      <select aria-label={wt("图表品种")} value={symbol} onChange={(event) => {setLocked(true); setSymbol(event.target.value);}}>{options.map((value) => <option key={value}>{value}</option>)}</select>
      <select aria-label={wt("K线周期")} value={timeframe} onChange={(event) => setTimeframe(event.target.value)}>{['1m', '5m', '15m', '1h', '1d'].map((value) => <option key={value}>{value}</option>)}</select>
      <button type="button" aria-pressed={locked} onClick={() => setLocked((value) => !value)} title={wt("锁定后切换策略不改变本图")}>{locked ? wt("已锁定") : wt("跟随策略")}</button>
      <button type="button" onClick={() => setRevision((value) => value + 1)} aria-label={wt("重新读取当前图表")}>↻</button>
      {document.fullscreenEnabled ? <button type="button" onClick={() => {if(fullscreen) void document.exitFullscreen(); else void rootRef.current?.requestFullscreen();}} aria-label={fullscreen ? wt("退出全屏") : wt("全屏图表")}>⛶</button> : null}
      <span role="status">{state.subscription.connectionStatus}</span>
    </div>
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    <div data-chart-frame ref={frameRef} className={styles.frame}>
    <CandlestickChart bars={state.kline?.bars ?? []} height={fitViewport ? fittedHeight : fullscreen ? Math.max(320, window.innerHeight - 100) : height}
      initialLoading={loading} intervalSeconds={state.kline?.intervalSeconds} overlays={overlays} tradeMarkers={orders.length ? buildOrderTradeMarkers(orders, state.kline?.bars ?? [], symbol, state.kline?.intervalSeconds, timeframe) : tradeMarkers} />
    </div>
  </div>;
}
