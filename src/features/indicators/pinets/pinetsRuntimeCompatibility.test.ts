import { Indicator, PineTS } from 'pinets';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const source = '//@version=6\nindicator("EMA", overlay=true)\nplot(ta.ema(close, 2), "EMA")';
const prepared = new Indicator(source);
prepared.prepare();

const marketData = [1, 2, 3].map((close, index) => ({
  open: close,
  high: close + 1,
  low: close - 1,
  close,
  volume: 10,
  openTime: 1_704_067_200_000 + index * 60_000,
  closeTime: 1_704_067_259_999 + index * 60_000
}));
const context = await new PineTS(marketData, 'TEST', '1', marketData.length).run(prepared);
assert(context.indicator.title === 'EMA' && context.plots.EMA.data.length === 3, 'PineTS should execute native Pine against ATI bars');

const configurable = new Indicator(`//@version=6
indicator("Configurable")
length = input.int(14, "Length", minval=1, maxval=100)
enabled = input.bool(true, "Enabled")
maType = input.string("EMA", "Method", options=["EMA", "SMA"])
plot(enabled ? ta.ema(close, length) : close)`);
configurable.prepare();
const inputMeta = configurable.getInputsMeta();
assert(inputMeta.length === 3, 'PineTS should expose declared input metadata for the settings form');
assert(inputMeta[0]?.title === 'Length' && inputMeta[0]?.minval === 1, 'numeric input constraints should be available');
assert(inputMeta[2]?.options?.join(',') === 'EMA,SMA', 'select input options should be available');

let importRejected = false;
try {
  new Indicator('//@version=6\nimport jdehorty/MLExtensions/2 as ml\nindicator("Imported")\nplot(close)').prepare();
} catch {
  importRejected = true;
}
assert(importRejected, 'PineTS 0.9.31 import limitation should remain covered explicitly');

console.log('PineTS native runtime compatibility tests passed');
