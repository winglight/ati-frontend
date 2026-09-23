import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import Modal from '@components/modals/Modal';
import {
  cancelScreenerPreview,
  createScreenerDefinition,
  createScreenerDraftPreview,
  fetchScreenerCatalogItems,
  fetchScreenerPreview,
  updateScreenerDefinition
} from '@services/screenersApi';
import { useAppSelector } from '@store/hooks';
import { useTranslation } from '@i18n';
import type { ScreenerCapabilityProfile, ScreenerDefinition } from '../types';
import { formatScreenerError } from '../errors';
import { mergePreviewEnvelopes, previewRecoveryEnvelope, type PreviewRecoveryEnvelope } from '../previewRecovery';
import CatalogCombobox, { type CatalogItem } from './CatalogCombobox';
import DynamicParameterForm, { type ParameterControl } from './DynamicParameterForm';
import SemanticNotice from './SemanticNotice';
import StagePreview from './StagePreview';
import styles from './screeners.module.css';

const STEP_KEYS = ['basics', 'customFields', 'optionalActions'] as const;

type Operator = 'EQ' | 'NE' | 'GT' | 'GTE' | 'LT' | 'LTE' | 'BETWEEN' | 'IN';
type RuleSource = 'NATIVE' | 'FIELD';

interface FieldRule {
  key: string;
  name: string;
  description?: string;
  valueType: string;
  operators: Operator[];
  operator: Operator;
  value: string | number | boolean | Array<string | number>;
  source: RuleSource;
}

interface CustomRule {
  key: string;
  name: string;
  expression: string;
  operator: Operator;
  value: string | number | boolean | Array<string | number>;
}

type CatalogGroup = 'POPULAR' | 'MOVERS' | 'VOLUME' | 'DESCRIPTIVE' | 'FUNDAMENTAL' | 'TECHNICAL' | 'NEWS' | 'ALL';
type CatalogFieldItem = CatalogItem & { source?: RuleSource; defaultOperator?: Operator; defaultValue?: number | boolean };

interface Draft {
  id: string;
  name: string;
  discoveryKeys: string[];
  fieldRules: FieldRule[];
  customRules: CustomRule[];
  candidateLimit: number;
  secondarySortEnabled: boolean;
  secondarySortField: 'price' | 'change_pct' | 'volume' | 'relative_volume' | 'high_of_day';
  secondarySortDirection: 'ASC' | 'DESC';
  hodEnabled: boolean;
  minBreakPct: number;
  cooldownSeconds: number;
  screenerStart: string;
  screenerEnd: string;
  scanIntervalMinutes: number;
  resultLimit: number;
  timezone: string;
}

const DEFAULT_FIELD_RULES: FieldRule[] = [
  { key: 'priceAbove', name: 'Minimum price', valueType: 'number', operators: ['GTE'], operator: 'GTE', value: 2, source: 'NATIVE' },
  { key: 'priceBelow', name: 'Maximum price', valueType: 'number', operators: ['LTE'], operator: 'LTE', value: 20, source: 'NATIVE' },
  { key: 'floatSharesBelow', name: 'Maximum float shares', valueType: 'number', operators: ['LTE'], operator: 'LTE', value: 20_000_000, source: 'NATIVE' },
  { key: 'has_news', name: 'Has news', valueType: 'boolean', operators: ['EQ'], operator: 'EQ', value: true, source: 'FIELD' }
];

const RECOMMENDED_SCANNERS: Array<{ key: string; group: CatalogGroup }> = [
  { key: 'TOP_AFTER_HOURS_PERC_GAIN', group: 'MOVERS' },
  { key: 'HOT_BY_VOLUME', group: 'VOLUME' }
];

const RECOMMENDED_NATIVE_FIELDS: Array<{ key: string; group: CatalogGroup; defaultOperator: Operator; defaultValue: number }> = [
  { key: 'priceAbove', group: 'DESCRIPTIVE', defaultOperator: 'GTE', defaultValue: 2 },
  { key: 'priceBelow', group: 'DESCRIPTIVE', defaultOperator: 'LTE', defaultValue: 20 },
  { key: 'floatSharesBelow', group: 'FUNDAMENTAL', defaultOperator: 'LTE', defaultValue: 20_000_000 }
];

const catalogGroupFor = (item: CatalogItem, kind: 'scanner' | 'field'): CatalogGroup => {
  const text = `${item.key ?? item.item_key ?? ''} ${item.name ?? ''} ${item.description ?? ''}`.toLowerCase();
  if (kind === 'scanner') {
    if (/volume|active|turnover|trade count/.test(text)) return 'VOLUME';
    if (/gain|lose|loss|change|mover|high|low|advance|decline/.test(text)) return 'MOVERS';
    return 'POPULAR';
  }
  if (/news|headline|article/.test(text)) return 'NEWS';
  if (/volume|price|change|momentum|average|ratio|high|low|volatility|technical/.test(text)) return 'TECHNICAL';
  if (/share|float|market cap|revenue|income|eps|dividend|fundamental|valuation/.test(text)) return 'FUNDAMENTAL';
  return 'DESCRIPTIVE';
};

const RUNTIME_FIELDS: Array<CatalogItem & { group: CatalogGroup; source: RuleSource; defaultOperator: Operator; defaultValue: number | boolean }> = [
  { key: 'change_pct', name: 'Price change (%)', description: 'Latest available price versus the previous trading-session close; extended-hours bars are included.', value_type: 'number', operators: ['GTE', 'LTE', 'BETWEEN'], group: 'TECHNICAL', source: 'FIELD', defaultOperator: 'GTE', defaultValue: 10 },
  { key: 'volume', name: 'Current volume', description: 'Current session trading volume.', value_type: 'number', operators: ['GTE', 'LTE', 'BETWEEN'], group: 'TECHNICAL', source: 'FIELD', defaultOperator: 'GTE', defaultValue: 100_000 },
  { key: 'has_news', name: 'Has news', description: 'Require recent company news.', value_type: 'boolean', operators: ['EQ'], group: 'NEWS', source: 'FIELD', defaultOperator: 'EQ', defaultValue: true }
];

const SECONDARY_SORT_FIELDS = ['price', 'change_pct', 'volume', 'relative_volume', 'high_of_day'] as const;

type ShortcutItem = CatalogItem & {
  group: CatalogGroup;
  source?: RuleSource;
  defaultOperator?: Operator;
  defaultValue?: number | boolean;
};

const OPERATOR_LABELS: Record<Operator, string> = {
  EQ: '=',
  NE: '!=',
  GT: '>',
  GTE: '>=',
  LT: '<',
  LTE: '<=',
  BETWEEN: 'BETWEEN',
  IN: 'IN'
};

const formatRuleValue = (ruleValue: FieldRule['value'] | CustomRule['value']): string => {
  if (Array.isArray(ruleValue)) return ruleValue.map((item) => typeof item === 'number' ? item.toLocaleString('en-US') : String(item)).join(', ');
  return typeof ruleValue === 'number' ? ruleValue.toLocaleString('en-US') : String(ruleValue);
};

const asOperator = (value: unknown, fallback: Operator = 'EQ'): Operator => {
  const candidate = String(value ?? '').toUpperCase();
  return ['EQ', 'NE', 'GT', 'GTE', 'LT', 'LTE', 'BETWEEN', 'IN'].includes(candidate)
    ? candidate as Operator
    : fallback;
};

const defaultOperators = (item: CatalogItem): Operator[] => {
  const values = (item.operators ?? []).map((value) => asOperator(value));
  if (values.length) return values;
  return item.value_type === 'boolean' ? ['EQ', 'NE'] : ['EQ', 'GT', 'GTE', 'LT', 'LTE', 'BETWEEN'];
};

const parseValue = (value: string, valueType: string, operator: Operator): FieldRule['value'] => {
  if (valueType === 'boolean') return value === 'true';
  if (operator === 'BETWEEN' || operator === 'IN') {
    return value.split(',').map((item) => item.trim()).filter(Boolean).map((item) => valueType === 'number' ? Number(item) : item);
  }
  return valueType === 'number' ? Number(value) : value;
};

const fromDefinition = (definition?: ScreenerDefinition | null): Draft => {
  const source = definition?.discoverySources[0] as Record<string, unknown> | undefined;
  const secondarySort = definition?.secondarySort as Record<string, unknown> | null | undefined;
  const parameters = (source?.parameters ?? {}) as Record<string, string | number | boolean>;
  const parameterOperators = (source?.parameterOperators ?? {}) as Record<string, string>;
  const nativeRules = Object.entries(parameters).map(([key, value]): FieldRule => ({
    key,
    name: RUNTIME_FIELDS.find((item) => item.key === key)?.name ?? key,
    valueType: typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'string',
    operators: [asOperator(parameterOperators[key])],
    operator: asOperator(parameterOperators[key]),
    value,
    source: 'NATIVE'
  }));
  const nativeKeys = new Set(nativeRules.map((item) => item.key));
  const fieldRules = (definition?.filters ?? [])
    .filter((filter) => !(definition?.customFields ?? []).some((custom) => custom.key === filter.fieldKey))
    .map((filter): FieldRule => ({
      key: String(filter.fieldKey),
      name: RUNTIME_FIELDS.find((item) => item.key === filter.fieldKey)?.name ?? String(filter.fieldKey),
      valueType: typeof filter.value === 'boolean' ? 'boolean' : typeof filter.value === 'number' ? 'number' : 'string',
      operators: [asOperator(filter.operator)],
      operator: asOperator(filter.operator),
      value: filter.value as FieldRule['value'],
      source: 'FIELD'
    }));
  const customRules = (definition?.customFields ?? []).map((custom): CustomRule => {
    const filter = (definition?.filters ?? []).find((item) => item.fieldKey === custom.key);
    return {
      key: String(custom.key),
      name: String(custom.name ?? custom.key),
      expression: String(custom.expression ?? ''),
      operator: asOperator(filter?.operator, 'GTE'),
      value: (filter?.value ?? 0) as CustomRule['value']
    };
  });
  return {
    id: definition?.id ?? `small-cap-hod-${Date.now().toString(36)}`,
    name: definition?.name ?? 'Small Cap - High of Day Momentum',
    discoveryKeys: definition?.discoverySources.slice(0, 1).map((item) => String(item.catalogKey)) ?? ['TOP_AFTER_HOURS_PERC_GAIN'],
    fieldRules: nativeRules.length || fieldRules.length
      ? [...nativeRules, ...fieldRules.filter((item) => !nativeKeys.has(item.key))]
      : DEFAULT_FIELD_RULES.map((item) => ({ ...item })),
    customRules: customRules.length ? customRules : [{
      key: 'relative_volume',
      name: 'Relative Volume',
      expression: 'sessionCumVolume / mean_by_session_time(sessionCumVolume, 20)',
      operator: 'GTE',
      value: 5
    }],
    candidateLimit: Math.min(50, Math.max(1, Number(source?.maxRows ?? 50))),
    secondarySortEnabled: Boolean(secondarySort),
    secondarySortField: SECONDARY_SORT_FIELDS.includes(String(secondarySort?.fieldKey ?? '') as typeof SECONDARY_SORT_FIELDS[number])
      ? String(secondarySort?.fieldKey) as Draft['secondarySortField']
      : 'volume',
    secondarySortDirection: secondarySort?.direction === 'ASC' ? 'ASC' : 'DESC',
    hodEnabled: Boolean(definition?.detector),
    minBreakPct: Number(definition?.detector?.minBreakPct ?? 0),
    cooldownSeconds: Number(definition?.detector?.cooldownSeconds ?? 60),
    screenerStart: String(definition?.runtime.sessionStart ?? '07:30'),
    screenerEnd: String(definition?.runtime.sessionEnd ?? '11:00'),
    scanIntervalMinutes: Number(definition?.runtime.scanIntervalSeconds ?? 300) / 60,
    resultLimit: Number(definition?.runtime.resultLimit ?? 3),
    timezone: String(definition?.runtime.timezone ?? 'America/New_York')
  };
};

const buildDefinition = (draft: Draft, capability: ScreenerCapabilityProfile, current?: ScreenerDefinition | null): ScreenerDefinition => {
  const catalogVersion = capability.catalogVersions.active ?? Object.values(capability.catalogVersions)[0] ?? 'unknown';
  const binding = current?.adapterBinding ?? {
    bindingId: `binding-${crypto.randomUUID()}`,
    adapterId: capability.adapter.id,
    provider: capability.adapter.provider,
    environment: capability.adapter.environment,
    connectionProfileId: capability.adapter.id,
    createdWithCapabilityVersion: capability.profileId
  };
  const nativeRules = draft.fieldRules.filter((item) => item.source === 'NATIVE');
  const logicalRules = draft.fieldRules.filter((item) => item.source === 'FIELD');
  const parameters = Object.fromEntries(nativeRules.map((item) => [item.key, item.value]));
  const parameterOperators = Object.fromEntries(nativeRules.map((item) => [item.key, item.operator]));
  const nativeResultFields = nativeRules.flatMap((item) => {
    const baseKey = item.key.replace(/(Above|Below)$/, '');
    if (baseKey === 'floatShares') return ['float_shares'];
    if (['price', 'volume'].includes(baseKey)) return [baseKey];
    return [];
  });
  const selectedFields = new Set([
    'price',
    'sessionCumVolume',
    'high_of_day',
    ...nativeResultFields,
    ...logicalRules.map((item) => item.key),
    ...(draft.secondarySortEnabled ? [draft.secondarySortField] : [])
  ]);
  return {
    schemaVersion: 'screener.definition.v1',
    id: current?.id ?? draft.id,
    revision: current?.revision ?? 1,
    name: draft.name.trim(),
    adapterBinding: binding,
    discoverySources: draft.discoveryKeys.slice(0, 1).map((catalogKey) => ({
      id: 'primary-scan-code',
      catalogKey,
      catalogVersion,
      instrument: 'STK',
      locationCode: 'STK.US.MAJOR',
      maxRows: draft.candidateLimit,
      parameters,
      parameterOperators
    })),
    combination: 'ALL',
    fields: [...selectedFields].map((key) => ({ key })),
    customFields: draft.customRules.map(({ key, name, expression }) => ({ key, name, expression })),
    filters: [
      ...logicalRules.map(({ key, operator, value }) => ({ fieldKey: key, operator, value })),
      ...draft.customRules.map(({ key, operator, value }) => ({ fieldKey: key, operator, value }))
    ],
    filterCombination: 'ALL',
    secondarySort: draft.secondarySortEnabled
      ? { fieldKey: draft.secondarySortField, direction: draft.secondarySortDirection }
      : null,
    detector: draft.hodEnabled
      ? { type: 'NEW_HIGH_OF_DAY', minBreakPct: draft.minBreakPct, cooldownSeconds: draft.cooldownSeconds }
      : null,
    runtime: { mode: 'SESSION', timezone: draft.timezone, sessionStart: draft.screenerStart, sessionEnd: draft.screenerEnd, scanIntervalSeconds: Math.round(draft.scanIntervalMinutes * 60), resultLimit: draft.resultLimit, candidateTtlSeconds: 60 },
    actions: {
      ...(current?.actions ?? {}),
      mode: current?.actions.mode ?? 'MANUAL',
      browserNotification: true,
      telegramNotification: Boolean(current?.actions.telegramNotification ?? false)
    }
  } as ScreenerDefinition;
};

interface Props {
  capability: ScreenerCapabilityProfile;
  definition?: ScreenerDefinition | null;
  editing?: boolean;
  onSaved: (definition: ScreenerDefinition) => void;
  onDirtyChange: (dirty: boolean) => void;
  onSaveStateChange?: (state: { canSave: boolean; busy: boolean }) => void;
}

export interface ScreenerWizardHandle {
  save: () => Promise<void>;
}

const ScreenerWizard = forwardRef<ScreenerWizardHandle, Props>(function ScreenerWizard({ capability, definition, editing = false, onSaved, onDirtyChange, onSaveStateChange }, ref) {
  const { t } = useTranslation();
  const steps = useMemo(() => STEP_KEYS.map((key) => [key, t(`screeners.wizard.steps.${key}`)] as const), [t]);
  const controlsByStep = useMemo<Record<string, ParameterControl[]>>(() => ({
    basics: [
      { key: 'name', label: t('screeners.wizard.fields.name'), type: 'text' },
      { key: 'screenerStart', label: t('screeners.wizard.fields.start'), type: 'time' },
      { key: 'screenerEnd', label: t('screeners.wizard.fields.end'), type: 'time' },
      { key: 'scanIntervalMinutes', label: t('screeners.wizard.fields.scanInterval'), type: 'number', min: 1, max: 60, step: 1, hint: t('screeners.wizard.fields.scanIntervalHint') },
      { key: 'resultLimit', label: t('screeners.wizard.fields.resultLimit'), type: 'number', min: 1, max: 20, step: 1, hint: t('screeners.wizard.fields.resultLimitHint') },
      { key: 'timezone', label: t('screeners.wizard.fields.timezone'), type: 'select', options: ['America/New_York', 'UTC', 'Asia/Shanghai'], hint: t('screeners.wizard.fields.timezoneHint') }
    ],
    optionalActions: [
      { key: 'minBreakPct', label: t('screeners.wizard.fields.minBreak'), type: 'number', min: 0, step: 0.01, hint: t('screeners.wizard.fields.minBreakHint') },
      { key: 'cooldownSeconds', label: t('screeners.wizard.fields.cooldown'), type: 'number', min: 0, max: 86400, hint: t('screeners.wizard.fields.cooldownHint') }
    ],
    secondarySort: [
      { key: 'candidateLimit', label: t('screeners.wizard.fields.candidateLimit'), type: 'number', min: 1, max: 50, step: 1, hint: t('screeners.wizard.fields.candidateLimitHint') },
      { key: 'secondarySortField', label: t('screeners.wizard.fields.secondarySortField'), type: 'select', options: SECONDARY_SORT_FIELDS.map((value) => ({ value, label: t(`screeners.wizard.secondarySort.fields.${value}`) })), hint: t('screeners.wizard.fields.secondarySortFieldHint') },
      { key: 'secondarySortDirection', label: t('screeners.wizard.fields.secondarySortDirection'), type: 'select', options: [{ value: 'DESC', label: t('screeners.wizard.secondarySort.desc') }, { value: 'ASC', label: t('screeners.wizard.secondarySort.asc') }] }
    ]
  }), [t]);
  const [stepIndex, setStepIndex] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => fromDefinition(definition));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewAccepted, setPreviewAccepted] = useState(false);
  const [previewRunId, setPreviewRunId] = useState<string | null>(null);
  const [previewRecovery, setPreviewRecovery] = useState<PreviewRecoveryEnvelope | null>(null);
  const [dirty, setDirty] = useState(false);
  const [lastSaved, setLastSaved] = useState(definition ?? null);
  const [scannerPickerOpen, setScannerPickerOpen] = useState(false);
  const [scannerEditor, setScannerEditor] = useState<CatalogItem | null>(null);
  const [scannerGroup, setScannerGroup] = useState<CatalogGroup>('POPULAR');
  const [scannerShortcuts, setScannerShortcuts] = useState<ShortcutItem[]>([]);
  const [fieldPickerOpen, setFieldPickerOpen] = useState(false);
  const [fieldCandidate, setFieldCandidate] = useState<CatalogFieldItem | null>(null);
  const [fieldEditor, setFieldEditor] = useState<FieldRule | null>(null);
  const [fieldGroup, setFieldGroup] = useState<CatalogGroup>('DESCRIPTIVE');
  const [nativeFieldShortcuts, setNativeFieldShortcuts] = useState<ShortcutItem[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [customEditorOpen, setCustomEditorOpen] = useState(false);
  const [customEditor, setCustomEditor] = useState<CustomRule | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const catalogControllerRef = useRef<AbortController | null>(null);
  const nativeCatalogControllerRef = useRef<AbortController | null>(null);
  const previewRunIdRef = useRef<string | null>(null);
  const cancelPreviewEnrichment = (runId: string | null) => {
    if (!runId) return;
    void cancelScreenerPreview(runId).catch(() => undefined);
    if (previewRunIdRef.current === runId) previewRunIdRef.current = null;
  };
  useEffect(() => () => {
    controllerRef.current?.abort();
    cancelPreviewEnrichment(previewRunIdRef.current);
  }, []);
  useEffect(() => () => catalogControllerRef.current?.abort(), []);
  useEffect(() => () => nativeCatalogControllerRef.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    nativeCatalogControllerRef.current = controller;
    void fetchScreenerCatalogItems('native_field', controller.signal)
      .then((page) => {
        const items = (page.items as CatalogItem[]).map((item) => {
          const recommended = RECOMMENDED_NATIVE_FIELDS.find((shortcut) => shortcut.key === (item.key ?? item.item_key));
          return {
            ...item,
            group: recommended?.group ?? catalogGroupFor(item, 'field'),
            source: 'NATIVE' as const,
            ...(recommended ? { defaultOperator: recommended.defaultOperator, defaultValue: recommended.defaultValue } : {})
          };
        });
        if (!controller.signal.aborted) setNativeFieldShortcuts(items);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setCatalogError(reason instanceof Error ? reason.message : 'screener_catalog_unavailable');
        }
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        cancelPreviewEnrichment(previewRunIdRef.current);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);
  useEffect(() => {
    if (!scannerPickerOpen && !fieldPickerOpen) return;
    catalogControllerRef.current?.abort();
    const controller = new AbortController();
    catalogControllerRef.current = controller;
    setCatalogError(null);
    const load = async () => {
      try {
        if (scannerPickerOpen) {
          const page = await fetchScreenerCatalogItems('discovery_source', controller.signal);
          const items = (page.items as CatalogItem[]).map((item) => ({
            ...item,
            group: RECOMMENDED_SCANNERS.find((shortcut) => shortcut.key === (item.key ?? item.item_key))?.group ?? catalogGroupFor(item, 'scanner')
          }));
          if (!controller.signal.aborted) setScannerShortcuts(items);
        } else {
          const page = await fetchScreenerCatalogItems('native_field', controller.signal);
          const items = (page.items as CatalogItem[]).map((item) => {
            const recommended = RECOMMENDED_NATIVE_FIELDS.find((shortcut) => shortcut.key === (item.key ?? item.item_key));
            return {
              ...item,
              group: recommended?.group ?? catalogGroupFor(item, 'field'),
              source: 'NATIVE' as const,
              ...(recommended ? { defaultOperator: recommended.defaultOperator, defaultValue: recommended.defaultValue } : {})
            };
          });
          if (!controller.signal.aborted) setNativeFieldShortcuts(items);
        }
      } catch (reason) {
        if (!controller.signal.aborted) {
          setCatalogError(reason instanceof Error ? reason.message : 'screener_catalog_unavailable');
          if (scannerPickerOpen) setScannerShortcuts([]);
          else setNativeFieldShortcuts([]);
        }
      }
    };
    void load();
  }, [fieldPickerOpen, scannerPickerOpen]);
  const [stepKey, stepLabel] = steps[stepIndex];
  const commonFieldName = (key: string, fallback: string) => {
    const translationKeys: Record<string, string> = {
      priceAbove: 'minimumPrice',
      priceBelow: 'maximumPrice',
      floatSharesBelow: 'maximumFloat',
      has_news: 'hasNews'
    };
    if (translationKeys[key]) return t(`screeners.wizard.common.${translationKeys[key]}`);
    const catalogName = nativeFieldShortcuts.find((item) => String(item.key ?? item.item_key) === key)?.name;
    return catalogName || fallback;
  };
  const pushedPreviewEnvelope = useAppSelector((state) => previewRunId ? state.screeners.previewByRunId[previewRunId] : undefined);
  const previewEnvelope = mergePreviewEnvelopes(previewRecovery, pushedPreviewEnvelope);
  const previewEventType = String(previewEnvelope?.eventType ?? '');
  const previewTerminal = ['screener.preview.completed', 'screener.preview.failed', 'screener.preview.cancelled'].includes(previewEventType);
  const previewFailed = previewEventType === 'screener.preview.failed' || previewEventType === 'screener.preview.cancelled';
  const previewPayload = previewEnvelope?.lastStagePayload && typeof previewEnvelope.lastStagePayload === 'object'
    ? previewEnvelope.lastStagePayload as Record<string, unknown>
    : previewEnvelope?.payload && typeof previewEnvelope.payload === 'object'
      ? previewEnvelope.payload as Record<string, unknown>
    : {};
  const previewTerminalPayload = previewEnvelope?.payload && typeof previewEnvelope.payload === 'object'
    ? previewEnvelope.payload as Record<string, unknown>
    : {};
  const previewError = previewFailed
    ? String((previewTerminalPayload.error as Record<string, unknown> | undefined)?.code ?? previewTerminalPayload.errorCode ?? 'screener_preview_failed')
    : null;
  const previewRunning = previewAccepted && !previewTerminal;
  const finalPreviewPayload = previewTerminal && !previewFailed ? previewPayload : {};
  const previewRows = Array.isArray(finalPreviewPayload.evaluated) ? finalPreviewPayload.evaluated : finalPreviewPayload.top10;
  const previewTop10 = Array.isArray(previewRows)
    ? previewRows.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    : [];
  const previewColumns = useMemo(() => {
    const base = [
      { key: 'price', label: t('screeners.preview.columns.price') },
      { key: 'bid', label: t('screeners.preview.columns.bid') },
      { key: 'ask', label: t('screeners.preview.columns.ask') },
      { key: 'volume', label: t('screeners.preview.columns.volume') },
      { key: 'change_pct', label: t('screeners.preview.columns.change') },
      { key: 'high_of_day', label: t('screeners.preview.columns.highOfDay') },
      { key: 'sector', label: t('screeners.table.sector') },
      { key: 'industry', label: t('screeners.table.industry') }
    ];
    const configured = [...draft.fieldRules, ...draft.customRules].map((rule) => {
      const resultFieldKeys: Record<string, string> = {
        priceAbove: 'price',
        priceBelow: 'price',
        volumeAbove: 'volume',
        volumeBelow: 'volume',
        floatSharesAbove: 'float_shares',
        floatSharesBelow: 'float_shares'
      };
      return {
        key: resultFieldKeys[rule.key] ?? rule.key,
        label: rule.key.startsWith('floatShares') ? t('screeners.table.floatShares') : rule.name
      };
    });
    return [...base, ...configured.filter((column) => !base.some((item) => item.key === column.key))];
  }, [draft.customRules, draft.fieldRules, t]);
  const notices = capability.semanticNotices.filter((notice) => notice.steps.includes(stepKey) && notice.severity !== 'INFO');
  const catalogReady = Object.keys(capability.catalogVersions ?? {}).length > 0;
  const blocking = notices.some((notice) => notice.severity === 'BLOCKING') || capability.steps[stepKey]?.supported === false || !catalogReady;
  const invalid = !draft.name.trim()
    || !draft.discoveryKeys.length
    || draft.screenerStart >= draft.screenerEnd
    || (draft.secondarySortEnabled && !SECONDARY_SORT_FIELDS.includes(draft.secondarySortField))
    || (draft.secondarySortEnabled && draft.secondarySortField === 'relative_volume' && !draft.customRules.some((item) => item.key === 'relative_volume'));
  const canPreview = (stepKey === 'basics' && draft.discoveryKeys.length > 0)
    || (stepKey === 'customFields' && draft.discoveryKeys.length > 0 && draft.customRules.length > 0)
    || (stepKey === 'optionalActions' && draft.discoveryKeys.length > 0);

  const markChanged = () => {
    setPreviewAccepted(false);
    setPreviewRunId(null);
    if (!dirty) {
      setDirty(true);
      onDirtyChange(true);
    }
  };

  const update = (key: string, value: unknown) => {
    setDraft((current) => ({ ...current, [key]: value }));
    markChanged();
  };

  const selectScanner = (item: CatalogItem) => {
    const key = String(item.key ?? item.item_key ?? '');
    if (key) update('discoveryKeys', [key]);
    setScannerEditor(null);
    setScannerPickerOpen(false);
  };

  const openScannerPicker = () => {
    const currentKey = draft.discoveryKeys[0];
    setScannerEditor(currentKey
      ? scannerShortcuts.find((item) => String(item.key ?? item.item_key) === currentKey) ?? { key: currentKey, name: currentKey }
      : null);
    setScannerPickerOpen(true);
  };

  const editCatalogField = (item: CatalogFieldItem) => {
    const key = String(item.key ?? item.item_key ?? '');
    const operators = defaultOperators(item);
    setFieldEditor({
      key,
      name: String(item.name ?? key),
      description: item.description,
      valueType: String(item.value_type ?? 'number'),
      operators,
      operator: item.defaultOperator ?? operators[0],
      value: item.defaultValue ?? (item.value_type === 'boolean' ? true : 0),
      source: item.source ?? 'NATIVE'
    });
  };

  const saveFieldRule = () => {
    if (!fieldEditor?.key) return;
    update('fieldRules', [...draft.fieldRules.filter((item) => item.key !== fieldEditor.key), fieldEditor]);
    setFieldPickerOpen(false);
    setFieldCandidate(null);
    setFieldEditor(null);
  };

  const deleteFieldRule = () => {
    if (!fieldEditor) return;
    update('fieldRules', draft.fieldRules.filter((item) => item.key !== fieldEditor.key));
    setFieldPickerOpen(false);
    setFieldCandidate(null);
    setFieldEditor(null);
  };

  const saveCustomRule = () => {
    if (!customEditor?.key.trim() || !customEditor.expression.trim()) return;
    update('customRules', [...draft.customRules.filter((item) => item.key !== customEditor.key), customEditor]);
    setCustomEditorOpen(false);
    setCustomEditor(null);
  };

  const deleteCustomRule = () => {
    if (!customEditor) return;
    update('customRules', draft.customRules.filter((item) => item.key !== customEditor.key));
    setCustomEditorOpen(false);
    setCustomEditor(null);
  };

  const save = async () => {
    if (blocking || invalid) return;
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

  useImperativeHandle(ref, () => ({ save }));
  useEffect(() => {
    onSaveStateChange?.({ canSave: dirty && !blocking && !invalid && !busy, busy });
  }, [blocking, busy, dirty, invalid, onSaveStateChange]);

  const preview = async () => {
    if (!canPreview || blocking || invalid) return;
    setBusy(true);
    setError(null);
    setPreviewAccepted(false);
    setPreviewRecovery(null);
    cancelPreviewEnrichment(previewRunIdRef.current);
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const fullDefinition = buildDefinition(draft, capability, lastSaved);
      const previewDefinition = stepKey === 'basics' ? {
        ...fullDefinition,
        customFields: [],
        filters: fullDefinition.filters.filter((item) => !draft.customRules.some((custom) => custom.key === item.fieldKey))
      } as ScreenerDefinition : fullDefinition;
      const accepted = await createScreenerDraftPreview(
        previewDefinition,
        'FILTERS',
        draft.candidateLimit,
        controller.signal
      );
      const runId = String(accepted.runId ?? '');
      previewRunIdRef.current = runId;
      setPreviewRunId(runId);
      setPreviewAccepted(true);
      void (async () => {
        for (let attempt = 0; attempt < 3 && !controller.signal.aborted; attempt += 1) {
          const record = await fetchScreenerPreview(runId, controller.signal, 35);
          const recovered = previewRecoveryEnvelope(record);
          if (recovered) {
            if (!controller.signal.aborted && previewRunIdRef.current === runId) {
              setPreviewRecovery(recovered);
            }
            return;
          }
        }
        if (!controller.signal.aborted && previewRunIdRef.current === runId) {
          setPreviewAccepted(false);
          setError('screener_preview_status_unavailable');
        }
      })().catch((reason) => {
        if (!controller.signal.aborted && previewRunIdRef.current === runId) {
          setPreviewAccepted(false);
          setError(reason instanceof Error ? reason.message : 'screener_preview_status_unavailable');
        }
      });
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'screener_preview_failed');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <div className={`${styles.wizard} ${editing ? styles.wizardEditing : ''}`}>
      <ol className={styles.stepper} aria-label={t('screeners.wizard.steps.basics')}>
        {steps.map((step, index) => (
          <li key={step[0]} className={index === stepIndex ? styles.stepActive : index < stepIndex ? styles.stepDone : undefined}>
            <button type="button" onClick={() => setStepIndex(index)}><span>{index + 1}</span>{step[1]}</button>
          </li>
        ))}
      </ol>
      <div className={styles.wizardBody}>
        {notices.map((notice) => <SemanticNotice key={notice.code} {...notice} />)}
        <header className={styles.stepHeader}><h3>{stepIndex + 1}. {stepLabel}</h3></header>

        {stepKey !== 'optionalActions' && controlsByStep[stepKey] ? <DynamicParameterForm className={stepKey === 'basics' ? styles.basicsForm : undefined} controls={controlsByStep[stepKey]} values={draft as unknown as Record<string, unknown>} onChange={update} /> : null}

        {stepKey === 'basics' ? (
          <div className={styles.stack}>
            <section className={styles.ruleSection}>
              <div className={styles.sectionHeading}><strong>{t('screeners.wizard.primaryScanCode')}</strong><button type="button" onClick={openScannerPicker}>{t('screeners.wizard.setScanCode')}</button></div>
              <div className={styles.symbolChips}>{draft.discoveryKeys.map((key) => <span key={key}><code>{key}</code><button type="button" aria-label={`${t('screeners.wizard.delete')} ${key}`} onClick={() => update('discoveryKeys', draft.discoveryKeys.filter((item) => item !== key))}>×</button></span>)}</div>
            </section>
            <section className={styles.ruleSection}>
              <div className={styles.sectionHeading}><strong>{t('screeners.wizard.filterConditions')}</strong><button type="button" onClick={() => { setFieldCandidate(null); setFieldEditor(null); setFieldPickerOpen(true); }}>{t('screeners.wizard.addCondition')}</button></div>
              <div className={styles.ruleList}>{draft.fieldRules.map((rule) => (
                <div className={styles.ruleRow} key={rule.key}>
                  <button className={styles.ruleEdit} type="button" onClick={() => { setFieldCandidate(null); setFieldEditor({ ...rule }); setFieldPickerOpen(true); }}>
                  <span><strong>{commonFieldName(rule.key, rule.name)}</strong><code>{rule.key}</code></span>
                  <b>{OPERATOR_LABELS[rule.operator]}</b><span>{formatRuleValue(rule.value)}</span>
                  </button>
                  <button className={styles.ruleDelete} type="button" aria-label={`${t('screeners.wizard.delete')} ${commonFieldName(rule.key, rule.name)}`} onClick={() => update('fieldRules', draft.fieldRules.filter((item) => item.key !== rule.key))}>×</button>
                </div>
              ))}</div>
            </section>
          </div>
        ) : null}

        {stepKey === 'customFields' ? (
          <section className={styles.ruleSection}>
            <div className={styles.sectionHeading}><strong>{t('screeners.wizard.customFields')}</strong><button type="button" onClick={() => {
              setCustomEditor({ key: '', name: '', expression: '', operator: 'GTE', value: 0 });
              setCustomEditorOpen(true);
            }}>{t('screeners.wizard.addCustomField')}</button></div>
            <div className={styles.ruleList}>{draft.customRules.map((rule) => (
              <button className={styles.customRuleRow} type="button" key={rule.key} onClick={() => { setCustomEditor({ ...rule }); setCustomEditorOpen(true); }}>
                <span><strong>{rule.name}</strong><code>{rule.key}</code><small>{rule.expression}</small></span>
                <b>{OPERATOR_LABELS[rule.operator]}</b><span>{formatRuleValue(rule.value)}</span>
              </button>
            ))}</div>
          </section>
        ) : null}

        {stepKey === 'optionalActions' ? (
          <div className={styles.stack}>
            <section className={styles.ruleSection}>
              <label className={styles.toggleField}>
                <input type="checkbox" checked={draft.secondarySortEnabled} onChange={(event) => update('secondarySortEnabled', event.target.checked)} />
                <span><strong>{t('screeners.wizard.secondarySort.title')}</strong><small>{t('screeners.wizard.secondarySort.description')}</small></span>
              </label>
              {draft.secondarySortEnabled ? <DynamicParameterForm controls={controlsByStep.secondarySort} values={draft as unknown as Record<string, unknown>} onChange={update} /> : null}
            </section>
            <section className={styles.ruleSection}>
              <label className={styles.toggleField}>
                <input type="checkbox" checked={draft.hodEnabled} onChange={(event) => update('hodEnabled', event.target.checked)} />
                <span><strong>{t('screeners.wizard.hodTitle')}</strong><small>{t('screeners.wizard.hodDescription')}</small></span>
              </label>
              {draft.hodEnabled ? <DynamicParameterForm controls={controlsByStep.optionalActions} values={draft as unknown as Record<string, unknown>} onChange={update} /> : null}
            </section>
          </div>
        ) : null}
        {error ? <div className={styles.error} role="alert">{formatScreenerError(error, t)}</div> : null}
        {canPreview ? <button type="button" className={styles.previewButton} disabled={busy || previewRunning || blocking || invalid} onClick={() => void preview()}>{busy ? t('screeners.wizard.previewStarting') : previewRunning ? t('screeners.preview.running') : t('screeners.wizard.preview')}</button> : null}
        {previewAccepted ? <StagePreview status={previewTerminal ? (previewFailed ? 'FAILED' : 'COMPLETED') : 'RUNNING'} error={previewError} count={typeof finalPreviewPayload.count === 'number' ? finalPreviewPayload.count : null} evaluatedCount={typeof finalPreviewPayload.evaluatedCount === 'number' ? finalPreviewPayload.evaluatedCount : null} items={previewTop10} columns={previewColumns} /> : null}
      </div>
      {!editing ? <footer className={styles.wizardFooter}>
        <button type="button" disabled={stepIndex === 0 || busy} onClick={() => setStepIndex((value) => value - 1)}>{t('screeners.wizard.previous')}</button>
        <span>{dirty ? t('screeners.wizard.unsavedChanges') : lastSaved ? t('screeners.wizard.savedRevision', { revision: lastSaved.revision }) : t('screeners.wizard.notSaved')}</span>
        {stepIndex < steps.length - 1 ? (
          <button type="button" className={styles.primary} disabled={blocking || invalid || busy} onClick={() => setStepIndex((value) => value + 1)}>{t('screeners.wizard.next')}</button>
        ) : (
          <button type="button" className={styles.primary} disabled={blocking || invalid || busy} onClick={() => void save()}>{busy ? t('screeners.wizard.saving') : t('screeners.wizard.save')}</button>
        )}
      </footer> : null}

      <Modal open={scannerPickerOpen} onClose={() => { setScannerPickerOpen(false); setScannerEditor(null); }} title={t('screeners.wizard.catalog.scannerTitle')} size="md">
        <div className={styles.pickerBody} onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault();
        }}>
          <div className={styles.pickerSearchRow}>
            <CatalogCombobox kind="discovery_source" label={t('screeners.wizard.catalog.searchScanners')} value={scannerEditor} onChange={setScannerEditor} />
            <button type="button" className={`${styles.pickerSearchAction} ${styles.primary}`} disabled={!scannerEditor} onClick={() => scannerEditor && selectScanner(scannerEditor)}>{t('screeners.wizard.set')}</button>
          </div>
          {scannerEditor ? <div className={styles.selectedCatalog}><strong>{scannerEditor.name ?? scannerEditor.key}</strong><code>{scannerEditor.key ?? scannerEditor.item_key}</code>{scannerEditor.description ? <p>{scannerEditor.description}</p> : null}</div> : null}
          <div className={styles.catalogGroups} role="tablist" aria-label={t('screeners.wizard.catalog.groups')}>
            {(['POPULAR', 'MOVERS', 'VOLUME', 'ALL'] as CatalogGroup[]).map((group) => <button role="tab" aria-selected={scannerGroup === group} className={scannerGroup === group ? styles.catalogGroupActive : undefined} type="button" key={group} onClick={() => setScannerGroup(group)}>{t(`screeners.wizard.catalog.group.${group.toLowerCase()}`)}</button>)}
          </div>
          {catalogError ? <div className={styles.error} role="alert">{catalogError}</div> : null}
          <div className={styles.commonOptions}>{scannerShortcuts.filter((item) => scannerGroup === 'ALL' || item.group === scannerGroup).map((item) => <button className={String(scannerEditor?.key) === item.key ? styles.catalogOptionSelected : undefined} type="button" key={item.key} title={item.description} onClick={() => setScannerEditor(item)}><strong>{item.name}</strong><code>{item.key}</code><small>{item.description}</small></button>)}</div>
        </div>
      </Modal>

      <Modal open={fieldPickerOpen} onClose={() => { setFieldPickerOpen(false); setFieldCandidate(null); setFieldEditor(null); }} title={t('screeners.wizard.catalog.conditionTitle')} size="md">
        <div className={styles.pickerBody}>
          {!fieldEditor ? (
            <>
              <div className={styles.pickerSearchRow}>
                <CatalogCombobox kind="native_field" label={t('screeners.wizard.catalog.searchFields')} value={fieldCandidate} onChange={setFieldCandidate} />
                <button type="button" className={`${styles.pickerSearchAction} ${styles.primary}`} disabled={!fieldCandidate} onClick={() => fieldCandidate && editCatalogField(fieldCandidate)}>{t('screeners.wizard.add')}</button>
              </div>
              {fieldCandidate ? <div className={styles.selectedCatalog}><strong>{commonFieldName(String(fieldCandidate.key ?? fieldCandidate.item_key), String(fieldCandidate.name ?? fieldCandidate.key ?? fieldCandidate.item_key))}</strong><code>{fieldCandidate.key ?? fieldCandidate.item_key}</code>{fieldCandidate.description ? <p>{fieldCandidate.description}</p> : null}</div> : null}
              <div className={styles.catalogGroups} role="tablist" aria-label={t('screeners.wizard.catalog.groups')}>
                {(['DESCRIPTIVE', 'FUNDAMENTAL', 'TECHNICAL', 'NEWS', 'ALL'] as CatalogGroup[]).map((group) => <button role="tab" aria-selected={fieldGroup === group} className={fieldGroup === group ? styles.catalogGroupActive : undefined} type="button" key={group} onClick={() => setFieldGroup(group)}>{t(`screeners.wizard.catalog.group.${group.toLowerCase()}`)}</button>)}
              </div>
              {catalogError ? <div className={styles.error} role="alert">{catalogError}</div> : null}
              <div className={styles.commonOptions}>{[...nativeFieldShortcuts, ...RUNTIME_FIELDS].filter((item) => fieldGroup === 'ALL' || item.group === fieldGroup).map((item) => <button className={String(fieldCandidate?.key ?? fieldCandidate?.item_key) === item.key ? styles.catalogOptionSelected : undefined} type="button" key={item.key} title={item.description} onClick={() => setFieldCandidate(item)}><strong>{commonFieldName(String(item.key), String(item.name))}</strong><code>{item.key}</code><small>{item.description}</small></button>)}</div>
            </>
          ) : (
            <>
              <div className={styles.selectedCatalog}><strong>{commonFieldName(fieldEditor.key, fieldEditor.name)}</strong><code>{fieldEditor.key}</code>{fieldEditor.description ? <p>{fieldEditor.description}</p> : null}</div>
              <label className={styles.fieldLabel}><span>{t('screeners.wizard.catalog.operator')}</span><select value={fieldEditor.operator} onChange={(event) => setFieldEditor({ ...fieldEditor, operator: asOperator(event.target.value) })}>{fieldEditor.operators.map((operator) => <option key={operator} value={operator}>{OPERATOR_LABELS[operator]}</option>)}</select></label>
              <label className={styles.fieldLabel}><span>{t('screeners.wizard.catalog.threshold')}</span>{fieldEditor.valueType === 'boolean' ? (
                <select value={String(fieldEditor.value)} onChange={(event) => setFieldEditor({ ...fieldEditor, value: event.target.value === 'true' })}><option value="true">true</option><option value="false">false</option></select>
              ) : <input type={fieldEditor.valueType === 'number' && !['BETWEEN', 'IN'].includes(fieldEditor.operator) ? 'number' : 'text'} value={Array.isArray(fieldEditor.value) ? fieldEditor.value.join(', ') : String(fieldEditor.value)} onChange={(event) => setFieldEditor({ ...fieldEditor, value: parseValue(event.target.value, fieldEditor.valueType, fieldEditor.operator) })} />}</label>
              <div className={styles.editorActions}>{draft.fieldRules.some((item) => item.key === fieldEditor.key) ? <button type="button" onClick={deleteFieldRule}>{t('screeners.wizard.delete')}</button> : null}<button type="button" onClick={() => setFieldEditor(null)}>{t('screeners.wizard.selectAgain')}</button><button type="button" className={styles.primary} onClick={saveFieldRule}>{t('screeners.wizard.confirm')}</button></div>
            </>
          )}
        </div>
      </Modal>

      <Modal open={customEditorOpen} onClose={() => { setCustomEditorOpen(false); setCustomEditor(null); }} title={t('screeners.wizard.catalog.customTitle')} size="md">
        {customEditor ? <div className={styles.pickerBody}>
          <div className={styles.formGrid}>
            <label className={styles.fieldLabel}><span>{t('screeners.wizard.catalog.fieldKey')}</span><input value={customEditor.key} onChange={(event) => setCustomEditor({ ...customEditor, key: event.target.value.trim().replace(/\s+/g, '_') })} /></label>
            <label className={styles.fieldLabel}><span>{t('screeners.wizard.catalog.fieldName')}</span><input value={customEditor.name} onChange={(event) => setCustomEditor({ ...customEditor, name: event.target.value })} /></label>
          </div>
          <label className={styles.fieldLabel}><span>{t('screeners.wizard.catalog.formula')}</span><textarea rows={4} value={customEditor.expression} onChange={(event) => setCustomEditor({ ...customEditor, expression: event.target.value })} /><small>{t('screeners.wizard.catalog.formulaHint')}</small></label>
          <div className={styles.formGrid}>
            <label className={styles.fieldLabel}><span>{t('screeners.wizard.catalog.operator')}</span><select value={customEditor.operator} onChange={(event) => setCustomEditor({ ...customEditor, operator: asOperator(event.target.value) })}>{(['EQ', 'NE', 'GT', 'GTE', 'LT', 'LTE', 'BETWEEN'] as Operator[]).map((operator) => <option key={operator} value={operator}>{OPERATOR_LABELS[operator]}</option>)}</select></label>
            <label className={styles.fieldLabel}><span>{t('screeners.wizard.catalog.threshold')}</span><input value={Array.isArray(customEditor.value) ? customEditor.value.join(', ') : String(customEditor.value)} onChange={(event) => setCustomEditor({ ...customEditor, value: parseValue(event.target.value, 'number', customEditor.operator) })} /></label>
          </div>
          <div className={styles.editorActions}>{draft.customRules.some((item) => item.key === customEditor.key) ? <button type="button" onClick={deleteCustomRule}>{t('screeners.wizard.delete')}</button> : null}<button type="button" className={styles.primary} onClick={saveCustomRule}>{t('screeners.wizard.confirm')}</button></div>
        </div> : null}
      </Modal>
    </div>
  );
});

export default ScreenerWizard;
