/// <reference lib="webworker" />
import { run, transpile, VERSION } from '@nullarch/resin';
import type { ResinOhlcvData } from './toResinOhlcvData';
import { extractPineTitle, extractPineVersion, unsupportedPineImportsDiagnostic } from '../pineSourceMetadata';

interface WorkerRequest {
  requestId: number;
  kind: 'compile' | 'run';
  source: string;
  timeframe: string;
  dataRevision?: string;
  data?: ResinOhlcvData;
  inputs?: Record<string, unknown>;
}

const MAX_SOURCE_BYTES = 100 * 1024;
const MAX_SERIES = 64;
const MAX_MARKERS = 10_000;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  try {
    if (new TextEncoder().encode(request.source).byteLength > MAX_SOURCE_BYTES) {
      throw new Error('Pine source exceeds the 100 KB limit');
    }
    const importDiagnostic = unsupportedPineImportsDiagnostic(request.source, VERSION);
    if (importDiagnostic) {
      self.postMessage({ requestId: request.requestId, ok: false, runtimeVersion: VERSION, title: extractPineTitle(request.source), pineVersion: extractPineVersion(request.source), overlay: false, diagnostics: [importDiagnostic] });
      return;
    }
    const compiled = transpile(request.source, { chartTf: request.timeframe });
    if (!compiled.ok) {
      self.postMessage({ requestId: request.requestId, ok: false, runtimeVersion: VERSION, title: extractPineTitle(request.source), pineVersion: extractPineVersion(request.source), overlay: false, diagnostics: compiled.errors });
      return;
    }
    const base = { requestId: request.requestId, ok: true, runtimeVersion: VERSION, title: extractPineTitle(request.source), pineVersion: extractPineVersion(request.source), overlay: Boolean(compiled.viz?.overlay), diagnostics: [] as string[] };
    if (request.kind === 'compile') {
      self.postMessage(base);
      return;
    }
    if (!request.data || !request.dataRevision) throw new Error('Indicator run data is missing');
    const result = run(compiled, request.data, { inputs: request.inputs ?? {} });
    const seriesCount = result.viz.plots.length + result.viz.candles.length + result.viz.plotbars.length;
    const markerCount = result.viz.shapes.reduce((count, item) => count + item.condition.length, 0) +
      result.viz.chars.reduce((count, item) => count + item.condition.length, 0) +
      result.viz.arrows.reduce((count, item) => count + item.values.length, 0);
    if (seriesCount > MAX_SERIES) throw new Error(`Indicator output exceeds ${MAX_SERIES} series`);
    if (markerCount > MAX_MARKERS) throw new Error(`Indicator output exceeds ${MAX_MARKERS} marker points`);
    self.postMessage({ ...base, dataRevision: request.dataRevision, viz: result.viz, calculatedBars: request.data.close.length, truncated: false });
  } catch (error) {
    self.postMessage({ requestId: request.requestId, ok: false, runtimeVersion: VERSION, title: extractPineTitle(request.source), pineVersion: extractPineVersion(request.source), overlay: false, diagnostics: [error instanceof Error ? error.message : String(error)] });
  }
};

export {};
