import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React from 'react';
import {render, cleanup, waitFor} from '@testing-library/react';
import {charts, markerPlugins, language, createChart} from './mock.mjs';
import Chart from '../../.tests-dist/src/features/dashboard/components/PineEnabledMarketChart.js';
import {LightweightChartsIndicatorRenderer} from '../../.tests-dist/src/features/indicators/renderers/lightweight/LightweightChartsIndicatorRenderer.js';
const dom = new JSDOM('<!doctype html><html><body></body></html>', {url:'http://localhost', pretendToBeVisual:true});
for(const key of ['window','document','HTMLElement','Node','MutationObserver'])globalThis[key]=key==='window'?dom.window:key==='document'?dom.window.document:dom.window[key];
Object.defineProperty(globalThis,'navigator',{configurable:true,value:dom.window.navigator});
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
const spec = (id='wave') => ({schemaVersion:1,indicatorId:id,runtime:{id:'pinets',version:'0.9.31'}, title:id,overlay:false,dataRevision:'1',panes:[{id:'main',index:0,title:'Price'},{id:id+'pane',index:1,title:id}],plots:[{id:'line',title:'line',pane:1,style:'line',color:'#f00',lineWidth:1,points:[{time:1,value:0}]}], candles:[],horizontalLines:[],markers:[],drawingLines:[],drawingBoxes:[],drawingLabels:[],tables:[],barColors:[],diagnostics:{warnings:[],unsupported:[]}});
const layer = id => ({id,visible:true,renderSpec:spec(id)});
const bars = [{timestamp:'2026-10-01T10:00:00Z',open:1,high:3,low:0,close:2,volume:1}];
let props={bars,height:400,indicatorLayers:[layer('one'),layer('two')]};
const view=render(React.createElement(Chart,props));
let chart=charts.at(-1);
assert.equal(chart.panes().length,3,'two custom indicators own distinct panes');
chart.panes().forEach((p,i)=>p.setStretchFactor([.6,.25,.15][i]));
props={...props,indicatorLayers:[layer('one'),layer('two')],bars:[...bars]};
view.rerender(React.createElement(Chart,props));
assert.deepEqual(chart.panes().map(p=>p.getHeight()),[240,100,60],'data refresh retains manual layout');
view.rerender(React.createElement(Chart,{...props,height:800}));
assert(!chart.removed);assert.equal(chart,charts.at(-1),'layout changes keep canvas instance');
assert.deepEqual(chart.panes().map(p=>p.getHeight()),[480,200,120],'height update retains pane ratio');
language.value='zh';
view.rerender(React.createElement(Chart,{...props,height:800}));
assert(!chart.removed);assert.equal(chart,charts.at(-1),'layout changes keep canvas instance');
assert.equal(chart.panes().length,3,'locale update retains indicators');
assert(chart.items.find(i=>i.kind==='Candlestick').data.length===1,'locale update retains candles');
view.rerender(React.createElement(Chart,{...props,height:800,indicatorLayers:[layer('two')]}));
assert.equal(chart.panes().length,2);
assert(Math.abs(chart.panes()[1].factor-.15)<1e-8,'remaining custom pane retains its identity after reindex');
const paneTitles = () => chart.panes().map(pane => [...pane.watermarks].map(mark => mark.options.lines[0].text));
const builtinIndicators = {
  revision: 1,
  series: [
    {id:'rsi14', title:'RSI 14', paneKey:'rsi', placement:'separate', style:'line', points:[]},
    {id:'cvd', title:'CVD (DOM)', paneKey:'cvd', placement:'separate', style:'line', points:[]},
    {id:'atr14', title:'ATR 14', paneKey:'atr', placement:'separate', style:'line', points:[]}
  ]
};
const builtinProps = {...props, builtinIndicators, indicatorLayers: [layer('two')]};
view.rerender(React.createElement(Chart, builtinProps));
assert.deepEqual(paneTitles(), [[], ['RSI 14'], ['CVD (DOM)'], ['ATR 14'], ['two']]);
const atrPane = chart.panes()[3];
const [atrTitle] = atrPane.watermarks;
assert.equal(atrTitle.options.horzAlign, 'left');
assert.equal(atrTitle.options.vertAlign, 'top');
const customLayer = layer('two');
customLayer.renderSpec.panes[1].title = 'two 21';
const previousPanes = [...chart.panes()];
view.rerender(React.createElement(Chart, {...builtinProps, indicatorLayers: [customLayer]}));
assert.deepEqual(chart.panes(), previousPanes, 'a title update retains existing panes');
assert.deepEqual(paneTitles(), [[], ['RSI 14'], ['CVD (DOM)'], ['ATR 14'], ['two 21']]);
view.rerender(React.createElement(Chart, {...builtinProps, builtinIndicatorVisibility: {rsi14:false}, indicatorLayers: [customLayer]}));
assert.deepEqual(paneTitles(), [[], ['CVD (DOM)'], ['ATR 14'], ['two 21']], 'labels follow their indicators after pane reindexing');
assert.equal(atrPane.watermarks.size, 0, 'removed pane title is detached');
const tableSpec=spec('tables');
tableSpec.tables=[{id:'a',position:'top_right',cells:[[{text:'first'}]]},{id:'b',position:'bottom_right',cells:[[{text:'second'}]]}];
view.rerender(React.createElement(Chart,{...props,indicatorLayers:[{id:'tables',visible:true,renderSpec:tableSpec}]}));
const tables=[...view.container.querySelectorAll('[data-source-position]')];
assert.equal(tables.length,2);
assert.deepEqual(tables.map(table=>table.dataset.position),['top_left','top_left'],'all visible tables use upper-left presentation');
assert.deepEqual(tables.map(table=>table.dataset.sourcePosition),['top_right','bottom_right'],'source positions remain inspectable');
assert.deepEqual(tableSpec.tables.map(table=>table.position),['top_right','bottom_right'],'render does not mutate indicator protocol');
assert.equal(tables[0].textContent,'first');assert.equal(tables[1].textContent,'second');
view.rerender(React.createElement(Chart,{...props,indicatorLayers:[{id:'tables',visible:false,renderSpec:tableSpec}]}));
assert.equal(view.container.querySelectorAll('[data-source-position]').length,0,'hidden indicator tables disappear');
cleanup();assert(chart.removed,'unmount disposes safely');
const protection = render(React.createElement(Chart, { bars, overlays: [
  { id: 'sl', price: 80, label: '80.00', tooltip: 'SL · Saved stop; broker status unverified', color: 'red' },
  { id: 'tp', price: 85, label: '85.00', tooltip: 'TP · Strategy reference', color: 'green' },
  { id: 'cost', price: 60, label: 'Cost 60.00', color: 'purple' },
] }));
await waitFor(() => assert.equal(protection.container.querySelectorAll('[data-protection-level]').length, 2));
const [sl, tp] = protection.container.querySelectorAll('[data-protection-level]');
assert.deepEqual([sl.firstChild.nodeValue, tp.firstChild.nodeValue], ['80.00', '85.00']);
assert.match(sl.lastChild.textContent, /broker status unverified/);
assert.match(tp.lastChild.textContent, /Strategy reference/);
assert(parseFloat(tp.style.top) - parseFloat(sl.style.top) >= 20, 'nearby targets have separate hover areas');
assert.deepEqual(charts.at(-1).items[0].priceLines.map(line => [line.axisLabelVisible, line.title]),
  [[false, ''], [false, ''], [true, 'Cost 60.00']]);
cleanup();
// Pure absolute shapes: no other price host, two different y at the same time.
const shapeSpec=spec();shapeSpec.plots=[];shapeSpec.markers=[{id:'g',pane:1,time:1,position:'atPriceMiddle',price:-40,shape:'circle',color:'green'},{id:'o',pane:1,time:1,position:'atPriceMiddle',price:40,shape:'circle',color:'orange'},{id:'z',pane:1,time:2,position:'atPriceMiddle',price:0,shape:'circle',color:'green'}];
const rendered=createChart(null,{height:400});
const handle=new LightweightChartsIndicatorRenderer().apply(rendered,shapeSpec);
const host=rendered.items.find(i=>i.kind==='Candlestick');
assert.deepEqual(host.data,[{time:1,open:-40,close:-40,high:40,low:-40},{time:2,open:0,close:0,high:0,low:0}], 'host includes both y extrema in autoscale, non-whitespace values and zero');
assert.deepEqual(markerPlugins.at(-1).markers.map(m=>[m.price,m.color]),[[-40,'green'],[40,'orange'],[0,'green']]);
handle.remove();assert(markerPlugins.at(-1).detached);assert.equal(rendered.items.length,0);
console.log('React chart lifecycle, manual resize, locale, marker coordinates/autoscale regressions passed');
dom.window.close();

