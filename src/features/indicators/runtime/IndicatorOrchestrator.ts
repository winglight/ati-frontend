import type { CompileIndicatorRequest, RunIndicatorRequest } from './PineRuntimeAdapter';
import { PineRuntimeRegistry } from './PineRuntimeRegistry';

export interface RuntimeSelection {
  instanceOverride?: string | null;
  userPreference?: string | null;
  deploymentRuntime?: string | null;
}

export class IndicatorOrchestrator {
  private readonly latestRequestByIndicator = new Map<string, number>();
  constructor(private readonly registry: PineRuntimeRegistry) {}
  compile(request: CompileIndicatorRequest, runtimeId?: string) { return this.registry.resolve(runtimeId).compile(request); }
  compileSelected(request: CompileIndicatorRequest, selection: RuntimeSelection) {
    return this.registry.select(selection).compile(request);
  }
  async run(request: RunIndicatorRequest, runtimeId?: string) {
    this.latestRequestByIndicator.set(request.indicatorId, request.requestId);
    const result = await this.registry.resolve(runtimeId).run(request);
    if (request.requestId !== this.latestRequestByIndicator.get(request.indicatorId)) {
      throw new Error('stale_indicator_result');
    }
    return result;
  }
  async runSelected(request: RunIndicatorRequest, selection: RuntimeSelection) {
    this.latestRequestByIndicator.set(request.indicatorId, request.requestId);
    const result = await this.registry.select(selection).run(request);
    if (request.requestId !== this.latestRequestByIndicator.get(request.indicatorId)) {
      throw new Error('stale_indicator_result');
    }
    return result;
  }
  cancelPending(): void { this.registry.cancelPending(); }
  dispose(): void { this.registry.dispose(); }
}
