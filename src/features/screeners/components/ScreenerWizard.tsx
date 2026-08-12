import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createScreenerDefinition,
  createScreenerPreview,
  updateScreenerDefinition
} from '@services/screenersApi';
import type { ScreenerCapabilityProfile, ScreenerDefinition } from '../types';
import AdapterContextBanner from './AdapterContextBanner';
import CatalogCombobox from './CatalogCombobox';
import DynamicParameterForm, { type ParameterControl } from './DynamicParameterForm';
import SemanticNotice from './SemanticNotice';
import StagePreview from './StagePreview';
import styles from './screeners.module.css';
import { useAppSelector } from '@store/hooks';

const STEPS = [
  ['basics', '基础信息'],
  ['discovery', '发现源'],
  ['fields', '字段'],
  ['customFields', '自定义字段'],
  ['filters', '过滤条件'],
  ['detector', '事件检测'],
  ['runtime', '运行时段'],
  ['actions', '动作'],
  ['review', '检查并保存']
] as const;

const PREVIEW_STAGE: Record<string, string> = {
  basics: 'DISCOVERY',
  discovery: 'DISCOVERY',
  fields: 'FIELDS',
  customFields: 'CUSTOM_FIELDS',
  filters: 'FILTERS',
  detector: 'FILTERS',
  runtime: 'FILTERS',
  actions: 'FILTERS',
  review: 'FILTERS'
};

interface Draft {
  id: string;
  name: string;
  priceAbove: number;
  priceBelow: number;
  floatSharesBelow: number;
  relativeVolumeAtLeast: number;
  requireNews: boolean;
  discoveryKeys: string[];
  nativeParameters: Record<string, string | number | boolean>;
  expression: string;
  minBreakPct: number;
  cooldownSeconds: number;
  sessionStart: string;
  sessionEnd: string;
  actionMode: 'MANUAL' | 'AUTO_PAPER';
  browserNotification: boolean;
  telegramNotification: boolean;
  strategyPackageId: number;
  strategyVersionId: number;
  deploymentTemplateId: string;
}

const fromDefinition = (definition?: ScreenerDefinition | null): Draft => {
  const priceFilter = definition?.filters.find((item) => item.fieldKey === 'price');
  const rvolFilter = definition?.filters.find((item) => item.fieldKey === 'relative_volume');
  const values = Array.isArray(priceFilter?.value) ? priceFilter.value : [2, 20];
  const custom = definition?.customFields.find((item) => item.key === 'relative_volume');
  return {
    id: definition?.id ?? `small-cap-hod-${Date.now().toString(36)}`,
    name: definition?.name ?? 'Small Cap - High of Day Momentum',
    priceAbove: Number(values[0] ?? 2),
    priceBelow: Number(values[1] ?? 20),
    floatSharesBelow: Number((definition?.discoverySources[0]?.parameters as Record<string, unknown> | undefined)?.floatSharesBelow ?? 20_000_000),
    relativeVolumeAtLeast: Number(rvolFilter?.value ?? 5),
    requireNews: Boolean(definition?.filters.some((item) => item.fieldKey === 'has_news') ?? true),
    discoveryKeys: definition?.discoverySources.map((item) => String(item.catalogKey)) ?? ['TOP_PERC_GAIN', 'HOT_BY_VOLUME'],
    nativeParameters: {
      ...((definition?.discoverySources[0]?.parameters as Record<string, string | number | boolean> | undefined) ?? {})
    },
    expression: String(custom?.expression ?? 'sessionCumVolume / mean_by_session_time(sessionCumVolume, 20)'),
    minBreakPct: Number(definition?.detector.minBreakPct ?? 0),
    cooldownSeconds: Number(definition?.detector.cooldownSeconds ?? 60),
    sessionStart: String(definition?.runtime.sessionStart ?? '04:00'),
    sessionEnd: String(definition?.runtime.sessionEnd ?? '16:00'),
    actionMode: definition?.actions.mode === 'AUTO_PAPER' ? 'AUTO_PAPER' : 'MANUAL',
    browserNotification: Boolean(definition?.actions.browserNotification ?? true),
    telegramNotification: Boolean(definition?.actions.telegramNotification ?? false),
    strategyPackageId: Number(definition?.actions.strategyPackageId ?? 0),
    strategyVersionId: Number(definition?.actions.strategyVersionId ?? 0),
    deploymentTemplateId: String(definition?.actions.deploymentTemplateId ?? '')
  };
};

const controlsByStep: Record<string, ParameterControl[]> = {
  basics: [
    { key: 'id', label: 'Screener Key', type: 'text', hint: '创建后不可更改' },
    { key: 'name', label: '名称', type: 'text' }
  ],
  filters: [
    { key: 'priceAbove', label: '最低价格', type: 'number', min: 0.01, step: 0.01 },
    { key: 'priceBelow', label: '最高价格', type: 'number', min: 0.01, step: 0.01 },
    { key: 'floatSharesBelow', label: '最大 Float Shares', type: 'number', min: 1 },
    { key: 'relativeVolumeAtLeast', label: '最小 Relative Volume', type: 'number', min: 0.01, step: 0.1 },
    { key: 'requireNews', label: '必须有新闻', type: 'boolean' }
  ],
  detector: [
    { key: 'minBreakPct', label: 'HOD 最小突破比例 %', type: 'number', min: 0, step: 0.01 },
    { key: 'cooldownSeconds', label: '事件冷却秒数', type: 'number', min: 0, max: 86400 }
  ],
  runtime: [
    { key: 'sessionStart', label: 'Session 开始', type: 'time' },
    { key: 'sessionEnd', label: 'Session 结束', type: 'time' }
  ],
  actions: [
    { key: 'actionMode', label: '动作模式', type: 'select', options: ['MANUAL', 'AUTO_PAPER'] },
    { key: 'browserNotification', label: '浏览器通知', type: 'boolean' },
    { key: 'telegramNotification', label: 'Telegram 通知', type: 'boolean' },
    { key: 'strategyPackageId', label: 'Strategy Package ID', type: 'number', min: 0 },
    { key: 'strategyVersionId', label: 'Strategy Version ID', type: 'number', min: 0 },
    { key: 'deploymentTemplateId', label: 'Deployment Template ID', type: 'text', hint: 'AUTO_PAPER 必须精确指定三个目标字段' }
  ]
};

const buildDefinition = (
  draft: Draft,
  capability: ScreenerCapabilityProfile,
  current?: ScreenerDefinition | null
): ScreenerDefinition => {
  const catalogVersion = capability.catalogVersions.active ?? Object.values(capability.catalogVersions)[0] ?? 'unknown';
  const binding = current?.adapterBinding ?? {
    bindingId: `binding-${crypto.randomUUID()}`,
    adapterId: capability.adapter.id,
    provider: capability.adapter.provider,
    environment: capability.adapter.environment,
    connectionProfileId: capability.adapter.id,
    createdWithCapabilityVersion: capability.profileId
  };
  const nativeParameters = {
    ...draft.nativeParameters,
    priceAbove: draft.priceAbove,
    priceBelow: draft.priceBelow,
    floatSharesBelow: draft.floatSharesBelow
  };
  return {
    schemaVersion: 'screener.definition.v1',
    id: current?.id ?? draft.id.trim(),
    revision: current?.revision ?? 1,
    name: draft.name.trim(),
    adapterBinding: binding,
    discoverySources: draft.discoveryKeys.map((catalogKey, index) => ({
      id: `source-${index + 1}`,
      catalogKey,
      catalogVersion,
      instrument: 'STK',
      locationCode: 'STK.US.MAJOR',
      maxRows: 50,
      parameters: nativeParameters
    })),
    combination: 'ALL',
    fields: [
      { key: 'price' }, { key: 'sessionCumVolume' }, { key: 'high_of_day' },
      ...(draft.requireNews ? [{ key: 'has_news' }] : [])
    ],
    customFields: [{ key: 'relative_volume', name: 'Relative Volume', expression: draft.expression }],
    filters: [
      { fieldKey: 'price', operator: 'BETWEEN', value: [draft.priceAbove, draft.priceBelow] },
      { fieldKey: 'relative_volume', operator: 'GTE', value: draft.relativeVolumeAtLeast },
      ...(draft.requireNews ? [{ fieldKey: 'has_news', operator: 'EQ', value: true }] : [])
    ],
    filterCombination: 'ALL',
    detector: { type: 'NEW_HIGH_OF_DAY', minBreakPct: draft.minBreakPct, cooldownSeconds: draft.cooldownSeconds },
    runtime: { mode: 'SESSION', timezone: 'America/New_York', sessionStart: draft.sessionStart, sessionEnd: draft.sessionEnd, candidateTtlSeconds: 60 },
    actions: {
      ...(current?.actions ?? {}),
      mode: draft.actionMode,
      browserNotification: draft.browserNotification,
      telegramNotification: draft.telegramNotification,
      ...(draft.actionMode === 'AUTO_PAPER' ? {
        strategyPackageId: draft.strategyPackageId,
        strategyVersionId: draft.strategyVersionId,
        deploymentTemplateId: draft.deploymentTemplateId
      } : {})
    }
  } as ScreenerDefinition;
};

interface Props {
  capability: ScreenerCapabilityProfile;
  definition?: ScreenerDefinition | null;
  onSaved: (definition: ScreenerDefinition) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export default function ScreenerWizard({ capability, definition, onSaved, onDirtyChange }: Props) {
  const [stepIndex, setStepIndex] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => fromDefinition(definition));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewAccepted, setPreviewAccepted] = useState(false);
  const [previewRunId, setPreviewRunId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [lastSaved, setLastSaved] = useState(definition ?? null);
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);
  const [stepKey, stepLabel] = STEPS[stepIndex];
  const previewEnvelope = useAppSelector((state) => previewRunId ? state.screeners.previewByRunId[previewRunId] : undefined);
  const previewPayload = previewEnvelope?.payload && typeof previewEnvelope.payload === 'object'
    ? previewEnvelope.payload as Record<string, unknown>
    : {};
  const previewTop10 = Array.isArray(previewPayload.top10)
    ? previewPayload.top10.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    : [];
  const notices = capability.semanticNotices.filter((notice) => notice.steps.includes(stepKey));
  const blocking = notices.some((notice) => notice.severity === 'BLOCKING') || capability.steps[stepKey]?.supported === false;
  const invalid = !draft.name.trim()
    || !draft.id.trim()
    || !draft.discoveryKeys.length
    || draft.priceAbove >= draft.priceBelow
    || (draft.actionMode === 'AUTO_PAPER' && (!draft.strategyPackageId || !draft.strategyVersionId || !draft.deploymentTemplateId.trim()));

  const update = (key: string, value: unknown) => {
    setDraft((current) => ({ ...current, [key]: value }));
    if (!dirty) {
      setDirty(true);
      onDirtyChange(true);
    }
  };

  const save = async () => {
    if (blocking || invalid) {
      return;
    }
    setBusy(true);
    setError(null);
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const payload = buildDefinition(draft, capability, lastSaved);
      const saved = lastSaved
        ? await updateScreenerDefinition(payload, controller.signal)
        : await createScreenerDefinition(payload, controller.signal);
      setLastSaved(saved);
      setDirty(false);
      onDirtyChange(false);
      onSaved(saved);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screeners_request_failed');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const preview = async () => {
    if (!lastSaved) return;
    setBusy(true);
    setError(null);
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const accepted = await createScreenerPreview(lastSaved.id, lastSaved.revision, PREVIEW_STAGE[stepKey], controller.signal);
      setPreviewRunId(String(accepted.runId ?? ''));
      setPreviewAccepted(true);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screener_preview_failed');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const review = useMemo(() => buildDefinition(draft, capability, lastSaved), [capability, draft, lastSaved]);

  return (
    <div className={styles.wizard}>
      <ol className={styles.stepper} aria-label="Screener 设置步骤">
        {STEPS.map((step, index) => (
          <li key={step[0]} className={index === stepIndex ? styles.stepActive : index < stepIndex ? styles.stepDone : undefined}>
            <button type="button" onClick={() => setStepIndex(index)}><span>{index + 1}</span>{step[1]}</button>
          </li>
        ))}
      </ol>
      <div className={styles.wizardBody}>
        <AdapterContextBanner capability={capability} step={stepKey} />
        {notices.map((notice) => <SemanticNotice key={notice.code} {...notice} />)}
        <header className={styles.stepHeader}><h3>{stepIndex + 1}. {stepLabel}</h3><p>页面只编辑统一 Logical Definition；执行方式由当前 Adapter 的 Capability 编译决定。</p></header>

        {controlsByStep[stepKey] ? <DynamicParameterForm controls={controlsByStep[stepKey]} values={draft as unknown as Record<string, unknown>} onChange={update} /> : null}
        {stepKey === 'discovery' ? (
          <div className={styles.stack}>
            <p>多个发现源固定使用交集（ALL），不支持并集。</p>
            <div className={styles.symbolChips}>{draft.discoveryKeys.map((key) => <span key={key}><code>{key}</code><button type="button" aria-label={`删除 ${key}`} onClick={() => update('discoveryKeys', draft.discoveryKeys.filter((item) => item !== key))}>×</button></span>)}</div>
            <CatalogCombobox kind="discovery_source" label="添加 Scanner Code" onChange={(item) => {
              const key = String(item.key ?? item.item_key ?? '');
              if (key && !draft.discoveryKeys.includes(key)) update('discoveryKeys', [...draft.discoveryKeys, key]);
            }} />
            <CatalogCombobox kind="native_field" label="添加 Adapter Scanner Field / 参数" onChange={(item) => {
              const key = String(item.key ?? item.item_key ?? '');
              if (key && !(key in draft.nativeParameters)) update('nativeParameters', { ...draft.nativeParameters, [key]: 0 });
            }} />
            {Object.keys(draft.nativeParameters).length ? (
              <div className={styles.formGrid}>
                {Object.entries(draft.nativeParameters).map(([key, value]) => (
                  <label className={styles.fieldLabel} key={key}>
                    <span>{key}</span>
                    <input value={String(value)} onChange={(event) => update('nativeParameters', { ...draft.nativeParameters, [key]: event.target.value })} />
                    <button type="button" onClick={() => {
                      const next = { ...draft.nativeParameters };
                      delete next[key];
                      update('nativeParameters', next);
                    }}>删除</button>
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {stepKey === 'fields' ? <div className={styles.readonlyList}><code>price</code><code>sessionCumVolume</code><code>high_of_day</code>{draft.requireNews ? <code>has_news</code> : null}</div> : null}
        {stepKey === 'customFields' ? <label className={styles.fieldLabel}><span>relative_volume</span><textarea value={draft.expression} rows={4} onChange={(event) => update('expression', event.target.value)} /><small>仅支持默认字段、允许的函数及 + - * / 和括号；由共享 Feature Engine 校验。</small></label> : null}
        {stepKey === 'review' ? <pre className={styles.reviewJson}>{JSON.stringify(review, null, 2)}</pre> : null}
        {error ? <div className={styles.error} role="alert">{error}</div> : null}
        {previewAccepted ? <div className={styles.success}>预览任务已接受；逐步结果会通过实时事件更新，不轮询。</div> : null}
        <StagePreview count={typeof previewPayload.count === 'number' ? previewPayload.count : null} items={previewTop10} disabled={!lastSaved || blocking} busy={busy} onPreview={() => void preview()} />
      </div>
      <footer className={styles.wizardFooter}>
        <button type="button" disabled={stepIndex === 0 || busy} onClick={() => setStepIndex((value) => value - 1)}>上一步</button>
        <span>{dirty ? '有未保存修改' : lastSaved ? `已保存 revision ${lastSaved.revision}` : '尚未保存'}</span>
        {stepIndex < STEPS.length - 1 ? (
          <button type="button" className={styles.primary} disabled={blocking || invalid || busy} onClick={() => setStepIndex((value) => value + 1)}>下一步</button>
        ) : (
          <button type="button" className={styles.primary} disabled={blocking || invalid || busy} onClick={() => void save()}>{busy ? '保存中…' : '保存 Definition'}</button>
        )}
      </footer>
    </div>
  );
}
