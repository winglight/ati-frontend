import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { fetchLogDetails, LogsApiError, type LogDetailsResult } from '@services/logsApi';
import { useTranslation } from '@i18n';
import styles from './LogDetails.module.css';

// Per-query, in-memory cache only. The keyed provider is discarded on account,
// filter, page, or modal visibility changes; no sensitive details enter Redux.
export const LOG_DETAILS_CACHE_LIMIT = 30;
const CacheContext = createContext<{cache: Map<string, LogDetailsResult>; token: string | null} | null>(null);
export function LogDetailsScope({ children, token }: { children: ReactNode; token: string | null }) {
  const [cache] = useState(() => new Map<string, LogDetailsResult>());
  return <CacheContext.Provider value={{cache, token}}>{children}</CacheContext.Provider>;
}

export function LogDetails({ logId }: { logId?: string | null }) {
  const scope = useContext(CacheContext);
  const cache = scope?.cache;
  const { i18n } = useTranslation();
  const l = (en: string, zh: string) => (i18n.resolvedLanguage ?? i18n.language).startsWith('en') ? en : zh;
  const regionId = useId();
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState<LogDetailsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'done' | 'failed'>('idle');
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    const lifecycle = generation;
    generation.current++; request.current?.abort(); request.current = null;
    setExpanded(false); setResult(null); setLoading(false); setErrorStatus(null); setCopyStatus('idle');
    return () => { lifecycle.current++; request.current?.abort(); request.current = null; };
  }, [logId]);

  const load = async () => {
    if (!logId || !scope?.token || request.current) return;
    const cached = cache?.get(logId);
    if (cached) {
      cache?.delete(logId); cache?.set(logId, cached);
      setResult(cached); setErrorStatus(null); return;
    }
    const controller = new AbortController();
    request.current = controller;
    const ticket = ++generation.current;
    setLoading(true); setErrorStatus(null); setResult(null);
    try {
      const detail = await fetchLogDetails(logId, scope.token, controller.signal);
      if (controller.signal.aborted || generation.current !== ticket) return;
      if (cache) {
        cache.delete(logId); cache.set(logId, detail);
        while (cache.size > LOG_DETAILS_CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
      }
      setResult(detail);
    } catch (error) {
      if (!controller.signal.aborted && generation.current === ticket) {
        // Do not reflect server error bodies, which can contain unredacted data.
        setErrorStatus(error instanceof LogsApiError ? error.status ?? 0 : 0);
      }
    } finally {
      if (generation.current === ticket) { request.current = null; setLoading(false); }
    }
  };
  const toggle = () => {
    setCopyStatus('idle');
    if (expanded) {
      generation.current++; request.current?.abort(); request.current = null;
      setLoading(false); setExpanded(false); setResult(null);
    } else { setExpanded(true); void load(); }
  };
  const text = result ? [result.stacktrace ?? '', Object.keys(result.context).length ? JSON.stringify(result.context, null, 2) : ''].filter(Boolean).join('\n\n') : '';
  const copy = async () => {
    const ticket = generation.current;
    try { await navigator.clipboard.writeText(text); if (generation.current === ticket) setCopyStatus('done'); }
    catch { if (generation.current === ticket) setCopyStatus('failed'); }
  };
  const errorMessage = errorStatus === 410 ? l('This log has rotated or expired.', '此日志已轮转或过期。')
    : errorStatus === 401 || errorStatus === 403 ? l('Sign in with an authorized account to view details.', '请使用有权限的账号登录后查看详情。')
    : errorStatus === 404 ? l('Log details are unavailable. Refresh the list.', '无法定位日志详情，请刷新列表。')
    : errorStatus === 413 ? l('Log details exceed the read limit.', '日志详情超过读取限制。')
    : l('Unable to load log details.', '无法加载日志详情。');
  return <div className={styles.wrapper}>
    <button type="button" className={styles.toggle} disabled={!logId || !scope?.token} onClick={toggle} aria-expanded={expanded} aria-controls={regionId}
      title={!logId ? l('Refresh the list after the log service is updated.', '日志服务更新后请刷新列表。') : undefined}>
      {!logId ? l('Details unavailable', '暂无详情标识') : expanded ? l('Collapse details', '收起详情') : l('Expand details', '展开详情')}
    </button>
    {expanded && <section id={regionId} className={styles.details} aria-label={l('Log details', '日志详情')} aria-busy={loading}>
      {loading && <p role="status">{l('Loading details…', '正在加载详情…')}</p>}
      {errorStatus !== null && <div role="alert"><p>{errorMessage}</p><button type="button" onClick={() => void load()}>{l('Retry', '重试')}</button></div>}
      {result && <>
        <p className={styles.note}>{l('Sensitive fields are redacted. Historical logs may not contain a stack trace.', '敏感字段已脱敏；历史日志可能未记录堆栈。')}</p>
        {result.truncated && <p role="status">{l('Details are truncated by the service.', '详情已由服务端截断。')}</p>}
        <h4>{l('Stack trace', '堆栈')}</h4>
        {result.stacktrace ? <pre tabIndex={0}>{result.stacktrace}</pre> : <p>{l('No stack trace was recorded for this event.', '此事件未记录堆栈。')}</p>}
        <h4>{l('Context', '上下文')}</h4>
        {Object.keys(result.context).length ? <pre tabIndex={0}>{JSON.stringify(result.context, null, 2)}</pre> : <p>{l('No context was recorded.', '此事件未记录上下文。')}</p>}
        {text && <button type="button" onClick={() => void copy()}>{l('Copy redacted details', '复制脱敏详情')}</button>}
        <span role="status">{copyStatus === 'done' ? l('Copied', '已复制') : copyStatus === 'failed' ? l('Copy failed. Select the text to copy.', '复制失败，请选中文本复制。') : ''}</span>
      </>}
    </section>}
  </div>;
}
