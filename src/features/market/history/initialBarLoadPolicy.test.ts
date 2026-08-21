import { resolveInitialBarLoadPlan } from './initialBarLoadPolicy';

const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const fiveMinute = resolveInitialBarLoadPlan('5m', 300, 736);
assert(fiveMinute.targetBars === 600, '5m should warm up with 600 bars at normal width');
assert(fiveMinute.durationSeconds === 300 * 600 * 3, 'intraday range should include session gaps');

const daily = resolveInitialBarLoadPlan('bar_1d', 86400, 736);
assert(daily.targetBars === 300, 'daily should use the smaller long-timeframe baseline');
assert(daily.sessionGapFactor === 2, 'daily should use the long-timeframe gap factor');

const wide = resolveInitialBarLoadPlan('1m', 60, 4000);
assert(wide.targetBars <= 800, 'target should never exceed 800');
assert(wide.targetBars === 800, 'very wide charts should clamp at 800 bars');

console.log('initial bar load policy tests passed');
