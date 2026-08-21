import type { ResinViz } from '@nullarch/resin-lightweight-charts';
import type { IndicatorRenderSpec } from './render-spec/types';
import type { PineInputDefinition } from './runtime/PineRuntimeAdapter';

export type IndicatorValidationStatus = 'valid' | 'warning' | 'invalid' | 'pending';
export type PineVersion = '5' | '6' | 'unknown';

export interface IndicatorSummary {
  id: string;
  revision: number;
  name: string;
  description: string | null;
  tags: string[];
  sourceHash: string;
  pineVersion: PineVersion;
  runtimeId: string;
  validationStatus: IndicatorValidationStatus;
  diagnostics: string[];
  sourceMetadata: { fileName?: string; importedAt?: string };
  createdAt: string;
  updatedAt: string;
  lastLoadedAt: string | null;
}

export interface IndicatorDefinition extends IndicatorSummary {
  sourceCode: string;
  defaultInputs: Record<string, unknown>;
}

export interface IndicatorWriteInput {
  name: string;
  description?: string | null;
  tags?: string[];
  sourceCode: string;
  pineVersion?: PineVersion;
  defaultInputs?: Record<string, unknown>;
  validationStatus?: IndicatorValidationStatus;
  diagnostics?: string[];
  sourceMetadata?: { fileName?: string; importedAt?: string };
}

export interface ChartIndicatorInstance {
  instanceId: string;
  definition: IndicatorDefinition;
  visible: boolean;
  inputs: Record<string, unknown>;
  styleOverrides: Record<string, unknown>;
  status: 'compiling' | 'running' | 'ready' | 'failed';
  diagnostics: string[];
  viz: ResinViz | null;
  renderSpec: IndicatorRenderSpec | null;
  dataRevision: string | null;
  runtimeId: string;
  calculatedBars: number;
  truncated: boolean;
  runNonce: number;
}

export interface ResinCompileResult {
  ok: boolean;
  runtimeVersion: string;
  title: string | null;
  pineVersion: PineVersion;
  overlay: boolean;
  diagnostics: string[];
  inputDefinitions?: PineInputDefinition[];
}

export interface ResinRunResult extends ResinCompileResult {
  requestId: number;
  dataRevision: string;
  viz: ResinViz | null;
  calculatedBars: number;
  truncated: boolean;
}
