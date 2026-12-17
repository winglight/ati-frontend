/// <reference lib="webworker" />
import { Indicator, PineTS } from 'pinets';
import { extractPineLibraryImports, extractPineTitle } from '../pineSourceMetadata';
import type { PineTsMarketBar, PineTsPlotOutput, PineTsWorkerResult } from './types';
import type { PineInputDefinition } from '../runtime/PineRuntimeAdapter';

const PINETS_VERSION = '0.9.31';
const MAX_SOURCE_BYTES = 100 * 1024;
const MAX_SERIES = 64;
const MAX_POINTS = 200_000;

const diagnosticFor = (source: string, error: unknown): string => {
  const imports = extractPineLibraryImports(source);
  if (imports.length) {
    return `PineTS ${PINETS_VERSION} cannot resolve Pine library imports (${imports.join(', ')}). Provide expanded dependency source or select a runtime with a library resolver.`;
  }
  return error instanceof Error ? error.message : String(error);
};

interface WorkerRequest {
  requestId: number;
  kind: 'compile' | 'run';
  source: string;
  timeframe: string;
  symbol?: string;
  dataRevision?: string;
  bars?: PineTsMarketBar[];
  inputs?: Record<string, unknown>;
}

const serializablePlots = (plots: unknown): Record<string, PineTsPlotOutput> => {
  if (!plots || typeof plots !== 'object') return {};
  return Object.fromEntries(Object.entries(plots as Record<string, unknown>).flatMap(([key, raw]) => {
    if (!raw || typeof raw !== 'object') return [];
    const plot = raw as { title?: unknown; data?: unknown; options?: unknown };
    if (!Array.isArray(plot.data)) return [];
    return [[key, {
      ...(typeof plot.title === 'string' ? { title: plot.title } : {}),
      data: plot.data,
      ...(plot.options && typeof plot.options === 'object' ? { options: plot.options as Record<string, unknown> } : {})
    } satisfies PineTsPlotOutput]];
  }));
};

const inputDefinitionsFor = (indicator: Indicator): PineInputDefinition[] => indicator.getInputsMeta().map((input, index) => ({
  key: input.title || input.varId || `input-${index}`,
  type: input.type,
  title: input.title || input.varId || `Input ${index + 1}`,
  defaultValue: input.defval,
  ...(input.options?.length ? { options: input.options } : {}),
  ...(typeof input.minval === 'number' ? { min: input.minval } : {}),
  ...(typeof input.maxval === 'number' ? { max: input.maxval } : {}),
  ...(typeof input.step === 'number' ? { step: input.step } : {}),
  ...(input.tooltip ? { tooltip: input.tooltip } : {}),
  ...(input.group ? { group: input.group } : {})
}));

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  const base = {
    requestId: request.requestId,
    runtimeVersion: PINETS_VERSION,
    title: extractPineTitle(request.source),
    overlay: /(?:indicator|strategy)\s*\([^)]*overlay\s*=\s*true/i.test(request.source)
  };
  try {
    if (new TextEncoder().encode(request.source).byteLength > MAX_SOURCE_BYTES) {
      throw new Error('Pine source exceeds the 100 KB limit');
    }
    const indicator = new Indicator(request.source, request.inputs ?? {});
    indicator.prepare();
    const inputDefinitions = inputDefinitionsFor(indicator);
    if (request.kind === 'compile') {
      self.postMessage({ ...base, ok: true, diagnostics: [], inputDefinitions } satisfies PineTsWorkerResult);
      return;
    }
    if (!request.bars?.length || !request.dataRevision) throw new Error('Indicator run data is missing');
    const pine = new PineTS(request.bars, request.symbol ?? 'ATI', request.timeframe, request.bars.length);
    const context = await pine.run(indicator);
    const overrides = indicator.getRuntimeInputs();
    const numericInputs = indicator.getInputsMeta().flatMap(({ type, varId, title, defval }) => {
      if (type !== 'int' && type !== 'float' && type !== 'price') return [];
      const override = varId ? overrides[varId] : undefined;
      const titledOverride = title ? overrides[title] : undefined;
      const value = override !== undefined ? override : titledOverride !== undefined ? titledOverride : defval;
      return typeof value === 'number' && Number.isFinite(value) ? [value] : [];
    });
    const plots = serializablePlots(context.plots);
    const publicPlots = Object.entries(plots).filter(([key]) => !key.startsWith('__'));
    const pointCount = publicPlots.reduce((count, [, plot]) => count + plot.data.length, 0);
    if (publicPlots.length > MAX_SERIES) throw new Error(`Indicator output exceeds ${MAX_SERIES} series`);
    if (pointCount > MAX_POINTS) throw new Error(`Indicator output exceeds ${MAX_POINTS} points`);
    const output = {
      title: typeof context.indicator?.title === 'string' ? context.indicator.title : base.title,
      numericInputs,
      overlay: Boolean(context.indicator?.overlay),
      plots,
      warnings: Array.isArray(context.warnings) ? context.warnings.map((warning: unknown) =>
        typeof warning === 'object' && warning && 'message' in warning
          ? String((warning as { message: unknown }).message)
          : String(warning)
      ) : [],
      times: request.bars.map((bar) => Math.floor(bar.openTime / 1000))
    };
    self.postMessage({ ...base, ok: true, title: output.title, overlay: output.overlay, diagnostics: output.warnings, inputDefinitions, output, dataRevision: request.dataRevision } satisfies PineTsWorkerResult);
  } catch (error) {
    self.postMessage({ ...base, ok: false, diagnostics: [diagnosticFor(request.source, error)] } satisfies PineTsWorkerResult);
  }
};

export {};
