import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Link, useInRouterContext} from 'react-router-dom';
import {useTranslation} from '@i18n';
import {useTopModalDismiss} from '@utils/modalDismiss';
import {useAuthenticatedScope} from '../../../hooks/useAuthenticatedScope';
import {fetchScreenerConditions, fetchScreenerCandidates} from '@services/screenersApi';
import {useScreenersFeed} from '../hooks/useScreenersFeed';
import {formatBrowserTime} from '../formatBrowserDateTime';
import type {ScreenerDefinition, ScreenerPage} from '../types';
import WorkspaceIcon from '@features/workbench/WorkspaceIcon';
import styles from './MobileScreenersSection.module.css';
const record = (value:unknown):Record<string,unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
const text = (value:unknown):string => value == null || value === '' ? '—' : String(value);
const metric = (value:unknown):string => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : '—';
interface Props {onOpenSymbol?:(symbol:string)=>void; reloadRequest?:number;}
export default function MobileScreenersSection({onOpenSymbol, reloadRequest = 0}:Props) {
  const {i18n} = useTranslation();
  const en = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
  const l = (english:string,chinese:string) => en ? english : chinese;
  const state = useScreenersFeed({summaryOnly:true});
  const {getToken, scopeKey} = useAuthenticatedScope();
  const inRouter = useInRouterContext();
  const [focusId, setFocusId] = useState<string|null>(null);
  const [selectedId, setSelectedId] = useState<string|null>(null);
  const [tab, setTab] = useState<'candidates'|'summary'>('candidates');
  const [definition, setDefinition] = useState<Pick<ScreenerDefinition,'filters'>|null>(null);
  const [definitionError, setDefinitionError] = useState<string|null>(null);
  const [preview, setPreview] = useState<{id:string;page:ScreenerPage;source?:ScreenerPage}|null>(null);
  const [previewError, setPreviewError] = useState<string|null>(null);
  const focused = (focusId && state.itemsById[focusId]) || state.itemsById[state.order[0]];
  const focusedId = focused?.definition.id;
  const selected = selectedId ? state.itemsById[selectedId] : null;
  const dialogRef = useRef<HTMLElement>(null);
  const {handleBackdropClick} = useTopModalDismiss(Boolean(selected), () => setSelectedId(null), {dialogRef});
  const candidatesRef = useRef(focused?.recentCandidates);
  candidatesRef.current = focused?.recentCandidates;
  const hasCandidates = Boolean(focused?.recentCandidates);
  const hasCandidatesRef = useRef(hasCandidates);
  hasCandidatesRef.current = hasCandidates;
  const lastReload = useRef(reloadRequest);
  const cycleRevision = text(record(focused?.runtime?.summary?.lastCycleResult).cycleId);
  const repairKey = focusedId ? state.dashboardRecovery[focusedId]?.key : undefined;
  useEffect(() => {
    const token = getToken();
    if (!token || !focusedId || (hasCandidatesRef.current && lastReload.current === reloadRequest && !repairKey)) return;
    lastReload.current = reloadRequest;
    const controller = new AbortController();
    const source = candidatesRef.current;
    setPreviewError(null);
    void fetchScreenerCandidates(focusedId,{offset:0,limit:4,lifecycle:'CANDIDATE',view:'mobile',signal:controller.signal})
      .then(page => {if (!controller.signal.aborted) setPreview({id:focusedId,page,source});})
      .catch(error => {if (!controller.signal.aborted) setPreviewError(error instanceof Error ? error.message : String(error));});
    return () => controller.abort();
  }, [focusedId, getToken, scopeKey, reloadRequest, cycleRevision, repairKey]);
  useEffect(() => {
    setDefinition(null);setDefinitionError(null);
    if (!selectedId) return;
    const token = getToken();if (!token) return;
    const controller = new AbortController();
    void fetchScreenerConditions(selectedId,controller.signal).then(value => {if (!controller.signal.aborted) setDefinition(value);})
      .catch(error => {if (!controller.signal.aborted) setDefinitionError(error instanceof Error ? error.message : String(error));});
    return () => controller.abort();
  }, [selectedId, getToken, scopeKey]);
  const summary = focused?.runtime?.summary ?? {};
  const cycle = record(summary.lastCycleResult);
  const page = preview && preview.id === focusedId && preview.source === focused?.recentCandidates
    ? preview.page : focused?.recentCandidates;
  const rawCandidates = page?.items ?? (Array.isArray(cycle.symbols) ? cycle.symbols.map(record) : []);
  // The native query already selects the latest qualifying row per symbol.
  const candidates = rawCandidates;
  const cycleTime = page?.cycleAt ?? rawCandidates[0]?.cycle_at ?? cycle.cycleAt;
  const runtimeState = focused?.runtime?.state ?? '—';
  const fullLink = inRouter ? <Link to="/screeners">{l('Full Screener','完整 Screener')} ›</Link> : <a href="/screeners">{l('Full Screener','完整 Screener')} ›</a>;
  return <section className={styles.section} aria-label="Screeners">
    <header><h2>{l('Market screening','市场筛选')}</h2><span data-connected={state.realtime.connected}>{state.realtime.connected ? l('● Connected','● 实时连接') : l('○ Connecting','○ 连接中')}</span></header>
    {state.error ? <p role="status" className={styles.error}>{state.error}</p> : null}
    {focused ? <>
      <label className={styles.selector}>{l('Current Screener','当前 Screener')}<select value={focusedId} onChange={event => setFocusId(event.target.value)}>{state.order.map(id => <option key={id} value={id}>{state.itemsById[id].definition.name}</option>)}</select></label>
      <button type="button" className={styles.row} aria-label={focused.definition.name} onClick={() => setSelectedId(focused.definition.id)}><span><small>{text(focused.definition.adapterBinding?.provider)} · {text(focused.definition.adapterBinding?.environment)}</small></span><span className={styles.state}>{runtimeState}</span></button>
      <div className={styles.metrics}>
        <div><small>{l('Candidates','候选合约')}</small><strong>{metric(page?.candidateCount ?? summary.candidateCount ?? page?.total)}</strong></div>
        <div><small>{l('Events today','今日事件')}</small><strong>{metric(summary.eventCount ?? summary.eventsToday)}</strong></div>
        <div><small>{l('Last scan','最近扫描')}</small><strong className={styles.time}>{formatBrowserTime(cycleTime)}</strong></div>
      </div>
      <div className={styles.tabs} role="tablist" aria-label={l('Screening view','筛选视图')}><button type="button" role="tab" aria-selected={tab === 'candidates'} onClick={() => setTab('candidates')}>{l('Latest candidates','最新候选')}</button><button type="button" role="tab" aria-selected={tab === 'summary'} onClick={() => setTab('summary')}>{l('Runtime summary','运行摘要')}</button></div>
      {tab === 'candidates' ? <div className={styles.candidates}>
        {candidates.slice(0,4).map((candidate,index) => {const row = record(candidate), fields = record(row.fields);const symbol = String(row.symbol ?? row.symbol_key ?? '');const price = fields.price ?? row.price;const change = fields.change_pct ?? row.change_pct;const score = fields.score ?? row.score;return <button type="button" key={symbol || index} className={styles.candidateSymbol} disabled={!symbol || !onOpenSymbol} onClick={() => onOpenSymbol?.(symbol)}><strong>{symbol || '—'}</strong><span>{metric(price)}</span><span data-negative={typeof change === 'number' && change < 0}>{typeof change === 'number' ? `${change >= 0 ? '+' : ''}${change.toFixed(2)}%` : '—'}</span><small>{score == null ? text(row.lifecycle ?? row.status) : `${l('Score','评分')} ${metric(score)}`}</small></button>;})}
        {!candidates.length ? <p className={styles.empty}>{l('No current candidates.','暂无当前候选。')}</p> : null}
      </div> : <div className={styles.runtimeSummary}><span>{l('Runtime state','运行状态')}<strong>{runtimeState}</strong></span><span>{l('Qualified','已通过')}<strong>{metric(summary.qualifiedCount ?? summary.qualified)}</strong></span><span>{l('Watching','关注中')}<strong>{metric(summary.watchingCount ?? summary.watching)}</strong></span><span>{l('Last scan','最近扫描')}<strong>{formatBrowserTime(cycleTime)}</strong></span></div>}
      {previewError || focused.recentCandidatesError ? <p className={styles.error} role="status">{previewError || focused.recentCandidatesError}</p> : null}
      <div className={styles.actions}><button type="button" onClick={() => setSelectedId(focused.definition.id)}><WorkspaceIcon name="filter" size={15}/>{l('Conditions & summary','筛选条件与摘要')}</button>{fullLink}</div>
    </> : <div className={styles.empty}>{state.status === 'loading' ? l('Loading…','正在加载…') : l('No screeners.','暂无 Screener')}{fullLink}</div>}
    <p className={styles.hint}>{l('Select a candidate to view its chart. Manage automation and rules in Full Screener.','候选点击即可查看K线。自动执行与规则编辑集中在完整 Screener 中。')}</p>
    {selected && typeof document !== 'undefined' ? createPortal(<><button type="button" className={styles.backdrop} aria-label={l('Close Screener summary','关闭 Screener 摘要')} onClick={handleBackdropClick}/><aside ref={dialogRef} className={styles.sheet} role="dialog" aria-modal="true" aria-label={selected.definition.name} tabIndex={-1}><div className={styles.grabber}/><header><h2>{selected.definition.name}</h2><button type="button" onClick={() => setSelectedId(null)} aria-label={l('Close','关闭')}>×</button></header><p>{text(selected.definition.adapterBinding?.provider)} · {text(selected.runtime?.state)}</p>{definitionError ? <p role="status" className={styles.error}>{definitionError}</p> : null}{definition ? <div className={styles.conditions}>{definition.filters.map((filter,index) => <div key={index}><strong>{text(filter.fieldKey)}</strong><span>{text(filter.operator ?? filter.op)} {text(filter.value)}</span></div>)}</div> : getToken() && !definitionError ? <p>{l('Loading conditions…','正在读取筛选条件…')}</p> : null}<p className={styles.hint}>{l('Use Full Screener to edit rules and execution settings.','请在完整 Screener 中编辑规则与执行配置。')}</p>{fullLink}</aside></>,document.body) : null}
  </section>;
}
