declare module '@nullarch/resin' {
  import type { ResinViz } from '@nullarch/resin-lightweight-charts';

  export const VERSION: string;
  export interface TranspileOk {
    ok: true;
    viz?: ResinViz;
    [key: string]: unknown;
  }
  export interface TranspileErr {
    ok: false;
    errors: string[];
  }
  export function transpile(source: string, options?: { chartTf?: string }): TranspileOk | TranspileErr;
  export function run(
    compiled: TranspileOk,
    data: { time?: ArrayLike<number>; open: ArrayLike<number>; high: ArrayLike<number>; low: ArrayLike<number>; close: ArrayLike<number>; volume: ArrayLike<number> },
    options?: { inputs?: Record<string, unknown> }
  ): { viz: ResinViz };
}
