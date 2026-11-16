import type { UTCTimestamp } from 'lightweight-charts';
import { chartVolume, volumePoints, volumeBarHeight } from './chartVolume.js';
import { syncSeriesData } from '../../indicators/renderers/lightweight/updateSeriesData.js';
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
for (const value of [undefined, null, -1, -100, NaN, Infinity, -Infinity, '', '10']) {
  assert(chartVolume(value) === null, `invalid volume ${String(value)}`);
  assert(volumeBarHeight(value, 10, 100) === null, 'invalid SVG bar omitted');
}
assert(chartVolume(0) === 0 && chartVolume(15) === 15, 'zero and positive remain valid');
assert(volumeBarHeight(0, 15, 100) === 0, 'true zero must not become minimum-height volume');
assert(volumeBarHeight(15, 15, 100) === 100, 'positive SVG height unchanged');
const make = (volume: unknown, time = 1) => ({ time: time as UTCTimestamp, volume, open: 1, close: 2 });
const raw = [make(-1), make(null, 2), make(0, 3), make(10, 4)];
const points = volumePoints(raw);
assert(JSON.stringify(points.map(p => [p.time, p.value])) === '[[3,0],[4,10]]', 'only real volumes sent');
assert(raw[0].volume === -1, 'source volume and indicator input untouched');
// Exercise the real chart sync function, including deleting previously drawn data.
let rendered: ReturnType<typeof volumePoints<UTCTimestamp>> = [];
const series = {
  setData(rows: typeof rendered) { rendered = rows; },
  update(row: typeof rendered[number]) {
    const i = rendered.findIndex(p => p.time === row.time);
    if (i < 0) rendered.push(row); else rendered[i] = row;
  }
};
let previous = syncSeriesData(series, volumePoints([make(10)]), null);
assert(rendered.length === 1, 'first positive bar drawn');
previous = syncSeriesData(series, volumePoints([make(-1)]), previous);
assert(rendered.length === 0, 'same-bar invalid revision removes stale column');
previous = syncSeriesData(series, volumePoints([make(0)]), previous);
assert(rendered.length === 1 && rendered[0].value === 0, 'same-bar real zero restored');
previous = syncSeriesData(series, volumePoints([make(0), make(20, 2)]), previous);
assert(rendered.length === 2 && rendered[1].value === 20, 'positive realtime append');
previous = syncSeriesData(series, volumePoints([make(undefined, 20), make(-1, 21)]), previous);
assert(rendered.length === 0, 'symbol/timeframe replacement clears old series');
syncSeriesData(series, volumePoints([make(30, 50)]), previous);
assert(rendered.length === 1 && rendered[0].time === 50, 'replacement positive data draws');
console.log('chart volume validity, SVG heights, realtime revisions and dataset replacement passed');
