import type { CompileIndicatorRequest, PineRuntimeAdapter, PineRuntimeCapabilities, RunIndicatorRequest } from '../../runtime/PineRuntimeAdapter';
import { PineTsWorkerClient } from '../../pinets/pinetsWorkerClient';
import { toPineTsBars, toPineTsTimeframe } from '../../pinets/toPineTsBars';
import { pineTsToIndicatorRenderSpec } from './pineTsToIndicatorRenderSpec';

export class PineTsRuntimeAdapter implements PineRuntimeAdapter {
  readonly id = 'pinets';
  readonly version = '0.9.31';
  private readonly client = new PineTsWorkerClient();

  capabilities(): PineRuntimeCapabilities {
    return {
      languageVersions: ['5', '6'],
      plotStyles: ['line', 'stepline', 'histogram', 'columns', 'area'],
      markers: ['plotshape', 'plotchar', 'plotarrow'],
      drawings: ['plotcandle', 'plotbar', 'hline'],
      requestSecurity: 'supported',
      openBarSemantics: 'debounced full recalculation',
      strategySupport: 'display-only',
      supportsStrategy: false,
      knownLimitations: ['Pine library import', 'chart drawing objects in the ATI renderer'],
      license: 'AGPL-3.0-only or commercial',
      availability: 'development'
    };
  }

  async compile(request: CompileIndicatorRequest) {
    const result = await this.client.compile(request.source, toPineTsTimeframe(request.timeframe));
    return { ok: result.ok, diagnostics: result.diagnostics, title: result.title, runtimeVersion: result.runtimeVersion, inputDefinitions: result.inputDefinitions ?? [] };
  }

  async run(request: RunIndicatorRequest) {
    const bars = request.bars.slice(-request.maxBars);
    const result = await this.client.run({
      source: request.source,
      timeframe: toPineTsTimeframe(request.timeframe),
      symbol: request.symbol,
      dataRevision: request.dataRevision,
      bars: toPineTsBars(bars, request.timeframe),
      inputs: request.inputs
    });
    if (!result.ok || !result.output) throw new Error(result.diagnostics.join('\n') || 'PineTS execution failed');
    return pineTsToIndicatorRenderSpec({ indicatorId: request.indicatorId, runtimeVersion: result.runtimeVersion, dataRevision: request.dataRevision, output: result.output });
  }

  cancelPending(): void { this.client.cancelPending(); }
  dispose(): void { this.client.dispose(); }
}
