import { useEffect, useState } from 'react';
import i18n from '@i18n';
import {
  fetchSimulationHistory, fetchSimulationHistoryDetail,
  type HistoricalRunPage, type HistoricalRunDetail, type ArchiveSource
} from '@services/simulationHistoryApi';
import styles from './SimulationHistory.module.css';

const l = (en: string, zh: string) => (i18n.resolvedLanguage ?? i18n.language).startsWith('en') ? en : zh;

export default function SimulationHistory({ token }: { token: string }) {
  const [source, setSource] = useState<ArchiveSource>('service');
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<HistoricalRunPage | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HistoricalRunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setPage(null); setError(null); setSelectedId(null); setDetail(null);
    fetchSimulationHistory(token, offset, controller.signal, source).then((next) => {
      if (!controller.signal.aborted) setPage(next);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [token, offset, revision, source]);

  useEffect(() => {
    setDetail(null); setDetailError(null);
    if (!selectedId) return;
    const controller = new AbortController();
    fetchSimulationHistoryDetail(token, selectedId, controller.signal, source).then((next) => {
      if (!controller.signal.aborted) setDetail(next);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setDetailError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [token, selectedId, source]);

  return <section className={styles.history}>
    <p>{l('Archived local Simulation evidence is read-only. Create replay and stress-test tasks in Studio. Actual execution quality remains in the Reports category filter.',
      '本地 Simulation 历史证据只读保留。回放和压力测试请在 Studio 中创建任务；实际执行质量统计仍在 Reports 的报告类别中查看。')}</p>
    <div className={styles.actions}>
      <label>{l("Evidence source", "证据来源")} <select value={source} onChange={(event) => { setSelectedId(null); setOffset(0); setSource(event.target.value as ArchiveSource); }}>
        <option value="service">{l("Local Simulation service", "本地 Simulation 服务")}</option>
        <option value="strategy">{l("Strategy runtime decisions", "策略运行期决策")}</option>
      </select></label>
      <button type="button" onClick={() => setRevision((value) => value + 1)}>{l('Refresh', '刷新')}</button>
      <button type="button" disabled={offset === 0 || !page} onClick={() => setOffset(Math.max(0, offset - 25))}>{l('Previous', '上一页')}</button>
      <span>{l('Page', '第')} {offset / 25 + 1}</span>
      <button type="button" disabled={page?.nextOffset == null} onClick={() => { if (page?.nextOffset != null) setOffset(page.nextOffset); }}>{l('Next', '下一页')}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!page && !error && <p role="status">{l('Loading evidence…', '正在加载历史证据…')}</p>}
    {page?.items.length === 0 && <p>{l('No archived runs.', '没有历史记录。')}</p>}
    {Boolean(page?.items.length) && <div className={styles.tableWrap}><table>
      <thead><tr><th>{l('Run', '记录')}</th><th>{l('Symbol', '标的')}</th><th>{l('Status', '状态')}</th><th>{l('Created', '创建时间')}</th></tr></thead>
      <tbody>{page?.items.map((run) => <tr key={run.archiveId}>
        <td><button type="button" aria-pressed={selectedId === run.archiveId} onClick={() => setSelectedId(run.archiveId)}>{run.archiveId}</button></td>
        <td>{typeof run.trade_candidate_json === 'object' ? run.trade_candidate_json?.symbol ?? run.symbol ?? '—' : run.symbol ?? '—'}</td>
        <td>{run.status}</td><td>{run.created_at ?? '—'}</td>
      </tr>)}</tbody>
    </table></div>}
    {selectedId && <section aria-label={l('Historical evidence detail', '历史证据详情')}>
      <h3>{selectedId}</h3>
      {detailError && <p role="alert">{detailError}</p>}
      {!detail && !detailError && <p role="status">{l('Loading detail…', '正在加载详情…')}</p>}
      {detail && <>
        <h4>{l('Recorded result', '历史结果')}</h4>
        <pre>{detail.result ? JSON.stringify(detail.result, null, 2) : l('No result was recorded.', '未记录结果。')}</pre>
        <details><summary>{l('Original request and execution plan evidence', '原始请求及执行计划证据')}</summary>
          <pre>{JSON.stringify({ run: detail.run, executionPlans: detail.executionPlans }, null, 2)}</pre>
        </details>
      </>}
    </section>}
  </section>;
}
