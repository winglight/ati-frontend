import { useRef, useState } from 'react';
import { useTopModalDismiss } from '@utils/modalDismiss';
import { createPortal } from 'react-dom';
import { useScreenersFeed } from '../hooks/useScreenersFeed';
import styles from './MobileScreenersSection.module.css';

const metric = (value: unknown): string => typeof value === 'number' ? value.toLocaleString() : '0';
const record = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
);
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

const latestCandidates = (item: ReturnType<typeof useScreenersFeed>['itemsById'][string]): string[] => {
  const summary = item.runtime?.summary ?? {};
  const lastCycle = record(summary.lastCycleResult);
  const sources = [item.recentCandidates?.items, lastCycle.symbols, summary.candidates, summary.latestCandidates];
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    const symbols = source
      .map((candidate) => text(record(candidate).symbol ?? candidate))
      .filter(Boolean);
    if (symbols.length) return Array.from(new Set(symbols)).slice(0, 3);
  }
  return [];
};

interface Props {
  onOpenSymbol?: (symbol: string) => void;
}

export default function MobileScreenersSection({ onOpenSymbol }: Props) {
  const state = useScreenersFeed();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? state.itemsById[selectedId] : null;
  const dialogRef = useRef<HTMLElement>(null);
  const { handleBackdropClick } = useTopModalDismiss(Boolean(selected), () => setSelectedId(null), { dialogRef });
  return (
    <section className={styles.section} aria-label="Screeners">
      <header><div><h2>Screeners</h2><p>实时筛选摘要</p></div><span>{state.realtime.connected ? '● LIVE' : '○'}</span></header>
      <div className={styles.list}>
        {state.order.map((id) => {
          const item = state.itemsById[id];
          const summary = item.runtime?.summary ?? {};
          return (
            <div className={styles.screenerBlock} key={id}>
            <button type="button" className={styles.row} onClick={() => setSelectedId(id)}>
              <span><strong>{item.definition.name}</strong><small>{item.definition.adapterBinding?.provider ?? 'Adapter'} · {item.runtime?.state ?? 'STOPPED'}</small></span>
              <span><b>{metric(item.recentCandidates?.candidateCount ?? summary.candidateCount ?? summary.candidates)}</b><small>Candidates</small></span>
              <span><b>{metric(summary.eventCount ?? summary.eventsToday)}</b><small>Events</small></span>
              <i>›</i>
            </button>
            {latestCandidates(item).length ? (
              <div className={styles.candidates} aria-label="Latest candidates">
                {latestCandidates(item).map((symbol) => (
                  <button type="button" className={styles.candidateSymbol} key={symbol} onClick={() => onOpenSymbol?.(symbol)}>{symbol}</button>
                ))}
              </div>
            ) : null}
            </div>
          );
        })}
        {!state.order.length ? <div className={styles.empty}>{state.status === 'loading' ? '正在加载…' : '暂无 Screener'}</div> : null}
      </div>
      {selected && typeof document !== 'undefined' ? createPortal((
        <>
          <button type="button" className={styles.backdrop} aria-label="关闭 Screener 摘要" onClick={handleBackdropClick} />
          <aside ref={dialogRef} className={styles.sheet} role="dialog" aria-modal="true" aria-label={selected.definition.name} tabIndex={-1}>
            <div className={styles.grabber} />
            <header><div><h2>{selected.definition.name}</h2><p>{selected.definition.adapterBinding?.provider ?? 'Adapter'} · 只读移动端摘要</p></div><span>{selected.runtime?.state ?? 'STOPPED'}</span></header>
            <div className={styles.metrics}>
              {Object.entries(selected.runtime?.summary ?? {}).slice(0, 8).map(([key, value]) => (
                <div key={key}><small>{key}</small><strong>{String(value ?? '—')}</strong></div>
              ))}
            </div>
            <p className={styles.hint}>复杂编辑、日志与自动执行配置请在桌面端完成。</p>
          </aside>
        </>
      ), document.body) : null}
    </section>
  );
}
