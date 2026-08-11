import { useState } from 'react';
import { useScreenersFeed } from '../hooks/useScreenersFeed';
import styles from './MobileScreenersSection.module.css';

const metric = (value: unknown): string => typeof value === 'number' ? value.toLocaleString() : '0';

export default function MobileScreenersSection() {
  const state = useScreenersFeed();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? state.itemsById[selectedId] : null;
  return (
    <section className={styles.section} aria-label="Screeners">
      <header><div><h2>Screeners</h2><p>实时筛选摘要</p></div><span>{state.realtime.connected ? '● LIVE' : '○'}</span></header>
      <div className={styles.list}>
        {state.order.map((id) => {
          const item = state.itemsById[id];
          const summary = item.runtime?.summary ?? {};
          return (
            <button type="button" className={styles.row} key={id} onClick={() => setSelectedId(id)}>
              <span><strong>{item.definition.name}</strong><small>{item.definition.adapterBinding?.provider ?? 'Adapter'} · {item.runtime?.state ?? 'STOPPED'}</small></span>
              <span><b>{metric(summary.candidateCount ?? summary.candidates)}</b><small>Candidates</small></span>
              <span><b>{metric(summary.eventCount ?? summary.eventsToday)}</b><small>Events</small></span>
              <i>›</i>
            </button>
          );
        })}
        {!state.order.length ? <div className={styles.empty}>{state.status === 'loading' ? '正在加载…' : '暂无 Screener'}</div> : null}
      </div>
      {selected ? (
        <>
          <button type="button" className={styles.backdrop} aria-label="关闭 Screener 摘要" onClick={() => setSelectedId(null)} />
          <aside className={styles.sheet}>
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
      ) : null}
    </section>
  );
}
