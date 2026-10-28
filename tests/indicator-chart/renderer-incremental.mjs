import assert from 'node:assert/strict';
import {createChart, markerPlugins} from './mock.mjs';
import {LightweightChartsIndicatorRenderer} from '../../.tests-dist/src/features/indicators/renderers/lightweight/LightweightChartsIndicatorRenderer.js';
const chart = createChart(null, {height: 400});
const originalAdd = chart.addSeries.bind(chart);
let attached = 0, detached = 0, redraws = 0, removedLines = 0;
chart.timeScale = () => ({timeToCoordinate: time => time * 10});
chart.addSeries = (...args) => {
  const series = originalAdd(...args);
  series.applyOptions = options => {Object.assign(series.options, options);};
  series.priceToCoordinate = price => 100 - price * 2;
  series.attachPrimitive = primitive => {attached++; series.primitive = primitive; primitive.attached({requestUpdate: () => redraws++});};
  series.detachPrimitive = primitive => {detached++; primitive.detached();};
  series.createPriceLine = options => {
    const line = {options, applyOptions: value => {line.options = value;}};
    series.line = line;
    return line;
  };
  series.removePriceLine = () => removedLines++;
  return series;
};
const spec = {
  schemaVersion: 1, indicatorId: 'test', runtime: {id: 'test', version: '1'}, title: 'test', overlay: true, dataRevision: '1',
  panes: [{id: 'main', index: 0, title: 'main'}],
  plots: [{id: 'line', title: 'line', pane: 0, style: 'circles', color: '#f00', lineWidth: 2, points: [{time: 1, value: 2}, {time: 2, value: 3}]}],
  candles: [{id: 'candle', pane: 0, points: [{time: 1, open: 1, high: 4, low: 0, close: 2}, {time: 2, open: 2, high: 5, low: 1, close: 3}]}],
  horizontalLines: [{id: 'h', pane: 0, price: 0, color: '#fff', title: 'zero', lineWidth: 1}],
  markers: [{id: 'm', pane: 0, time: 2, position: 'atPriceMiddle', price: -4, shape: 'circle', color: 'green'}, {id: 'm2', pane: 0, time: 2, position: 'atPriceMiddle', price: 4, shape: 'circle', color: 'red'}],
  drawingLines: [{id: 'd', pane: 0, time1: 1, price1: 2, time2: 2, price2: 3, color: '#abc', width: 2, style: 'dashed', extend: 'none'}],
  drawingBoxes: [], drawingLabels: [], tables: [], barColors: [], diagnostics: {warnings: [], unsupported: []}
};
const main = chart.addSeries('Candlestick');
const handle = new LightweightChartsIndicatorRenderer(0, main).apply(chart, spec);
const items = [...chart.items], plot = items[1], candles = items[2], absolute = items[3];
const plugin = markerPlugins.at(-1), primitive = main.primitive;
assert.equal(attached, 1);
assert(handle.update(structuredClone(spec)));
assert.equal(redraws, 0, 'identical drawing snapshot is a no-op');
assert.equal(plot.setDataCalls, 1);
assert.equal(plot.updateCalls, 0);
let next = structuredClone(spec);
next.plots[0].points[1].value = 5;
next.plots[0].points.push({time: 3, value: 6});
next.candles[0].points.push({time: 3, open: 3, high: 6, low: 2, close: 4});
next.markers[0].price = -8;
next.markers.push({...next.markers[0], id: 'zero', time: 3, price: 0});
next.horizontalLines[0].price = -10;
next.plots[0].color = '#0f0';
next.plots[0].lineWidth = 3;
next.drawingLines[0].price2 = 10;
assert(handle.update(next));
assert.deepEqual(chart.items, items, 'normal ticks retain every series instance');
assert.equal(markerPlugins.at(-1), plugin);
assert.equal(plugin.detached, false);
assert.equal(main.primitive, primitive);
assert.equal(attached, 1);
assert.equal(detached, 0);
assert.equal(redraws, 1);
assert.equal(plot.setDataCalls, 1);
assert.equal(plot.updateCalls, 2, 'revised current bar and appended bar update incrementally');
assert.equal(candles.setDataCalls, 1);
assert.equal(candles.updateCalls, 1);
assert.equal(plot.options.color, '#0f0');
assert.equal(plot.options.pointMarkersRadius, 4);
assert.equal(main.line.options.price, -10);
assert.deepEqual(absolute.data, [{time: 2, open: -8, close: -8, high: 4, low: -8}, {time: 3, open: 0, close: 0, high: 0, low: 0}], 'absolute markers preserve extremes, zero and autoscale data');
assert.deepEqual(plugin.markers.map(m => m.price), [-8, 4, 0]);
const positions = [];
const context = new Proxy({}, {get: (_, key) => key === 'moveTo' || key === 'lineTo' ? (...args) => positions.push(args) : () => {}, set: () => true});
primitive.paneViews()[0].renderer().draw({useMediaCoordinateSpace: draw => draw({context, mediaSize: {width: 400, height: 200}})});
assert.deepEqual(positions, [[10, 96], [20, 80]], 'same primitive draws revised data through live chart/series coordinates');
next = structuredClone(next);
next.plots[0].points[0].value = 99;
assert(handle.update(next));
assert.equal(plot.setDataCalls, 2, 'historical correction replaces series data without rebuilding series');
next = structuredClone(next);
next.plots[0].points.pop();
assert(handle.update(next));
assert.equal(plot.setDataCalls, 3, 'data truncation uses setData');
const incompatible = structuredClone(next);
incompatible.plots[0].style = 'area';
assert.equal(handle.update(incompatible), false);
assert.deepEqual(chart.items, items, 'incompatible structure is rejected without mutation');
handle.remove();
handle.remove();
assert.equal(detached, 1);
assert.equal(removedLines, 1, 'horizontal price lines on external main series are removed once');
assert.equal(plugin.detached, true);
assert.deepEqual(chart.items, [main]);
assert.equal(handle.update(next), false, 'disposed handles cannot update');
primitive.update([], [], []);
assert.equal(redraws, 1, 'detached primitive does not request chart updates');
// A drawing-only pane keeps sorted, deduplicated whitespace times as drawings move.
const standalone = {...structuredClone(spec), plots: [], candles: [], horizontalLines: [], markers: [], drawingLines: [{...spec.drawingLines[0], time1: 2, time2: 1}]};
const standaloneHandle = new LightweightChartsIndicatorRenderer().apply(chart, standalone);
const host = chart.items.at(-1);
assert.deepEqual(host.data, [{time: 1}, {time: 2}]);
standalone.drawingLines = [{...standalone.drawingLines[0], time1: 3, time2: 3}];
assert(standaloneHandle.update(standalone));
assert.deepEqual(host.data, [{time: 3}]);
standaloneHandle.remove();
// Multiple panes and relative markers keep their own hosts on an offset layer.
const multi = structuredClone(spec);
multi.panes.push({id: 'secondary', index: 1, title: 'secondary'});
multi.plots.push({...multi.plots[0], id: 'secondary-line', pane: 1, style: 'area'});
multi.markers.push({id: 'relative', pane: 1, time: 2, position: 'belowBar', shape: 'arrowUp', color: '#f0f', text: 'buy', size: 2});
multi.drawingLines.push({...multi.drawingLines[0], id: 'secondary-drawing', pane: 1});
const multiHandle = new LightweightChartsIndicatorRenderer(1, main).apply(chart, multi);
const paneItems = [...chart.items];
const secondary = paneItems.find(item => item.kind === 'Area');
const relativePlugin = markerPlugins.at(-1);
assert.equal(secondary.pane, chart.panes()[2], 'secondary pane respects renderer offset');
assert.equal(relativePlugin.host, secondary);
assert.equal(relativePlugin.markers[0].position, 'belowBar');
assert.equal(relativePlugin.markers[0].text, 'buy');
assert.equal(relativePlugin.markers[0].size, 2);
const changed = structuredClone(multi);
changed.plots[1].points[1].value = null;
changed.plots[1].color = '#123';
changed.candles[0].points[1].close = null;
changed.markers.at(-1).text = 'revised';
assert(multiHandle.update(changed));
assert.deepEqual(chart.items, paneItems);
assert.deepEqual(secondary.data[1], {time: 2}, 'current plot gap is preserved');
assert.equal(secondary.options.lineColor, '#123');
assert.equal(relativePlugin.markers[0].text, 'revised');
const candleHost = chart.items.find(item => item !== main && item.kind === 'Candlestick');
assert.deepEqual(candleHost.data[1], {time: 2}, 'incomplete candle remains whitespace');
const changedPane = structuredClone(changed);
changedPane.plots[1].pane = 0;
assert.equal(multiHandle.update(changedPane), false);
assert.deepEqual(chart.items, paneItems);
multiHandle.remove();
assert.deepEqual(chart.items, [main]);
console.log('Indicator handle incremental data, styles, primitive coordinates, markers/autoscale and disposal regressions passed');
