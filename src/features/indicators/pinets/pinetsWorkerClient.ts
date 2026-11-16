import type { PineTsMarketBar, PineTsWorkerResult } from './types';

const DEFAULT_TIMEOUT_MS = 4_000;

interface PendingRequest {
  worker: Worker;
  timeout: number;
  onMessage: (event: MessageEvent<PineTsWorkerResult>) => void;
  reject: (error: Error) => void;
}

export class PineTsWorkerClient {
  private worker: Worker | null = null;
  private requestId = 0;
  private readonly pending = new Map<number, PendingRequest>();

  private ensureWorker(): Worker {
    if (!this.worker) this.worker = new Worker(new URL('./pinets.worker.ts', import.meta.url), { type: 'module' });
    return this.worker;
  }

  private finish(requestId: number): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    window.clearTimeout(pending.timeout);
    pending.worker.removeEventListener('message', pending.onMessage);
    this.pending.delete(requestId);
  }

  private request(payload: Omit<Record<string, unknown>, 'requestId'>): Promise<PineTsWorkerResult> {
    const worker = this.ensureWorker();
    const requestId = ++this.requestId;
    return new Promise((resolve, reject) => {
      const onMessage = (event: MessageEvent<PineTsWorkerResult>) => {
        if (event.data.requestId !== requestId) return;
        this.finish(requestId);
        resolve(event.data);
      };
      const timeout = window.setTimeout(() => this.dispose(new Error('PineTS execution timed out')), DEFAULT_TIMEOUT_MS);
      this.pending.set(requestId, { worker, timeout, onMessage, reject });
      worker.addEventListener('message', onMessage);
      worker.postMessage({ ...payload, requestId });
    });
  }

  compile(source: string, timeframe: string): Promise<PineTsWorkerResult> {
    return this.request({ kind: 'compile', source, timeframe });
  }

  run(args: {
    source: string;
    timeframe: string;
    symbol: string;
    dataRevision: string;
    bars: PineTsMarketBar[];
    inputs: Record<string, unknown>;
  }): Promise<PineTsWorkerResult> {
    return this.request({ kind: 'run', ...args });
  }

  cancelPending(): void {
    // Completed calculations leave a reusable worker. Only in-flight work
    // requires termination; ordinary bar refreshes must not recreate it.
    if (!this.pending.size) return;
    this.dispose(new Error('Indicator request superseded'));
  }

  dispose(reason = new Error('Indicator worker disposed')): void {
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const request of pending) {
      window.clearTimeout(request.timeout);
      request.worker.removeEventListener('message', request.onMessage);
      request.reject(reason);
    }
    this.worker?.terminate();
    this.worker = null;
  }
}
