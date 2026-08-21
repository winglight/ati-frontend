import type { IndicatorRenderSpec } from '../render-spec/types';
import type {
  CompileIndicatorRequest,
  CompileIndicatorResult,
  PineRuntimeAdapter,
  PineRuntimeCapabilities,
  RunIndicatorRequest
} from './PineRuntimeAdapter';
import { IndicatorOrchestrator } from './IndicatorOrchestrator';
import { PineRuntimeRegistry } from './PineRuntimeRegistry';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

const spec = (runtimeId: string, indicatorId: string): IndicatorRenderSpec => ({
  schemaVersion: 1,
  indicatorId,
  runtime: { id: runtimeId, version: 'test' },
  title: indicatorId,
  overlay: true,
  dataRevision: 'r1',
  panes: [{ id: 'main', index: 0, title: 'Price' }],
  plots: [], candles: [], horizontalLines: [], markers: [], drawingLines: [], drawingBoxes: [], drawingLabels: [], tables: [], barColors: [],
  diagnostics: { warnings: [], unsupported: [] }
});

class FakeAdapter implements PineRuntimeAdapter {
  readonly version = 'test';
  constructor(readonly id: string, private readonly runImpl?: (request: RunIndicatorRequest) => Promise<IndicatorRenderSpec>) {}
  capabilities(): PineRuntimeCapabilities {
    return {
      languageVersions: ['6'], plotStyles: [], markers: [], drawings: [], requestSecurity: 'unsupported',
      openBarSemantics: 'test', strategySupport: 'unsupported', supportsStrategy: false,
      knownLimitations: [], license: 'test', availability: 'development'
    };
  }
  async compile(_request: CompileIndicatorRequest): Promise<CompileIndicatorResult> {
    return { ok: true, diagnostics: [], title: this.id, runtimeVersion: this.version };
  }
  async run(request: RunIndicatorRequest): Promise<IndicatorRenderSpec> {
    return this.runImpl ? this.runImpl(request) : spec(this.id, request.indicatorId);
  }
  dispose(): void {}
}

const registry = new PineRuntimeRegistry('fallback');
registry.register(new FakeAdapter('fallback'));
registry.register(new FakeAdapter('deployment'));
registry.register(new FakeAdapter('preferred'));
registry.register(new FakeAdapter('override'));
assert(registry.select({ deploymentRuntime: 'deployment' }).id === 'deployment', 'deployment runtime should override fallback');
assert(registry.select({ userPreference: 'preferred', deploymentRuntime: 'deployment' }).id === 'preferred', 'user preference should override deployment');
assert(registry.select({ instanceOverride: 'override', userPreference: 'preferred' }).id === 'override', 'instance override should have highest priority');

const first = deferred<IndicatorRenderSpec>();
const staleRegistry = new PineRuntimeRegistry('slow');
staleRegistry.register(new FakeAdapter('slow', async (request) => request.requestId === 1 ? first.promise : spec('slow', request.indicatorId)));
const orchestrator = new IndicatorOrchestrator(staleRegistry);
const baseRequest: RunIndicatorRequest = {
  indicatorId: 'ema', source: 'plot(close)', inputs: {}, bars: [], symbol: 'ES', timeframe: '5m',
  sessionPolicy: 'epoch-fixed', dataRevision: 'r1', maxBars: 2_000, requestId: 1
};
const stale = orchestrator.run(baseRequest);
const latest = await orchestrator.run({ ...baseRequest, requestId: 2 });
first.resolve(spec('slow', 'ema'));
assert(latest.runtime.id === 'slow', 'latest request should resolve normally');
let staleRejected = false;
try { await stale; } catch (error) { staleRejected = error instanceof Error && error.message === 'stale_indicator_result'; }
assert(staleRejected, 'an older result for the same indicator should be rejected');

console.log('indicator runtime registry and stale-result tests passed');
