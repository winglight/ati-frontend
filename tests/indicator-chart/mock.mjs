export const CandlestickSeries = 'Candlestick', HistogramSeries = 'Histogram', LineSeries = 'Line', AreaSeries = 'Area';
export const ColorType = {Solid: 'solid'}, LineStyle = {Solid: 0, Dashed: 2}, TickMarkType = {};
export const charts = [], markerPlugins = [];
export const language = {value: 'en'};
export const useTranslation = () => ({t: (key, fallback) => fallback ?? key, i18n: {language: language.value}});
export function createSeriesMarkers(host, markers) {
  const plugin = {host, markers, detached: false, setMarkers(value) {this.markers = value;}, detach() {this.detached = true;}};
  markerPlugins.push(plugin); return plugin;
}
export function createTextWatermark(pane, options) {
  const watermark = {options, applyOptions(next) {Object.assign(this.options, next);}, detach() {pane.watermarks.delete(this);}};
  pane.watermarks.add(watermark);
  return watermark;
}
export function createChart(container, options) {
  const chart = {removed: false, height: options.height, items: [], paneList: [], range:null, scrollCalls:0, addCalls:0, removeCalls:0,
    check() {if(this.removed) throw Error('accessed disposed chart');},
    panes() {this.check(); return this.paneList;},
    addSeries(kind, opts = {}, index = 0) {
      this.check();this.addCalls++;
      while(this.paneList.length <= index) {
        const pane = {factor: 1, watermarks: new Set(), getHeight: () => {this.check(); return this.height * pane.factor / this.paneList.reduce((s,p) => s+p.factor,0);}, setStretchFactor: value => {this.check(); pane.factor=value;}, setHeight: value => {pane.factor=value;}};
        this.paneList.push(pane);
      }
      const pane = this.paneList[index];
      const item = {kind, options:opts, pane, data:[], setDataCalls:0, updateCalls:0, setData(value) {chart.check();this.setDataCalls++;this.data=value;}, update(value) {chart.check();this.updateCalls++;const index=this.data.findIndex(p=>p.time===value.time);if(index>=0)this.data[index]=value;else this.data.push(value);}, priceScale:()=>({applyOptions(){}}), priceLines:[], createPriceLine(value){const line={...value};this.priceLines.push(line);return line;}, removePriceLine(line){this.priceLines=this.priceLines.filter(p=>p!==line);}, barsInLogicalRange:()=>null, attachPrimitive(){}, detachPrimitive(){}};
      item.priceToCoordinate = price => price;
      this.items.push(item);return item;
    },
    removeSeries(item) {this.check();this.removeCalls++;this.items=this.items.filter(i=>i!==item); if(!this.items.some(i=>i.pane===item.pane))this.paneList=this.paneList.filter(p=>p!==item.pane);},
    applyOptions(opts) {this.check();if(opts.height)this.height=opts.height;},
    timeScale:()=>({subscribeVisibleLogicalRangeChange(fn){chart.rangeCallback=fn;},unsubscribeVisibleLogicalRangeChange(){chart.rangeCallback=null;}, getVisibleLogicalRange:()=>chart.range,scrollToRealTime(){chart.scrollCalls++;},setVisibleLogicalRange(range){chart.range=range;chart.rangeCallback?.(range);}}),
    subscribeCrosshairMove(fn){this.crosshair=fn;},unsubscribeCrosshairMove(){this.crosshair=null;},remove(){this.check();this.removed=true;}
  }; charts.push(chart);return chart;
}

