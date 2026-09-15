import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { MarketBar } from '@features/dashboard/types';
import {
  DEFAULT_BUILTIN_INDICATOR_VISIBILITY,
  type BuiltinIndicatorId,
  type BuiltinIndicatorSettings,
  type BuiltinIndicatorSettingsMap,
  type BuiltinIndicatorVisibility,
  type ResinIndicatorLayer
} from '@features/dashboard/components/PineEnabledMarketChart';
import type { BuiltInIndicatorSnapshot } from '@services/marketApi';
import { useTranslation } from '@i18n';
import { createIndicator, deleteIndicator, getIndicator, listIndicators, updateIndicator } from '../services/indicatorApi';
import { toResinOhlcvData } from '../resin/toResinOhlcvData';
import type { ChartIndicatorInstance, IndicatorDefinition, IndicatorSummary, PineVersion, ResinCompileResult } from '../types';
import { PineRuntimeRegistry } from '../runtime/PineRuntimeRegistry';
import { IndicatorOrchestrator } from '../runtime/IndicatorOrchestrator';
import { ResinRuntimeAdapter } from '../adapters/resin/ResinRuntimeAdapter';
import { PineTsRuntimeAdapter } from '../adapters/pinets/PineTsRuntimeAdapter';
import type { PineInputDefinition } from '../runtime/PineRuntimeAdapter';
import { extractPineTitle, extractPineVersion } from '../pineSourceMetadata';
import styles from './IndicatorControls.module.css';

interface IndicatorControlsProps {
  token?: string | null;
  bars: MarketBar[];
  symbol: string;
  timeframe: string;
  onLayersChange: (layers: ResinIndicatorLayer[]) => void;
  builtinIndicators?: BuiltInIndicatorSnapshot | null;
  builtinVisibility?: BuiltinIndicatorVisibility;
  onToggleBuiltin?: (id: BuiltinIndicatorId) => void;
  builtinSettings?: BuiltinIndicatorSettingsMap;
  onSaveBuiltinSettings?: (id: BuiltinIndicatorId, settings: BuiltinIndicatorSettings) => void;
  builtinIndicatorsError?: string | null;
}

const MAX_ACTIVE_INDICATORS = 3;
const MAX_SOURCE_BYTES = 100 * 1024;
const MAX_INDICATOR_BARS = 2_000;
const ACTIVE_INDICATORS_STORAGE_KEY = 'ati.activeIndicators.v1';
const DEPLOYMENT_RUNTIME_ID = import.meta.env?.VITE_INDICATOR_RUNTIME_ID || 'pinets';
const userRuntimePreference = (): string | null => {
  try { return window.localStorage.getItem('ati.indicatorRuntime'); }
  catch { return null; }
};

const blankSource = '//@version=6\nindicator("My indicator", overlay=true)\nplot(close)';
const inferName = (source: string): string => extractPineTitle(source) ?? 'Untitled indicator';
const inferVersion = (source: string): PineVersion => extractPineVersion(source);
const errorMessage = (error: unknown): string => {
  if (typeof error === 'object' && error && 'response' in error) {
    const response = (error as { response?: { data?: { detail?: { code?: string } } } }).response;
    return response?.data?.detail?.code ?? 'Indicator request failed';
  }
  return error instanceof Error ? error.message : String(error);
};

const duplicateIndicatorId = (error: unknown): string | null => {
  if (typeof error !== 'object' || !error || !('response' in error)) return null;
  const detail = (error as { response?: { data?: { detail?: { existingId?: string } } } }).response?.data?.detail;
  return typeof detail?.existingId === 'string' ? detail.existingId : null;
};

const draftFingerprint = (value: {
  name: string;
  description: string;
  tags: string;
  source: string;
  fileName: string | null;
}): string => JSON.stringify(value);

const trapDialogFocus = (event: ReactKeyboardEvent<HTMLElement>): void => {
  if (event.key !== 'Tab') return;
  const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter((element) => !element.hidden && element.getAttribute('aria-hidden') !== 'true');
  if (!focusable.length) return;
  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
};

export default function IndicatorControls({
  token,
  bars,
  symbol,
  timeframe,
  onLayersChange,
  builtinIndicators = null,
  builtinVisibility = DEFAULT_BUILTIN_INDICATOR_VISIBILITY,
  onToggleBuiltin = () => undefined,
  builtinSettings = {},
  onSaveBuiltinSettings = () => undefined,
  builtinIndicatorsError = null
}: IndicatorControlsProps) {
  const { t } = useTranslation();
  const orchestratorRef = useRef<IndicatorOrchestrator | null>(null);
  const validationOrchestratorRef = useRef<IndicatorOrchestrator | null>(null);
  const runtimeRequestIdRef = useRef(0);
  const controlsRef = useRef<HTMLDivElement>(null);
  const indicatorsButtonRef = useRef<HTMLButtonElement>(null);
  const libraryDialogRef = useRef<HTMLDivElement>(null);
  const editorDialogRef = useRef<HTMLDivElement>(null);
  const settingsDialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const initialDraftRef = useRef('');
  const nameAutoFilledRef = useRef(true);
  const activeDefinitionsRef = useRef<ChartIndicatorInstance[]>([]);
  const runGenerationRef = useRef(0);
  const activeRestoreCompleteRef = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [library, setLibrary] = useState<IndicatorSummary[]>([]);
  const [libraryDetail, setLibraryDetail] = useState<IndicatorDefinition | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [selected, setSelected] = useState<IndicatorDefinition | null>(null);
  const [active, setActive] = useState<ChartIndicatorInstance[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [source, setSource] = useState(blankSource);
  const [fileName, setFileName] = useState<string | null>(null);
  const [compileResult, setCompileResult] = useState<ResinCompileResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [activePickerIndex, setActivePickerIndex] = useState(0);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [settingsInstanceId, setSettingsInstanceId] = useState<string | null>(null);
  const [builtinSettingsId, setBuiltinSettingsId] = useState<BuiltinIndicatorId | null>(null);
  const [builtinSettingsDraft, setBuiltinSettingsDraft] = useState<BuiltinIndicatorSettings>({});
  const [settingsInputs, setSettingsInputs] = useState<Record<string, unknown>>({});
  const [settingsInputDefinitions, setSettingsInputDefinitions] = useState<PineInputDefinition[]>([]);
  const [settingsInputsLoading, setSettingsInputsLoading] = useState(false);
  const [chartRuntimeId, setChartRuntimeId] = useState(() => userRuntimePreference() || DEPLOYMENT_RUNTIME_ID);
  const [saveInputsAsDefault, setSaveInputsAsDefault] = useState(false);
  const [error, setError] = useState<string | null>(null);
  activeDefinitionsRef.current = active;
  const activeRunKey = useMemo(
    () => active.map((item) => `${item.instanceId}:${item.definition.revision}:${item.runtimeId}:${item.runNonce}:${JSON.stringify(item.inputs)}`).join('|'),
    [active]
  );
  const currentDraftFingerprint = draftFingerprint({ name, description, tags, source, fileName });
  const builtinSeries = builtinIndicators?.series.filter((series) =>
    ['ema3', 'rsi14', 'cvd'].includes(series.id)
  ) ?? [];
  const enabledBuiltinCount = builtinSeries.filter((series) =>
    builtinVisibility[series.id as BuiltinIndicatorId]
  ).length;

  useEffect(() => {
    if (!successMessage) return;
    const timer = window.setTimeout(() => setSuccessMessage(null), 2400);
    return () => window.clearTimeout(timer);
  }, [successMessage]);

  useEffect(() => {
    if (!pickerOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !controlsRef.current?.contains(target)) {
        setPickerOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setPickerOpen(false);
      window.requestAnimationFrame(() => indicatorsButtonRef.current?.focus());
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [pickerOpen]);

  useEffect(() => {
    const dialog = editorOpen
      ? editorDialogRef.current
      : settingsInstanceId
        ? settingsDialogRef.current
        : libraryOpen
          ? libraryDialogRef.current
          : null;
    if (!dialog) return;
    const frame = window.requestAnimationFrame(() => {
      (dialog.querySelector<HTMLElement>('[data-autofocus]') ??
        dialog.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])'))?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editorOpen, libraryOpen, settingsInstanceId]);

  useEffect(() => {
    if (!editorOpen && !libraryOpen && !settingsInstanceId) return;
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (editorOpen) {
        if (currentDraftFingerprint !== initialDraftRef.current && !window.confirm('Discard unsaved indicator changes?')) return;
        setEditorOpen(false);
        setSelected(null);
        setDuplicateId(null);
      } else if (settingsInstanceId) {
        setSettingsInstanceId(null);
      } else {
        setLibraryOpen(false);
        setLibraryDetail(null);
      }
      const remembered = returnFocusRef.current;
      window.requestAnimationFrame(() => {
        const target = remembered?.isConnected ? remembered : indicatorsButtonRef.current;
        target?.focus();
      });
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [currentDraftFingerprint, editorOpen, libraryOpen, settingsInstanceId]);

  const orchestrator = useCallback(() => {
    if (!orchestratorRef.current) {
      const registry = new PineRuntimeRegistry(DEPLOYMENT_RUNTIME_ID);
      registry.register(new PineTsRuntimeAdapter());
      registry.register(new ResinRuntimeAdapter());
      orchestratorRef.current = new IndicatorOrchestrator(registry);
    }
    return orchestratorRef.current;
  }, []);

  const validationOrchestrator = useCallback(() => {
    if (!validationOrchestratorRef.current) {
      const registry = new PineRuntimeRegistry(DEPLOYMENT_RUNTIME_ID);
      registry.register(new PineTsRuntimeAdapter());
      registry.register(new ResinRuntimeAdapter());
      validationOrchestratorRef.current = new IndicatorOrchestrator(registry);
    }
    return validationOrchestratorRef.current;
  }, []);

  const refreshLibrary = useCallback(async (search = query) => {
    setLibraryLoading(true);
    setError(null);
    try {
      setLibrary(await listIndicators(token, search));
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLibraryLoading(false);
    }
  }, [query, token]);

  useEffect(() => {
    if (!pickerOpen && !libraryOpen) return;
    const timer = window.setTimeout(() => void refreshLibrary(query), 180);
    return () => window.clearTimeout(timer);
  }, [libraryOpen, pickerOpen, query, refreshLibrary]);

  useEffect(() => () => {
    orchestratorRef.current?.dispose();
    validationOrchestratorRef.current?.dispose();
  }, []);

  useEffect(() => {
    let cancelled = false;
    activeRestoreCompleteRef.current = false;
    setActive([]);
    const restore = async () => {
      let saved: Array<{ definitionId: string; inputs: Record<string, unknown>; visible: boolean }> = [];
      try {
        const raw = window.localStorage.getItem(ACTIVE_INDICATORS_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) saved = parsed.filter((item) => item && typeof item.definitionId === 'string').slice(0, MAX_ACTIVE_INDICATORS);
      } catch { /* Invalid or unavailable storage is equivalent to an empty chart selection. */ }
      const restoredResults: Array<ChartIndicatorInstance | null> = await Promise.all(saved.map(async (item): Promise<ChartIndicatorInstance | null> => {
        try {
          const definition = await getIndicator(token, item.definitionId, true);
          return {
            instanceId: crypto.randomUUID(), definition, visible: item.visible !== false,
            inputs: item.inputs && typeof item.inputs === 'object' ? item.inputs : { ...definition.defaultInputs },
            styleOverrides: {}, status: 'running' as const, diagnostics: [], viz: null, renderSpec: null, dataRevision: null,
            runtimeId: userRuntimePreference() || DEPLOYMENT_RUNTIME_ID,
            calculatedBars: 0, truncated: false, runNonce: 0
          };
        } catch { return null; }
      }));
      const restored = restoredResults.filter((item): item is ChartIndicatorInstance => item !== null);
      if (cancelled) return;
      activeRestoreCompleteRef.current = true;
      setActive(restored);
    };
    void restore();
    return () => { cancelled = true; };
  }, [token]);

  useEffect(() => {
    if (!activeRestoreCompleteRef.current) return;
    const persisted = active.filter((item) => !item.definition.id.startsWith('preview-')).map((item) => ({
      definitionId: item.definition.id,
      inputs: item.inputs,
      visible: item.visible
    }));
    try { window.localStorage.setItem(ACTIVE_INDICATORS_STORAGE_KEY, JSON.stringify(persisted)); }
    catch { /* Storage can be disabled without preventing indicator execution. */ }
  }, [active]);

  useEffect(() => {
    onLayersChange(active.flatMap((instance) =>
      (instance.viz || instance.renderSpec) && instance.status === 'ready'
        ? [{
            id: instance.instanceId,
            visible: instance.visible,
            ...(instance.viz ? { viz: instance.viz } : {}),
            ...(instance.renderSpec ? { renderSpec: instance.renderSpec } : {}),
            data: toResinOhlcvData(bars.slice(-2000)),
            title: instance.definition.name,
            runtimeVersion: instance.renderSpec?.runtime.version ?? '0.2.2',
            dataRevision: instance.dataRevision ?? ''
          }]
        : []
    ));
  }, [active, bars, onLayersChange]);

  useEffect(() => {
    if (!activeDefinitionsRef.current.length || !bars.length) return;
    const generation = ++runGenerationRef.current;
    const timer = window.setTimeout(async () => {
      orchestrator().cancelPending();
      const calculationBars = bars.slice(-MAX_INDICATOR_BARS);
      const tail = calculationBars[calculationBars.length - 1];
      const dataRevision = `${timeframe}:${calculationBars[0]?.timestamp ?? ''}:${tail?.timestamp ?? ''}:${tail?.close ?? ''}:${calculationBars.length}`;
      const results = await Promise.all(activeDefinitionsRef.current.map(async (instance) => {
        try {
          const renderSpec = await orchestrator().runSelected({
            indicatorId: instance.instanceId,
            source: instance.definition.sourceCode,
            inputs: instance.inputs,
            bars: calculationBars,
            symbol,
            timeframe,
            sessionPolicy: timeframe === '1d' ? 'server-aligned' : 'epoch-fixed',
            dataRevision,
            maxBars: MAX_INDICATOR_BARS,
            requestId: ++runtimeRequestIdRef.current
          }, {
            instanceOverride: chartRuntimeId,
            deploymentRuntime: DEPLOYMENT_RUNTIME_ID
          });
          return { id: instance.instanceId, renderSpec };
        } catch (runError) {
          return { id: instance.instanceId, error: errorMessage(runError) };
        }
      }));
      if (runGenerationRef.current !== generation) return;
      setActive((current) => current.map((instance) => {
        const outcome = results.find((result) => result.id === instance.instanceId);
        if (!outcome) return instance;
        if ('error' in outcome) return { ...instance, status: 'failed', diagnostics: [outcome.error ?? 'Indicator execution failed'] };
        if ('renderSpec' in outcome) {
          return {
            ...instance,
            status: 'ready',
            viz: null,
            renderSpec: outcome.renderSpec ?? null,
            dataRevision,
            calculatedBars: calculationBars.length,
            truncated: bars.length > calculationBars.length,
            diagnostics: [
              ...(outcome.renderSpec?.diagnostics.warnings ?? [])
            ]
          };
        }
        return instance;
      }));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [activeRunKey, bars, chartRuntimeId, orchestrator, symbol, timeframe]);

  const activeIds = useMemo(() => new Set(active.map((item) => item.definition.id)), [active]);
  const availableLibrary = useMemo(() => library.filter((item) => !activeIds.has(item.id)), [activeIds, library]);

  const addDefinition = useCallback(async (summary: IndicatorSummary | IndicatorDefinition) => {
    if (activeIds.has(summary.id) || active.length >= MAX_ACTIVE_INDICATORS) return;
    setBusy(true);
    setAddingId(summary.id);
    setError(null);
    try {
      const definition = 'sourceCode' in summary ? summary : await getIndicator(token, summary.id, true);
      setActive((current) => [...current, {
        instanceId: crypto.randomUUID(), definition, visible: true,
        inputs: { ...definition.defaultInputs }, styleOverrides: {}, status: 'running', diagnostics: [], viz: null, renderSpec: null, dataRevision: null,
        runtimeId: chartRuntimeId,
        calculatedBars: 0, truncated: false, runNonce: 0
      }]);
      setPickerOpen(false);
      window.requestAnimationFrame(() => indicatorsButtonRef.current?.focus());
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setBusy(false);
      setAddingId(null);
    }
  }, [active.length, activeIds, chartRuntimeId, token]);

  const rememberFocus = () => {
    returnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : indicatorsButtonRef.current;
  };
  const restoreFocus = () => {
    const remembered = returnFocusRef.current;
    window.requestAnimationFrame(() => {
      const target = remembered?.isConnected ? remembered : indicatorsButtonRef.current;
      target?.focus();
    });
  };
  const openCreate = () => {
    rememberFocus();
    setPickerOpen(false);
    nameAutoFilledRef.current = true;
    const initialName = inferName(blankSource);
    setSelected(null); setName(initialName); setDescription(''); setTags(''); setSource(blankSource);
    setFileName(null); setCompileResult(null); setError(null); setDuplicateId(null);
    initialDraftRef.current = draftFingerprint({ name: initialName, description: '', tags: '', source: blankSource, fileName: null });
    setEditorOpen(true);
  };
  const closeEditor = () => {
    if (currentDraftFingerprint !== initialDraftRef.current && !window.confirm('Discard unsaved indicator changes?')) return;
    setEditorOpen(false);
    setSelected(null);
    setDuplicateId(null);
    restoreFocus();
  };
  const openEdit = async (summary: IndicatorSummary) => {
    rememberFocus();
    setBusy(true);
    try {
      const definition = await getIndicator(token, summary.id);
      nameAutoFilledRef.current = false;
      setSelected(definition); setName(definition.name); setDescription(definition.description ?? '');
      setTags(definition.tags.join(', ')); setSource(definition.sourceCode);
      const nextFileName = definition.sourceMetadata.fileName ?? null;
      setFileName(nextFileName); setCompileResult(null); setDuplicateId(null);
      initialDraftRef.current = draftFingerprint({
        name: definition.name,
        description: definition.description ?? '',
        tags: definition.tags.join(', '),
        source: definition.sourceCode,
        fileName: nextFileName
      });
      setEditorOpen(true);
    } catch (loadError) { setError(errorMessage(loadError)); } finally { setBusy(false); }
  };
  const openLibraryDetail = async (summary: IndicatorSummary) => {
    setBusy(true); setError(null);
    try { setLibraryDetail(await getIndicator(token, summary.id)); }
    catch (loadError) { setError(errorMessage(loadError)); }
    finally { setBusy(false); }
  };
  const validate = async () => {
    setBusy(true); setError(null);
    try {
      if (new TextEncoder().encode(source).byteLength > MAX_SOURCE_BYTES) {
        throw new Error('Pine source exceeds the 100 KB limit');
      }
      const result = await validationOrchestrator().compileSelected({ source, timeframe }, {
        instanceOverride: chartRuntimeId,
        deploymentRuntime: DEPLOYMENT_RUNTIME_ID
      });
      const normalizedResult: ResinCompileResult = {
        ...result,
        pineVersion: inferVersion(source),
        overlay: /(?:indicator|strategy)\s*\([^)]*overlay\s*=\s*true/i.test(source)
      };
      setCompileResult(normalizedResult);
      if (!name.trim() && normalizedResult.title) {
        nameAutoFilledRef.current = true;
        setName(normalizedResult.title);
      }
    } catch (compileError) { setError(errorMessage(compileError)); } finally { setBusy(false); }
  };
  const save = async (addAfterSave: boolean) => {
    if (!compileResult?.ok) return;
    setBusy(true); setError(null);
    const value = {
      name: name.trim() || inferName(source), description: description.trim() || null,
      tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean), sourceCode: source,
      pineVersion: inferVersion(source), defaultInputs: selected?.defaultInputs ?? {},
      validationStatus: compileResult.diagnostics.length ? 'warning' as const : 'valid' as const,
      diagnostics: compileResult.diagnostics,
      sourceMetadata: { ...(fileName ? { fileName } : {}), importedAt: selected?.sourceMetadata.importedAt ?? new Date().toISOString() }
    };
    try {
      const saved = selected
        ? await updateIndicator(token, selected.id, selected.revision, value)
        : await createIndicator(token, value);
      initialDraftRef.current = currentDraftFingerprint;
      setEditorOpen(false); setSelected(null); setDuplicateId(null); await refreshLibrary('');
      setSuccessMessage(selected ? 'Indicator updated' : 'Indicator created');
      if (addAfterSave) {
        setLibraryOpen(false);
        await addDefinition(saved);
      }
      else restoreFocus();
    } catch (saveError) {
      setDuplicateId(duplicateIndicatorId(saveError));
      setError(errorMessage(saveError));
    } finally { setBusy(false); }
  };
  const previewOnChart = () => {
    if (!compileResult?.ok || active.length >= MAX_ACTIVE_INDICATORS) return;
    const now = new Date().toISOString();
    const definition: IndicatorDefinition = {
      id: `preview-${crypto.randomUUID()}`, revision: 1, name: name.trim() || inferName(source),
      description: description.trim() || null, tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      sourceHash: 'preview', pineVersion: inferVersion(source), runtimeId: chartRuntimeId,
      validationStatus: 'valid', diagnostics: compileResult.diagnostics,
      sourceMetadata: { ...(fileName ? { fileName } : {}), importedAt: now },
      createdAt: now, updatedAt: now, lastLoadedAt: null, sourceCode: source, defaultInputs: {}
    };
    setActive((current) => [...current, {
      instanceId: crypto.randomUUID(), definition, visible: true, inputs: {}, styleOverrides: {},
      status: 'running', diagnostics: [], viz: null, renderSpec: null, dataRevision: null,
      runtimeId: chartRuntimeId, calculatedBars: 0, truncated: false, runNonce: 0
    }]);
    initialDraftRef.current = currentDraftFingerprint;
    setEditorOpen(false);
    setLibraryOpen(false);
    restoreFocus();
  };
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/\.(pine|txt)$/i.test(file.name) || file.size > MAX_SOURCE_BYTES) {
      setError('Only .pine/.txt files up to 100 KB are supported'); return;
    }
    const text = await file.text();
    nameAutoFilledRef.current = true;
    setSource(text); setName(inferName(text)); setFileName(file.name); setCompileResult(null);
  };
  const handleSourceChange = (nextSource: string) => {
    const inferredTitle = extractPineTitle(nextSource);
    setSource(nextSource);
    setCompileResult(null);
    if (nameAutoFilledRef.current || !name.trim()) {
      nameAutoFilledRef.current = true;
      setName(inferredTitle ?? '');
    }
  };
  const removeDefinition = async (summary: IndicatorSummary) => {
    const isActive = activeIds.has(summary.id);
    const prompt = isActive
      ? `Remove “${summary.name}” from the chart and delete it from the library?`
      : `Delete “${summary.name}” from the indicator library?`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    try {
      await deleteIndicator(token, summary.id);
      setActive((current) => current.filter((item) => item.definition.id !== summary.id));
      setLibraryDetail((current) => current?.id === summary.id ? null : current);
      await refreshLibrary(query);
      setSuccessMessage('Indicator deleted');
    } catch (deleteError) { setError(errorMessage(deleteError)); } finally { setBusy(false); }
  };

  const openDuplicateDefinition = async () => {
    if (!duplicateId) return;
    setBusy(true);
    try {
      const definition = await getIndicator(token, duplicateId);
      initialDraftRef.current = currentDraftFingerprint;
      setEditorOpen(false);
      setLibraryOpen(true);
      setLibraryDetail(definition);
      setDuplicateId(null);
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setBusy(false);
    }
  };

  const closeLibrary = () => {
    setLibraryOpen(false);
    setLibraryDetail(null);
    restoreFocus();
  };

  const openSettings = async (instance: ChartIndicatorInstance) => {
    rememberFocus();
    setPickerOpen(false);
    setSettingsInstanceId(instance.instanceId);
    setSettingsInputs({ ...instance.inputs });
    setSettingsInputDefinitions([]);
    setSettingsInputsLoading(true);
    setSaveInputsAsDefault(false);
    setError(null);
    try {
      let result = await validationOrchestrator().compile({ source: instance.definition.sourceCode, timeframe }, chartRuntimeId);
      if (!result.inputDefinitions?.length && chartRuntimeId !== 'pinets') {
        result = await validationOrchestrator().compile({ source: instance.definition.sourceCode, timeframe }, 'pinets');
      }
      const definitions = result.inputDefinitions ?? [];
      setSettingsInputDefinitions(definitions);
      setSettingsInputs((current) => ({
        ...Object.fromEntries(definitions.map((definition) => [definition.key, definition.defaultValue])),
        ...current
      }));
    } catch (settingsError) {
      setError(errorMessage(settingsError));
    } finally {
      setSettingsInputsLoading(false);
    }
  };

  const applySettings = async () => {
    const instance = active.find((item) => item.instanceId === settingsInstanceId);
    if (!instance) return;
    const inputs = settingsInputs;
    let definition = instance.definition;
    if (saveInputsAsDefault && !definition.id.startsWith('preview-')) {
      setBusy(true);
      try {
        definition = await updateIndicator(token, definition.id, definition.revision, {
          name: definition.name,
          description: definition.description,
          tags: definition.tags,
          sourceCode: definition.sourceCode,
          pineVersion: definition.pineVersion,
          defaultInputs: inputs,
          validationStatus: definition.validationStatus,
          diagnostics: definition.diagnostics,
          sourceMetadata: definition.sourceMetadata
        });
        setSuccessMessage('Default inputs updated');
      } catch (settingsError) {
        setError(errorMessage(settingsError)); setBusy(false); return;
      }
      setBusy(false);
    }
    setActive((current) => current.map((item) => item.instanceId === instance.instanceId
      ? { ...item, inputs, definition, status: 'running', runNonce: item.runNonce + 1 }
      : item));
    setSettingsInstanceId(null);
    restoreFocus();
  };

  const savePreview = async (instance: ChartIndicatorInstance) => {
    if (!instance.definition.id.startsWith('preview-')) return;
    setBusy(true);
    setError(null);
    const definition = instance.definition;
    try {
      const saved = await createIndicator(token, {
        name: definition.name,
        description: definition.description,
        tags: definition.tags,
        sourceCode: definition.sourceCode,
        pineVersion: definition.pineVersion,
        defaultInputs: instance.inputs,
        validationStatus: instance.diagnostics.length ? 'warning' : 'valid',
        diagnostics: instance.diagnostics,
        sourceMetadata: definition.sourceMetadata
      });
      setActive((current) => current.map((item) => item.instanceId === instance.instanceId
        ? { ...item, definition: saved }
        : item));
      await refreshLibrary('');
      setSuccessMessage('Preview saved to indicator library');
    } catch (saveError) {
      const existingId = duplicateIndicatorId(saveError);
      if (existingId) {
        try {
          const saved = await getIndicator(token, existingId);
          setActive((current) => current.map((item) => item.instanceId === instance.instanceId
            ? { ...item, definition: saved }
            : item));
          setSuccessMessage('Preview linked to the existing saved indicator');
        } catch (loadError) { setError(errorMessage(loadError)); }
      } else setError(errorMessage(saveError));
    } finally {
      setBusy(false);
    }
  };

  const handlePickerKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setPickerOpen(false);
      indicatorsButtonRef.current?.focus();
      return;
    }
    if (!availableLibrary.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActivePickerIndex((index) => event.key === 'ArrowDown'
        ? (index + 1) % availableLibrary.length
        : (index - 1 + availableLibrary.length) % availableLibrary.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const item = availableLibrary[activePickerIndex];
      if (item) void addDefinition(item);
    }
  };

  const settingsInstance = active.find((item) => item.instanceId === settingsInstanceId) ?? null;
  const changeChartRuntime = (runtimeId: string) => {
    if (runtimeId === chartRuntimeId) return;
    try { window.localStorage.setItem('ati.indicatorRuntime', runtimeId); }
    catch { /* Storage can be disabled without blocking chart runtime selection. */ }
    setChartRuntimeId(runtimeId);
    setCompileResult(null);
    setActive((current) => current.map((item) => ({
      ...item,
      runtimeId,
      status: 'running',
      diagnostics: [],
      viz: null,
      renderSpec: null,
      runNonce: item.runNonce + 1
    })));
  };
  const updateSettingsInput = (key: string, value: unknown) => {
    setSettingsInputs((current) => ({ ...current, [key]: value }));
  };

  const settingsControl = (definition: PineInputDefinition) => {
    const value = settingsInputs[definition.key] ?? definition.defaultValue;
    if (definition.type === 'bool') {
      return <label key={definition.key} className={styles.settingCheckbox} title={definition.tooltip}>
        <input type="checkbox" checked={Boolean(value)} onChange={(event) => updateSettingsInput(definition.key, event.target.checked)} />
        <span>{definition.title}</span>
      </label>;
    }
    if (definition.options?.length) {
      return <label key={definition.key} title={definition.tooltip}>{definition.title}<select value={String(value ?? '')} onChange={(event) => {
        const selectedValue = definition.options?.find((option) => String(option) === event.target.value) ?? event.target.value;
        updateSettingsInput(definition.key, selectedValue);
      }}>{definition.options.map((option) => <option key={String(option)} value={String(option)}>{String(option)}</option>)}</select></label>;
    }
    if (definition.type === 'int' || definition.type === 'float' || definition.type === 'price' || definition.type === 'time') {
      return <label key={definition.key} title={definition.tooltip}>{definition.title}<input
        type="number"
        value={typeof value === 'number' ? value : Number(value ?? 0)}
        min={definition.min}
        max={definition.max}
        step={definition.step ?? (definition.type === 'int' ? 1 : 'any')}
        onChange={(event) => updateSettingsInput(definition.key, definition.type === 'int' ? Math.trunc(event.target.valueAsNumber) : event.target.valueAsNumber)}
      /></label>;
    }
    if (definition.type === 'text_area') {
      return <label key={definition.key} title={definition.tooltip}>{definition.title}<textarea rows={3} value={String(value ?? '')} onChange={(event) => updateSettingsInput(definition.key, event.target.value)} /></label>;
    }
    return <label key={definition.key} title={definition.tooltip}>{definition.title}<input type="text" value={String(value ?? '')} onChange={(event) => updateSettingsInput(definition.key, event.target.value)} /></label>;
  };

  return (
    <>
      <div ref={controlsRef} className={styles.controls}>
        <button
          ref={indicatorsButtonRef}
          type="button"
          className={styles.indicatorsButton}
          aria-haspopup="dialog"
          aria-expanded={pickerOpen}
          aria-label={t('indicators.button')}
          title={t('indicators.button')}
          onClick={() => setPickerOpen((open) => !open)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 17.5 8.5 13l3 3L20 7.5" />
            <path d="M4 7h4M16 17h4" />
          </svg>
          {active.length + enabledBuiltinCount ? (
            <span className={styles.badge}>{active.length + enabledBuiltinCount}</span>
          ) : null}
        </button>
        {pickerOpen ? (
          <div className={styles.picker} role="dialog" aria-label={t('indicators.picker_label')}>
            <input
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls="indicator-picker-results"
              aria-activedescendant={availableLibrary[activePickerIndex] ? `indicator-option-${availableLibrary[activePickerIndex]!.id}` : undefined}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setActivePickerIndex(0); }}
              onKeyDown={handlePickerKeyDown}
              placeholder={t('indicators.search')}
              aria-label={t('indicators.search')}
            />
            <fieldset className={styles.runtimeChooser}>
              <legend>{t('indicators.chart_runtime')}</legend>
              <div role="radiogroup" aria-label={t('indicators.chart_runtime')}>
                <button type="button" role="radio" aria-checked={chartRuntimeId === 'pinets'} className={chartRuntimeId === 'pinets' ? styles.runtimeActive : ''} onClick={() => changeChartRuntime('pinets')}><strong>PineTS</strong><small>0.9.31</small></button>
                <button type="button" role="radio" aria-checked={chartRuntimeId === 'resin'} className={chartRuntimeId === 'resin' ? styles.runtimeActive : ''} onClick={() => changeChartRuntime('resin')}><strong>Resin</strong><small>0.2.2</small></button>
              </div>
              <p className={styles.hint}>{chartRuntimeId === 'pinets' ? t('indicators.pinets_hint') : t('indicators.resin_hint')}</p>
            </fieldset>
            {builtinSeries.length ? (
              <section className={styles.activeSection} aria-label="Built-in indicators">
                <h3>Built-in indicators</h3>
                {builtinIndicatorsError ? <p className={styles.error} role="status">{builtinIndicatorsError}</p> : null}
                {builtinSeries.map((series) => {
                  const id = series.id as BuiltinIndicatorId;
                  const visible = builtinVisibility[id];
                  return (
                    <div key={id} className={styles.activeRow}>
                      <span className={`${styles.dot} ${visible ? '' : styles.dotDisabled}`.trim()} />
                      <div className={styles.activeSummary}>
                        <strong>{series.title}</strong>
                        <small>Market Data · {series.placement === 'separate' ? 'separate panel' : 'price overlay'}</small>
                        {id === 'cvd' && !series.points.some((point) => typeof point.value === 'number' && Number.isFinite(point.value)) ? <small className={styles.warning}>No DOM data yet</small> : null}
                      </div>
                      <div className={styles.activeActions}>
                        <button
                          type="button"
                          aria-label={`${visible ? 'Hide' : 'Show'} ${series.title}`}
                          title={visible ? 'Hide' : 'Show'}
                          onClick={() => onToggleBuiltin(id)}
                        >
                          {visible ? '◉' : '○'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Configure ${series.title}`}
                          title="Settings"
                          onClick={() => { setBuiltinSettingsId(id); setBuiltinSettingsDraft({ ...builtinSettings[id] }); }}
                        >⚙</button>
                      </div>
                    </div>
                  );
                })}
              </section>
            ) : null}
            {active.length ? <section className={styles.activeSection} aria-label={t('indicators.on_chart')}>
              <h3>{t('indicators.on_chart')}</h3>
              {active.map((item) => <div key={item.instanceId} className={styles.activeRow}>
                <span className={`${styles.dot} ${item.status === 'failed' ? styles.dotFailed : item.status === 'running' ? styles.dotRunning : ''}`.trim()} />
                <div className={styles.activeSummary}>
                  <strong title={item.definition.name}>{item.definition.name}</strong>
                  <small>{item.runtimeId} · {item.status}{item.truncated ? ` · latest ${MAX_INDICATOR_BARS.toLocaleString()} bars` : ''}</small>
                  {item.status === 'failed' ? <small className={styles.error}>{item.diagnostics[0]}</small> : null}
                  {item.status === 'ready' && item.diagnostics.length ? <small className={styles.warning} title={item.diagnostics.join('\n')}>{t('indicators.compatibility_warnings', { count: item.diagnostics.length })}</small> : null}
                </div>
                <div className={styles.activeActions}>
                  {!item.definition.id.startsWith('preview-') ? <button type="button" className={styles.addedIconButton} disabled aria-label={`${t('indicators.added')} ${item.definition.name}`} title={t('indicators.added')}>✓</button> : null}
                  {item.definition.id.startsWith('preview-') ? <button type="button" disabled={busy} aria-label={`${t('indicators.save_preview')} ${item.definition.name}`} title={t('indicators.save_preview')} onClick={() => void savePreview(item)}>{t('indicators.save')}</button> : null}
                  <button type="button" aria-label={`${item.visible ? 'Hide' : 'Show'} ${item.definition.name}`} title={item.visible ? 'Hide' : 'Show'} onClick={() => setActive((current) => current.map((entry) => entry.instanceId === item.instanceId ? { ...entry, visible: !entry.visible } : entry))}>{item.visible ? '◉' : '○'}</button>
                  <button type="button" aria-label={`Configure inputs for ${item.definition.name}`} title={t('indicators.inputs')} onClick={() => void openSettings(item)}>⚙</button>
                  <button type="button" aria-label={`Re-run ${item.definition.name}`} title="Re-run" onClick={() => setActive((current) => current.map((entry) => entry.instanceId === item.instanceId ? { ...entry, status: 'running', runNonce: entry.runNonce + 1 } : entry))}>↻</button>
                  <button type="button" aria-label={`Remove ${item.definition.name}`} title="Remove" onClick={() => setActive((current) => current.filter((entry) => entry.instanceId !== item.instanceId))}>×</button>
                </div>
              </div>)}
            </section> : null}
            <div id="indicator-picker-results" className={styles.pickerList} role="listbox">
              {libraryLoading ? <p role="status">{t('indicators.loading')}</p> : availableLibrary.map((item, index) => {
                return <div
                  id={`indicator-option-${item.id}`}
                  key={item.id}
                  className={`${styles.pickerRow} ${index === activePickerIndex ? styles.pickerRowActive : ''}`.trim()}
                  role="option"
                  aria-selected={index === activePickerIndex}
                  onMouseEnter={() => setActivePickerIndex(index)}
                >
                  <span><strong>{item.name}</strong><small>Pine v{item.pineVersion} · {item.validationStatus}</small></span>
                  <button type="button" className={styles.addIconButton} aria-label={`${t('indicators.add')} ${item.name}`} title={t('indicators.add')} disabled={busy || active.length >= MAX_ACTIVE_INDICATORS || item.validationStatus === 'invalid'} onClick={() => void addDefinition(item)}>{addingId === item.id ? '…' : '+'}</button>
                </div>;
              })}
              {!libraryLoading && !library.length ? <p>{t('indicators.empty')}</p> : null}
            </div>
            {active.length >= MAX_ACTIVE_INDICATORS ? <p className={styles.hint}>{t('indicators.limit')}</p> : null}
            {error ? <p className={styles.error}>{error}</p> : null}
            <div className={styles.pickerFooter}>
              <button type="button" onClick={openCreate}>+ {t('indicators.import')}</button>
              <button type="button" onClick={() => { rememberFocus(); setPickerOpen(false); setLibraryOpen(true); }}>{t('indicators.manage')}</button>
            </div>
          </div>
        ) : null}
      </div>
      {libraryOpen ? <div className={styles.backdrop} role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) closeLibrary(); }}><div ref={libraryDialogRef} className={styles.libraryDialog} role="dialog" aria-modal="true" aria-label="Indicator library" onKeyDown={trapDialogFocus}>
        <header><h2>{t('indicators.library')}</h2><button type="button" aria-label="Close indicator library" onClick={closeLibrary}>×</button></header>
        <div className={styles.libraryTools}><input data-autofocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search…" /><button type="button" onClick={openCreate}>+ Import</button></div>
        {error ? <p className={styles.error}>{error}</p> : null}
        <div className={styles.libraryBody}>
          <div className={styles.libraryList}>{library.map((item) => <div key={item.id} className={`${styles.libraryRow} ${libraryDetail?.id === item.id ? styles.libraryRowSelected : ''}`.trim()}>
            <button type="button" className={styles.libraryRowSummary} onClick={() => void openLibraryDetail(item)}>
              <strong>{item.name}</strong><small>Pine v{item.pineVersion} · {item.validationStatus} · revision {item.revision}</small>
            </button>
            <div><button type="button" onClick={() => void addDefinition(item)} disabled={activeIds.has(item.id) || active.length >= MAX_ACTIVE_INDICATORS}>{t('indicators.add')}</button><button type="button" onClick={() => void openEdit(item)}>{t('indicators.edit')}</button><button type="button" onClick={() => void removeDefinition(item)}>{t('indicators.delete')}</button></div>
          </div>)}</div>
          <aside className={styles.detailPanel} aria-label="Indicator details">
            {libraryDetail ? <>
              <h3>{libraryDetail.name}</h3>
              <dl>
                <div><dt>Runtime</dt><dd>{libraryDetail.runtimeId} · Pine v{libraryDetail.pineVersion}</dd></div>
                <div><dt>Revision</dt><dd>{libraryDetail.revision}</dd></div>
                <div><dt>Validation</dt><dd>{libraryDetail.validationStatus}</dd></div>
                <div><dt>Updated</dt><dd>{new Date(libraryDetail.updatedAt).toLocaleString()}</dd></div>
                <div><dt>Default inputs</dt><dd><code>{JSON.stringify(libraryDetail.defaultInputs)}</code></dd></div>
              </dl>
              {libraryDetail.description ? <p>{libraryDetail.description}</p> : null}
              {libraryDetail.diagnostics.length ? <pre className={styles.diagnostics}>{libraryDetail.diagnostics.join('\n')}</pre> : <p className={styles.valid}>No validation errors</p>}
              <label>{t('indicators.source_preview')}<textarea className={styles.sourcePreview} readOnly value={libraryDetail.sourceCode} /></label>
              <div className={styles.detailActions}><button type="button" onClick={() => void openEdit(libraryDetail)}>Edit source</button></div>
            </> : <p>Select an indicator to view metadata, compatibility and source.</p>}
          </aside>
        </div>
      </div></div> : null}
      {editorOpen ? <div className={styles.backdrop} role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }}><div ref={editorDialogRef} className={styles.editorDialog} role="dialog" aria-modal="true" aria-label={selected ? 'Edit indicator' : 'Import indicator'} onKeyDown={trapDialogFocus}>
        <header><h2>{selected ? t('indicators.edit') : t('indicators.import')}</h2><button type="button" aria-label="Close indicator editor" onClick={closeEditor}>×</button></header>
        <label>{t('indicators.name')}<input data-autofocus value={name} onChange={(event) => { nameAutoFilledRef.current = false; setName(event.target.value); }} /></label>
        <label>{t('indicators.description')}<textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={2} /></label>
        <label>{t('indicators.tags')}<input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="trend, overlay" /></label>
        <div className={styles.uploadRow}><label className={styles.fileButton}>{t('indicators.upload')}<input type="file" accept=".pine,.txt,text/plain" onChange={(event) => void handleFile(event)} /></label>{fileName ? <span>{fileName}</span> : null}</div>
        <label>{t('indicators.source')}<textarea className={styles.code} value={source} onChange={(event) => handleSourceChange(event.target.value)} spellCheck={false} /></label>
        {/(?:^|\s)strategy\s*\(/m.test(source) ? <p className={styles.warning}>Strategy scripts are display-only. Backtesting and order execution are not supported.</p> : null}
        {compileResult ? <div className={compileResult.ok ? styles.valid : styles.error}>{compileResult.ok ? `Valid · ${chartRuntimeId} ${compileResult.runtimeVersion} · Pine v${compileResult.pineVersion}` : compileResult.diagnostics.join('\n')}</div> : null}
        {error ? <p className={styles.error}>{error}</p> : null}
        {duplicateId ? <button type="button" onClick={() => void openDuplicateDefinition()}>Open existing indicator</button> : null}
        <footer><button type="button" onClick={closeEditor}>{t('common.cancel')}</button><button type="button" disabled={busy} onClick={() => void validate()}>{t('indicators.validate')}</button><button type="button" disabled={busy || !compileResult?.ok || active.length >= MAX_ACTIVE_INDICATORS} onClick={previewOnChart}>{t('indicators.preview')}</button><button type="button" disabled={busy || !compileResult?.ok} onClick={() => void save(false)}>{t('indicators.save')}</button><button type="button" disabled={busy || !compileResult?.ok || active.length >= MAX_ACTIVE_INDICATORS} onClick={() => void save(true)}>{t('indicators.save_add')}</button></footer>
      </div></div> : null}
      {settingsInstance ? <div className={styles.backdrop} role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) { setSettingsInstanceId(null); restoreFocus(); } }}><div ref={settingsDialogRef} className={styles.settingsDialog} role="dialog" aria-modal="true" aria-label={`Settings for ${settingsInstance.definition.name}`} onKeyDown={trapDialogFocus}>
        <header><h2>{settingsInstance.definition.name} settings</h2><button type="button" aria-label="Close indicator settings" onClick={() => { setSettingsInstanceId(null); restoreFocus(); }}>×</button></header>
        <section className={styles.settingsFields} aria-label={t('indicators.inputs')}>
          <h3>{t('indicators.inputs')}</h3>
          {settingsInputsLoading ? <p role="status">{t('indicators.loading_settings')}</p> : settingsInputDefinitions.length ? settingsInputDefinitions.map(settingsControl) : <p className={styles.hint}>{t('indicators.no_inputs')}</p>}
        </section>
        {!settingsInstance.definition.id.startsWith('preview-') ? <label className={styles.checkboxLabel}><input type="checkbox" checked={saveInputsAsDefault} onChange={(event) => setSaveInputsAsDefault(event.target.checked)} /> Save these inputs as the definition default</label> : null}
        {settingsInstance.diagnostics.length ? <pre className={styles.diagnostics}>{settingsInstance.diagnostics.join('\n')}</pre> : null}
        {error ? <p className={styles.error}>{error}</p> : null}
        <footer><button type="button" onClick={() => { setSettingsInstanceId(null); restoreFocus(); }}>{t('common.cancel')}</button><button type="button" disabled={busy} onClick={() => void applySettings()}>{t('indicators.apply')}</button></footer>
      </div></div> : null}
      {builtinSettingsId ? <div className={styles.backdrop} role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) setBuiltinSettingsId(null); }}><div className={styles.settingsDialog} role="dialog" aria-modal="true" aria-label={`Settings for ${builtinSettingsId}`} onKeyDown={trapDialogFocus}>
        <header><h2>{builtinSeries.find((item) => item.id === builtinSettingsId)?.title ?? builtinSettingsId} settings</h2><button type="button" aria-label="Close built-in indicator settings" onClick={() => setBuiltinSettingsId(null)}>×</button></header>
        <label>Display title<input data-autofocus type="text" value={builtinSettingsDraft.title ?? ''} placeholder={builtinSeries.find((item) => item.id === builtinSettingsId)?.title} onChange={(event) => setBuiltinSettingsDraft((current) => ({ ...current, title: event.target.value }))} /></label>
        <label>Line color<input type="color" value={builtinSettingsDraft.color ?? builtinSeries.find((item) => item.id === builtinSettingsId)?.color ?? '#2563eb'} onChange={(event) => setBuiltinSettingsDraft((current) => ({ ...current, color: event.target.value }))} /></label>
        <label>Line width<input type="number" min={1} max={4} step={1} value={builtinSettingsDraft.lineWidth ?? 2} onChange={(event) => setBuiltinSettingsDraft((current) => ({ ...current, lineWidth: Math.min(4, Math.max(1, event.target.valueAsNumber || 2)) }))} /></label>
        <footer><button type="button" onClick={() => setBuiltinSettingsId(null)}>Cancel</button><button type="button" onClick={() => { onSaveBuiltinSettings(builtinSettingsId, builtinSettingsDraft); setBuiltinSettingsId(null); }}>Save</button></footer>
      </div></div> : null}
      {successMessage ? <div className={styles.toast} role="status" aria-live="polite">{successMessage}</div> : null}
    </>
  );
}
