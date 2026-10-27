export const CandlestickSeries = 'Candlestick', HistogramSeries = 'Histogram', LineSeries = 'Line', AreaSeries = 'Area';
export const ColorType = {Solid: 'solid'}, LineStyle = {Solid: 0, Dashed: 2}, TickMarkType = {};
export const charts = [], markerPlugins = [];
export const language = {value: 'en'};
export const useTranslation = () => ({t: (key, fallback) => fallback ?? key, i18n: {language: language.value}});
export function createSeriesMarkers(host, markers) {
  const plugin = {host, markers, detached: false, setMarkers(value) {this.markers = value;}, detach() {this.detached = true;}};
  markerPlugins.push(plugin); return plugin;
}
export function createChart(container, options) {
  const chart = {removed: false, height: options.height, items: [], paneList: [],
    check() {if(this.removed) throw Error('accessed disposed chart');},
    panes() {this.check(); return this.paneList;},
    addSeries(kind, opts = {}, index = 0) {
      this.check();
      while(this.paneList.length <= index) {
        const pane = {factor: 1, getHeight: () => {this.check(); return this.height * pane.factor / this.paneList.reduce((s,p) => s+p.factor,0);}, setStretchFactor: value => {this.check(); pane.factor=value;}, setHeight: value => {pane.factor=value;}};
        this.paneList.push(pane);
      }
      const pane = this.paneList[index];
      const item = {kind, options:opts, pane, data:[], setData(value) {chart.check();this.data=value;}, priceScale:()=>({applyOptions(){}}), createPriceLine:()=>({}), removePriceLine(){}, barsInLogicalRange:()=>null, attachPrimitive(){}, detachPrimitive(){}};
      this.items.push(item);return item;
    },
    removeSeries(item) {this.check();this.items=this.items.filter(i=>i!==item); if(!this.items.some(i=>i.pane===item.pane))this.paneList=this.paneList.filter(p=>p!==item.pane);},
    applyOptions(opts) {this.check();if(opts.height)this.height=opts.height;},
    timeScale:()=>({subscribeVisibleLogicalRangeChange(){},unsubscribeVisibleLogicalRangeChange(){}, getVisibleLogicalRange:()=>null,scrollToRealTime(){},setVisibleLogicalRange(){}}),
    subscribeCrosshairMove(){},unsubscribeCrosshairMove(){},remove(){this.check();this.removed=true;}
  }; charts.push(chart);return chart;
}
