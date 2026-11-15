const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
class Host {
  listeners = new Map();
  addEventListener(name, fn) { const set = this.listeners.get(name) || new Set(); set.add(fn); this.listeners.set(name, set); }
  removeEventListener(name, fn) { this.listeners.get(name)?.delete(fn); }
  emit(name, value = {}) { for (const fn of this.listeners.get(name) || []) fn(value); }
}
const window = new Host(), element = new Host();
let frames = new Map(), sequence = 0, now = 0;
window.requestAnimationFrame = fn => { frames.set(++sequence, fn); return sequence; };
window.cancelAnimationFrame = id => frames.delete(id);
const flush = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn()); };
const moduleUnderTest = { exports: {} };
const code = ts.transpileModule(fs.readFileSync('src/features/market/history/historyLoadGestures.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
vm.runInNewContext(code, { window, Date: { now: () => now }, module: moduleUnderTest, exports: moduleUnderTest.exports });
let requests = 0, busy = false, near = true;
const dispose = moduleUnderTest.exports.bindHistoryLoadGestures(element, () => {
  if (busy || !near) return false;
  requests++; busy = true; return true;
});
// Programmatic scroll/data refresh alone cannot request history.
element.emit('scroll'); flush(); assert.equal(requests, 0);
element.emit('pointerdown', {button: 0}); window.emit('pointermove'); flush();
assert.equal(requests, 1);
for (let i = 0; i < 8; i++) { busy = false; now += 1000; window.emit('pointermove'); element.emit('scroll'); flush(); }
assert.equal(requests, 1, 'same drag never chains after response');
window.emit('pointerup'); window.emit('pointermove'); flush(); assert.equal(requests, 1);
element.emit('pointerdown', {button: 0}); window.emit('pointermove'); flush(); assert.equal(requests, 2);
// A second gesture cannot overlap an in-flight request.
window.emit('pointerup'); now += 1000; element.emit('wheel'); flush(); assert.equal(requests, 2);
busy = false; now += 1000; element.emit('wheel'); flush(); assert.equal(requests, 3);
for (let i = 0; i < 8; i++) { busy = false; now += 40; element.emit('wheel'); flush(); }
assert.equal(requests, 3, 'wheel momentum is one gesture');
now += 1000; near = false; element.emit('wheel'); flush(); assert.equal(requests, 3);
near = true; now += 1000; element.emit('wheel'); dispose(); flush(); assert.equal(requests, 3, 'unmount cancels frame');
console.log('history-load-gestures: idle, drag, inflight, momentum, edge and cleanup passed');
// Exercise the actual CandlestickChart binding effect across placeholder DOM replacement.
const chart = fs.readFileSync('src/features/dashboard/components/CandlestickChart.tsx','utf8');
const start = chart.indexOf('  const historyViewportReady =');
const end = chart.indexOf('  const chartInstanceId', start);
assert.ok(start > 0 && end > start);
let previousDeps, cleanup, bound = 0, unbound = 0;
const boundElements = [];
const effectContext = {
  bars: [], loadingMore: false, initialLoading: false, onLoadEarlier: () => {}, onLoadLater: undefined,
  containerRef: {current: {id:'placeholder'}},
  useRef: current => ({current}),
  useEffect: (fn,deps) => {
    if (!previousDeps || deps.some((value,index)=>value!==previousDeps[index])) {
      cleanup?.(); cleanup=fn(); previousDeps=deps;
    }
  },
  bindHistoryLoadGestures: element => {bound++;boundElements.push(element.id);return()=>{unbound++;};}
};
vm.createContext(effectContext);
const effectCode=ts.transpileModule(`function render(){${chart.slice(start,end)}}`,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText;
vm.runInContext(effectCode,effectContext);
effectContext.render(); assert.equal(bound,0);
effectContext.bars=[{},{}];effectContext.containerRef.current={id:'viewport1'};effectContext.render();assert.equal(bound,1);
effectContext.bars=[{},{},{}];effectContext.render();assert.equal(bound,1,'new data must not rearm gesture');
effectContext.bars=[];effectContext.containerRef.current={id:'placeholder2'};effectContext.render();assert.equal(unbound,1);
effectContext.bars=[{},{}];effectContext.containerRef.current={id:'viewport2'};effectContext.render();assert.deepEqual(boundElements,['viewport1','viewport2']);
cleanup();assert.equal(unbound,2);
console.log('Candlestick history binding: empty -> bars -> data update -> empty -> bars lifecycle passed');
