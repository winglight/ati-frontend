import { resinToIndicatorRenderSpec } from './resinToIndicatorRenderSpec';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const spec = resinToIndicatorRenderSpec({
  indicatorId: 'ema', title: 'EMA', runtimeVersion: '0.2.2', dataRevision: 'r1',
  bars: { time: [1000, 2000], open: [1, 2], high: [2, 3], low: [0, 1], close: [1.5, 2.5] },
  viz: {
    overlay: true,
    plots: [{ title: 'EMA', style: 'line', linewidth: 2, offset: 0, histbase: 0, trackprice: false, forceOverlay: false, color: '#00f', colors: null, values: [null, 2.2] }],
    bgcolors: [], barcolors: [], hlines: [], fills: [], shapes: [], chars: [], arrows: [], candles: [], plotbars: []
  }
});
assert(spec.schemaVersion === 1 && spec.runtime.id === 'resin', 'middleware spec should identify schema and runtime');
assert(spec.plots[0]?.points[0]?.value === null, 'Pine na should remain explicit null in render spec');
assert(spec.plots[0]?.points[1]?.time === 2, 'render spec should convert Resin milliseconds to chart seconds');

const rich = resinToIndicatorRenderSpec({
  indicatorId: 'rich', title: 'Rich', runtimeVersion: '0.2.2', dataRevision: 'r2',
  bars: { time: [1000, 2000, 3000], open: [1, 2, 3], high: [2, 3, 4], low: [0, 1, 2], close: [1.5, 2.5, 3.5] },
  viz: {
    overlay: false,
    plots: [{ title: 'Offset', style: 'histogram', linewidth: 8, offset: 1, histbase: 0, trackprice: false, forceOverlay: false, color: null, colors: ['#111', '#222', '#333'], values: [Number.NaN, Number.POSITIVE_INFINITY, 7] }],
    bgcolors: [{ title: null, offset: 0, forceOverlay: false, color: '#fff', colors: null }],
    fills: [{ a: null, b: null, title: null, color: '#fff', colors: null }],
    barcolors: [{ title: null, offset: -1, color: null, colors: ['#a00', '#0a0', '#00a'] }],
    hlines: [{ price: 50, title: 'mid', color: '#999', linestyle: 'solid', linewidth: 2 }],
    shapes: [{ condition: [false, true, false], title: 'shape', style: 'triangleup', location: 'belowbar', color: '#0f0', colors: null, offset: 0, text: 'buy', textcolor: null, size: 'small', forceOverlay: false }],
    chars: [], arrows: [],
    candles: [{ title: 'C', open: [1, Number.NaN, 3], high: [2, 3, 4], low: [0, 1, 2], close: [1.5, 2.5, 3.5], color: '#fff', colors: null, wickcolor: '#aaa', bordercolor: '#bbb', forceOverlay: false }],
    plotbars: []
  }
});
assert(rich.plots[0]?.points[1]?.value === null && rich.plots[0]?.points[2]?.value === null, 'non-finite values should normalize to null before applying offset');
assert(rich.markers[0]?.time === 2 && rich.markers[0]?.shape === 'arrowUp', 'plotshape should preserve time and normalized marker shape');
assert(rich.horizontalLines[0]?.price === 50, 'hline should be represented in the render spec');
assert(rich.candles[0]?.points[1]?.open === null, 'non-finite candle values should normalize to null');
assert(rich.barColors[0] === '#0a0' && rich.barColors[1] === '#00a', 'barcolor offset should map colors to target bars');
assert(rich.diagnostics.unsupported.join(',') === 'bgcolor,fill', 'unsupported features should be explicit diagnostics');
