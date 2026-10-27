import { Indicator, PineTS } from 'pinets';
import { pineTsToIndicatorRenderSpec } from './pineTsToIndicatorRenderSpec';
const assert = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const source = new Indicator(`//@version=6
indicator("Coordinate regression", overlay=false)
y = bar_index == 0 ? -40 : bar_index == 2 ? 0 : 40
plot(0, "base")
plotshape(y, "dots", style=shape.circle, location=location.absolute, color=bar_index%2==0?color.green:color.orange)
plot(y, "circles", color=bar_index%2==0?color.green:color.orange, style=plot.style_circles)
plotshape(bar_index%2==0, "relative", style=shape.circle, location=location.belowbar)
`);
source.prepare();
const bars = [1, 2, 3, 4].map((close, index) => ({ open: close, high: close + 1, low: close - 1, close, volume: 1, openTime: 1704067200000 + index * 60000, closeTime: 1704067259999 + index * 60000 }));
const context = await new PineTS(bars, 'TEST', '1', bars.length).run(source);
const spec = pineTsToIndicatorRenderSpec({ indicatorId: 'coordinates', runtimeVersion: '0.9.31', dataRevision: '1', output: {
  title: 'Coordinate regression', overlay: false, warnings: [], times: bars.map((bar) => bar.openTime), plots: context.plots
} });
const absolute = spec.markers.filter((item) => item.position === 'atPriceMiddle');
assert(absolute.map((item) => item.price).join(',') === '-40,40,0,40', 'real Pine output must retain negative, zero and positive absolute y');
assert(absolute.map((item) => item.color).join(',') === '#4CAF50,#FF9800,#4CAF50,#FF9800', 'both colors must retain original-bar identity');
assert(spec.markers.filter((item) => item.position === 'belowBar').length === 2, 'ordinary false conditions must still be hidden');
assert(spec.plots.find((item) => item.title === 'circles')?.style === 'circles', 'Pine circles cannot turn into a connected line');
const invalid = pineTsToIndicatorRenderSpec({ indicatorId: 'invalid', runtimeVersion: '0.9.31', dataRevision: '1', output: {
  title: null, overlay: false, warnings: [], times: [1, 2, 3, 4], plots: { dots: { options: { style: 'shape', location: 'Absolute' }, data: [NaN, Infinity, null, false].map((value, i) => ({time: i + 1, value})) } }
} });
assert(invalid.markers.length === 0, 'invalid absolute coordinates must not become zero or boolean price');
console.log('Native Pine absolute/circles regression passed');
