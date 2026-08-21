import type { PineRuntimeAdapter, PineRuntimeCapabilities, CompileIndicatorRequest, RunIndicatorRequest } from '../../runtime/PineRuntimeAdapter';
import { ResinWorkerClient } from '../../resin/resinWorkerClient';
import { toResinOhlcvData } from '../../resin/toResinOhlcvData';
import { resinToIndicatorRenderSpec } from './resinToIndicatorRenderSpec';

export class ResinRuntimeAdapter implements PineRuntimeAdapter {
  readonly id = 'resin';
  readonly version = '0.2.2';
  private readonly client = new ResinWorkerClient();
  capabilities(): PineRuntimeCapabilities {
    return {
      languageVersions: ['5', '6'],
      plotStyles: ['line', 'stepline', 'histogram', 'columns', 'area'],
      markers: ['plotshape', 'plotchar', 'plotarrow'],
      drawings: ['plotcandle', 'plotbar', 'hline'],
      requestSecurity: 'partial',
      openBarSemantics: 'debounced full recalculation',
      strategySupport: 'display-only',
      supportsStrategy: false,
      knownLimitations: ['bgcolor', 'fill', 'label/line/box/table drawings'],
      license: 'Apache-2.0',
      availability: 'production'
    };
  }
  async compile(request: CompileIndicatorRequest) {
    const result = await this.client.compile(request.source, request.timeframe);
    return { ok: result.ok, diagnostics: result.diagnostics, title: result.title, runtimeVersion: result.runtimeVersion };
  }
  async run(request: RunIndicatorRequest) {
    const bars = request.bars.slice(-request.maxBars);
    const data = toResinOhlcvData(bars);
    const result = await this.client.run({ source: request.source, timeframe: request.timeframe, dataRevision: request.dataRevision, data, inputs: request.inputs });
    if (!result.ok || !result.viz) throw new Error(result.diagnostics.join('\n') || 'Resin execution failed');
    return resinToIndicatorRenderSpec({ indicatorId: request.indicatorId, title: result.title ?? request.indicatorId, runtimeVersion: result.runtimeVersion, dataRevision: request.dataRevision, viz: result.viz, bars: data });
  }
  cancelPending(): void { this.client.cancelPending(); }
  dispose(): void { this.client.dispose(); }
}
