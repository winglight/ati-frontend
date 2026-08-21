import type { PineRuntimeAdapter } from './PineRuntimeAdapter';

export class PineRuntimeRegistry {
  private readonly adapters = new Map<string, PineRuntimeAdapter>();
  constructor(private readonly defaultRuntimeId = 'pinets') {}
  register(adapter: PineRuntimeAdapter): void { this.adapters.set(adapter.id, adapter); }
  select(options: {
    instanceOverride?: string | null;
    userPreference?: string | null;
    deploymentRuntime?: string | null;
  }): PineRuntimeAdapter {
    return this.resolve(
      options.instanceOverride || options.userPreference || options.deploymentRuntime || this.defaultRuntimeId
    );
  }
  resolve(runtimeId?: string | null): PineRuntimeAdapter {
    const adapter = this.adapters.get(runtimeId || this.defaultRuntimeId);
    if (!adapter) throw new Error(`Indicator runtime is unavailable: ${runtimeId || this.defaultRuntimeId}`);
    return adapter;
  }
  cancelPending(): void { for (const adapter of this.adapters.values()) adapter.cancelPending?.(); }
  dispose(): void { for (const adapter of this.adapters.values()) adapter.dispose(); this.adapters.clear(); }
}
