import { useEffect, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import {
  controlScreenerRuntime,
  fetchScreenerCandidates,
  fetchScreenerCapability,
  fetchScreenerDefinition,
  fetchScreenerEvents
} from '@services/screenersApi';
import type {
  ScreenerCapabilityProfile,
  ScreenerDefinition,
  ScreenerSummaryItem
} from '../types';
import ScreenerWizard from './ScreenerWizard';
import ScreenerResultsTable from './ScreenerResultsTable';
import TraceTable from './TraceTable';
import styles from './screeners.module.css';

type Tab = 'overview' | 'results' | 'logs' | 'configuration' | 'actions';
const TABS: Array<[Tab, string]> = [
  ['overview', '概览'], ['results', '结果'], ['logs', '日志'], ['configuration', '配置'], ['actions', '动作']
];

interface Props {
  item: ScreenerSummaryItem | null;
  createMode?: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export default function ScreenerDetailModal({ item, createMode, onClose, onChanged }: Props) {
  const [tab, setTab] = useState<Tab>(createMode ? 'configuration' : 'overview');
  const [definition, setDefinition] = useState<ScreenerDefinition | null>(null);
  const [capability, setCapability] = useState<ScreenerCapabilityProfile | null>(null);
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const requestControllers = useRef(new Set<AbortController>());

  useEffect(() => () => {
    requestControllers.current.forEach((controller) => controller.abort());
    requestControllers.current.clear();
  }, []);

  useEffect(() => {
    if (!item || createMode) return;
    const controller = new AbortController();
    setLoading(true);
    void fetchScreenerDefinition(item.definition.id, controller.signal)
      .then(setDefinition)
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [createMode, item]);

  useEffect(() => {
    if (tab !== 'configuration' || capability) return;
    const controller = new AbortController();
    setLoading(true);
    void fetchScreenerCapability(controller.signal)
      .then(setCapability)
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [capability, tab]);

  useEffect(() => {
    if (!item || (tab !== 'results' && tab !== 'logs')) return;
    const controller = new AbortController();
    setLoading(true);
    setItems([]);
    setOffset(0);
    const loader = tab === 'results' ? fetchScreenerCandidates : fetchScreenerEvents;
    void loader(item.definition.id, 0, 50, controller.signal)
      .then((page) => {
        setItems(page.items);
        setOffset(page.items.length);
        setHasMore(page.hasMore ?? (typeof page.total === 'number' && page.items.length < page.total));
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [item, tab]);

  const requestClose = () => {
    if (dirty && !window.confirm('放弃尚未保存的 Screener 修改？')) return;
    onClose();
  };

  const loadMore = async () => {
    if (!item || loading) return;
    const controller = new AbortController();
    requestControllers.current.add(controller);
    setLoading(true);
    const loader = tab === 'results' ? fetchScreenerCandidates : fetchScreenerEvents;
    try {
      const page = await loader(item.definition.id, offset, 50, controller.signal);
      setItems((current) => [...current, ...page.items]);
      setOffset((current) => current + page.items.length);
      setHasMore(page.hasMore ?? (typeof page.total === 'number' && offset + page.items.length < page.total));
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      requestControllers.current.delete(controller);
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const control = async (command: 'start' | 'pause' | 'resume' | 'stop') => {
    if (!item) return;
    const controller = new AbortController();
    requestControllers.current.add(controller);
    setLoading(true);
    setError(null);
    try {
      await controlScreenerRuntime(item.definition.id, command, controller.signal);
      onChanged();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      requestControllers.current.delete(controller);
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  return (
    <Modal open title={createMode ? '新建 Screener' : item?.definition.name ?? 'Screener'} subtitle="统一 Logical Definition · Adapter 能力驱动" size="xl" onClose={requestClose}>
      <nav className={styles.modalTabs} aria-label="Screener 详情">
        {TABS.filter(([key]) => !createMode || key === 'configuration').map(([key, label]) => (
          <button type="button" key={key} className={tab === key ? styles.tabActive : undefined} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
      {error ? <div className={styles.error} role="alert">{error}</div> : null}
      {tab === 'overview' ? (
        <div className={styles.overviewGrid}>
          <section><small>状态</small><strong>{item?.runtime?.state ?? 'STOPPED'}</strong></section>
          <section><small>Adapter Binding</small><strong>{definition?.adapterBinding.adapterId ?? '—'}</strong><span>{definition?.adapterBinding.bindingId ?? '—'}</span></section>
          <section><small>Discovery 组合</small><strong>ALL（交集）</strong></section>
          <section><small>Revision</small><strong>{definition?.revision ?? item?.definition.revision ?? '—'}</strong></section>
          <pre className={styles.summaryJson}>{JSON.stringify(item?.runtime?.summary ?? {}, null, 2)}</pre>
        </div>
      ) : null}
      {tab === 'results' ? <><ScreenerResultsTable items={items} empty={loading ? '正在加载结果…' : '暂无候选结果'} />{hasMore ? <button type="button" className={styles.loadMore} disabled={loading} onClick={() => void loadMore()}>加载更多</button> : null}</> : null}
      {tab === 'logs' ? <><p className={styles.retentionHint}>逐步输入、输出与错误保留 7 天。</p><TraceTable items={items} empty={loading ? '正在加载日志…' : '暂无运行日志'} />{hasMore ? <button type="button" className={styles.loadMore} disabled={loading} onClick={() => void loadMore()}>加载更多</button> : null}</> : null}
      {tab === 'configuration' ? capability && (createMode || definition) ? (
        createMode && !capability.v1StartAllowed ? (
          <section className={styles.unsupportedAdapter} role="alert">
            <strong>当前 Broker Adapter 不支持 Screener V1</strong>
            <p>
              当前正在使用 {capability.adapter.displayName}（{capability.adapter.id}）。
              Screener V1 仅支持 Interactive Brokers，不能用 CCXT、Sim 或其他 Adapter 创建后自动转换。
            </p>
            <p>请关闭此弹窗，在页面顶部切换到 IBKR Paper Adapter，然后重新点击“+ Screener”。</p>
            <button type="button" onClick={onClose}>关闭并切换 Broker Adapter</button>
          </section>
        ) : (
          <ScreenerWizard capability={capability} definition={definition} onDirtyChange={setDirty} onSaved={(saved) => { setDefinition(saved); onChanged(); }} />
        )
      ) : <div className={styles.empty}>{loading ? '正在加载 Definition 与 Adapter Capability…' : 'Capability 不可用'}</div> : null}
      {tab === 'actions' ? (
        <div className={styles.actionPanel}>
          <p>运行控制不会改变 Definition 的 Adapter Binding。正式启动前后端会再次编译并执行安全校验。</p>
          <div><button type="button" disabled={loading} onClick={() => void control('start')}>启动</button><button type="button" disabled={loading} onClick={() => void control('pause')}>暂停</button><button type="button" disabled={loading} onClick={() => void control('resume')}>继续</button><button type="button" disabled={loading} onClick={() => void control('stop')}>停止</button></div>
        </div>
      ) : null}
    </Modal>
  );
}
