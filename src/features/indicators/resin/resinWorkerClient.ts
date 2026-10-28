import type { ResinCompileResult, ResinRunResult } from '../types';
import type { ResinOhlcvData } from './toResinOhlcvData';

const DEFAULT_TIMEOUT_MS = 2_000;

interface PendingRequest {
  worker: Worker;
  timeout: number;
  onMessage: (event: MessageEvent<unknown>) => void;
  reject: (error: Error) => void;
}

export class ResinWorkerClient {
  private worker: Worker | null = null;
  private requestId = 0;
  private readonly pending = new Map<number, PendingRequest>();

  private ensureWorker(): Worker {
    if (!this.worker) this.worker = new Worker(new URL('./resin.worker.ts', import.meta.url), { type: 'module' });
    return this.worker;
  }

  private finish(requestId: number): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    window.clearTimeout(pending.timeout);
    pending.worker.removeEventListener('message', pending.onMessage);
    this.pending.delete(requestId);
  }

  private request<T>(payload: Record<string, unknown>, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    const worker = this.ensureWorker();
    const requestId = ++this.requestId;
    return new Promise((resolve, reject) => {
      const onMessage = (event: MessageEvent<unknown>) => {
        const data = event.data as T & { requestId: number };
        if (data.requestId !== requestId) return;
        this.finish(requestId);
        resolve(data);
      };
      const timeout = window.setTimeout(() => {
        // Resin executes synchronously inside its worker. A timeout therefore
        // requires terminating and lazily recreating the worker.
        this.dispose(new Error('Indicator execution timed out'));
      }, timeoutMs);
      this.pending.set(requestId, { worker, timeout, onMessage, reject });
      worker.addEventListener('message', onMessage);
      worker.postMessage({ ...payload, requestId });
    });
  }

  compile(source: string, timeframe: string): Promise<ResinCompileResult> {
    return this.request({ kind: 'compile', source, timeframe });
  }

  run(args: { source: string; timeframe: string; dataRevision: string; data: ResinOhlcvData; inputs?: Record<string, unknown> }): Promise<ResinRunResult> {
    return this.request({ kind: 'run', ...args });
  }

  cancelPending(): void {
    // Bar updates request cancellation before each run. A completed worker is
    // reusable; terminating it here downloaded/recreated Resin every tick.
    if (!this.pending.size) return;
    this.dispose(new Error('Indicator request superseded'));
  }

  dispose(reason = new Error('Indicator worker disposed')): void {
    const pending = [...this.pending.entries()];
    this.pending.clear();
    for (const [, request] of pending) {
      window.clearTimeout(request.timeout);
      request.worker.removeEventListener('message', request.onMessage);
      request.reject(reason);
    }
    this.worker?.terminate();
    this.worker = null;
  }
}

