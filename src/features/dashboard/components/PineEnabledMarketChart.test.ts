import {
  builtinRenderSpec,
  DEFAULT_BUILTIN_INDICATOR_VISIBILITY,
  VOLUME_PANE_INDEX,
  VOLUME_SCALE_MARGINS
} from './PineEnabledMarketChart';
import type { BuiltInIndicatorSnapshot } from '@services/marketApi';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const snapshot: BuiltInIndicatorSnapshot = {
  schemaVersion: 'market_indicator_series.v1',
  symbol: 'MNQ',
  timeframe: '5m',
  revision: 7,
  asOf: '2026-09-14T00:00:00Z',
  series: [
    { id: 'ema3', title: 'EMA 3', placement: 'overlay', paneKey: 'main', style: 'line', color: '#2563eb', points: [] },
    { id: 'rsi14', title: 'RSI 14', placement: 'separate', paneKey: 'rsi', style: 'line', color: '#7c3aed', points: [] },
    { id: 'cvd', title: 'CVD', placement: 'separate', paneKey: 'cvd', style: 'histogram', color: '#10b981', points: [] },
    { id: 'atr14', title: 'ATR 14', placement: 'separate', paneKey: 'atr', style: 'line', color: '#d97706', points: [] }
  ]
};

const spec = builtinRenderSpec(snapshot, DEFAULT_BUILTIN_INDICATOR_VISIBILITY);
assert(spec.plots.find((plot) => plot.id === 'ema3')?.pane === 0, 'EMA should remain on the price pane');
assert(spec.plots.find((plot) => plot.id === 'rsi14')?.pane === 1, 'RSI should use its own pane');
assert(spec.plots.find((plot) => plot.id === 'cvd')?.pane === 2, 'CVD should use a second independent pane');
assert(spec.plots.find((plot) => plot.id === 'atr14')?.pane === 3, 'ATR should use its own pane below RSI and CVD');

const hiddenRsi = builtinRenderSpec(snapshot, {
  ...DEFAULT_BUILTIN_INDICATOR_VISIBILITY,
  rsi14: false
});
assert(!hiddenRsi.plots.some((plot) => plot.id === 'rsi14'), 'hidden built-in series should be removed');
assert(hiddenRsi.plots.find((plot) => plot.id === 'cvd')?.pane === 1, 'remaining panes should stay contiguous');
assert(hiddenRsi.plots.find((plot) => plot.id === 'atr14')?.pane === 2, 'ATR should follow the remaining built-in panes');
const hiddenAtr = builtinRenderSpec(snapshot, { ...DEFAULT_BUILTIN_INDICATOR_VISIBILITY, atr14: false });
assert(!hiddenAtr.panes.some((pane) => pane.id === 'atr'), 'hiding ATR should remove its pane');
assert(VOLUME_PANE_INDEX === 0, 'volume should share the main candlestick pane');
assert(
  VOLUME_SCALE_MARGINS.top === 0.8 && VOLUME_SCALE_MARGINS.bottom === 0,
  'volume should remain confined to the bottom of the main pane'
);

console.log('built-in indicator pane tests passed');
