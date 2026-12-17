export interface PineTsMarketBar {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  openTime: number;
  closeTime: number;
}

export interface PineTsPlotPoint {
  title?: string;
  time: number;
  value: unknown;
  options?: Record<string, unknown>;
}

export interface PineTsPlotOutput {
  title?: string;
  data: PineTsPlotPoint[];
  options?: Record<string, unknown>;
}

export interface PineTsRunOutput {
  title: string | null;
  numericInputs?: number[];
  overlay: boolean;
  plots: Record<string, PineTsPlotOutput>;
  warnings: string[];
  times: number[];
}

export interface PineTsWorkerResult {
  requestId: number;
  ok: boolean;
  runtimeVersion: string;
  title: string | null;
  overlay: boolean;
  diagnostics: string[];
  inputDefinitions?: import('../runtime/PineRuntimeAdapter').PineInputDefinition[];
  output?: PineTsRunOutput;
  dataRevision?: string;
}
