import type { MarketBar } from '@features/dashboard/types';
import type { IndicatorRenderSpec } from '../render-spec/types';

export interface PineRuntimeCapabilities {
  languageVersions: string[];
  plotStyles: string[];
  markers: string[];
  drawings: string[];
  requestSecurity: 'unsupported' | 'partial' | 'supported';
  openBarSemantics: string;
  strategySupport: 'unsupported' | 'display-only' | 'supported';
  supportsStrategy: boolean;
  knownLimitations: string[];
  license: string;
  availability: 'production' | 'development' | 'unavailable';
}

export interface CompileIndicatorRequest { source: string; timeframe: string }
export interface PineInputDefinition {
  key: string;
  type: 'int' | 'float' | 'bool' | 'string' | 'source' | 'color' | 'enum' | 'price' | 'time' | 'session' | 'symbol' | 'timeframe' | 'text_area';
  title: string;
  defaultValue: unknown;
  options?: unknown[];
  min?: number;
  max?: number;
  step?: number;
  tooltip?: string;
  group?: string;
}
export interface CompileIndicatorResult {
  ok: boolean;
  diagnostics: string[];
  title: string | null;
  runtimeVersion: string;
  inputDefinitions?: PineInputDefinition[];
}
export interface RunIndicatorRequest {
  indicatorId: string;
  source: string;
  inputs: Record<string, unknown>;
  bars: MarketBar[];
  symbol: string;
  timeframe: string;
  sessionPolicy: 'server-aligned' | 'epoch-fixed';
  dataRevision: string;
  maxBars: number;
  requestId: number;
}

export interface PineRuntimeAdapter {
  readonly id: string;
  readonly version: string;
  capabilities(): PineRuntimeCapabilities;
  compile(request: CompileIndicatorRequest): Promise<CompileIndicatorResult>;
  run(request: RunIndicatorRequest): Promise<IndicatorRenderSpec>;
  cancelPending?(): void;
  dispose(): void;
}
