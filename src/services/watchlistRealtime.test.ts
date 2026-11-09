import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WatchlistSnapshotOrder, subscribeWatchlistRealtime } from './watchlistRealtime.js';
import { getWatchlistVersion, mapWatchlistGroups } from './watchlistApi.js';
import type { subscribeWebSocket } from './websocketHub.js';

let handlers: Parameters<typeof subscribeWebSocket>[0];
let sent: unknown[] = [];
const mockSubscribe: typeof subscribeWebSocket = options => { handlers = options; return { send: (m: unknown) => { sent.push(m); return true; }, dispose() {}, isOpen: () => true }; };
const v = (sequence: number, epoch = 'server-a') => ({ epoch, sequence });
test('duplicates and out-of-order full frames rejected, gaps accepted', () => {
  const state = new WatchlistSnapshotOrder();
  assert.equal(state.accept(v(1), true), true);
  assert.equal(state.accept(v(1), true), false);
  assert.equal(state.accept(v(0), true), false);
  assert.equal(state.accept(v(8), true), true);
  assert.equal(state.accept(v(7)), false); // slow HTTP response
});
test('epoch restart only accepted from reconnected socket, stale HTTP cannot replace it', () => {
  const state = new WatchlistSnapshotOrder();
  assert.equal(state.accept(v(10), true), true);
  assert.equal(state.accept(v(1, 'server-b'), true), false);
  state.reconnected();
  assert.equal(state.accept(v(1, 'server-b'), true), true);
  assert.equal(state.accept(v(11)), false);
  assert.equal(state.accept(undefined), false);
});
test('empty deletion retains version and is a valid full snapshot', () => {
  const groups = mapWatchlistGroups({ groups: [], watchlistVersion: v(2) });
  assert.deepEqual(groups, []);
  assert.deepEqual(getWatchlistVersion(groups), v(2));
});
test('initial and every reconnect subscribe with no username override; full empty frame delivered', () => {
  const seen: unknown[] = [];
  sent = [];
  const subscription = subscribeWatchlistRealtime({ tokenProvider: () => 'test-token', onSnapshot: groups => seen.push(groups) }, mockSubscribe);
  handlers.onOpen?.(new Event('open')); handlers.onOpen?.(new Event('open'));
  assert.deepEqual(sent, [{action:'subscribe',topics:['watchlist.changed']},{action:'subscribe',topics:['watchlist.changed']}]);
  handlers.onMessage?.(JSON.stringify({type:'event',event:'watchlist.changed',payload:{groups:[],watchlistVersion:v(5)}}));
  assert.deepEqual(seen,[[]]);
  handlers.onMessage?.(JSON.stringify({type:'event',event:'watchlist.changed',payload:{groups:[]}}));
  handlers.onMessage?.('{broken');
  assert.equal(seen.length,1);
  subscription.dispose();
});
test('error does not invent an empty list; unrelated topic ignored', () => {
  let unavailable=0; let count=0;
  subscribeWatchlistRealtime({tokenProvider:()=> 'token',onSnapshot:()=>count++,onUnavailable:()=>unavailable++}, mockSubscribe);
  handlers.onMessage?.(JSON.stringify({type:'error',topic:'watchlist.changed',code:'watchlist_snapshot_unavailable'}));
  handlers.onMessage?.(JSON.stringify({type:'event',event:'other',payload:{groups:[],watchlistVersion:v(5)}}));
  assert.equal(unavailable,1);assert.equal(count,0);
});
