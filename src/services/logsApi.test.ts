import assert from 'node:assert/strict';
import { subscribeLogs } from './logsApi.js';

const originalFetch = globalThis.fetch;
const received: number[] = [];
let requests = 0;
globalThis.fetch = async (_input, init) => {
  requests += 1;
  assert.equal((init?.headers as Record<string, string>).Accept, 'text/event-stream');
  assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer test-token');
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({ start(controller) {
    controller.enqueue(encoder.encode('data: {"latest_sequence":1,"entries":[]}\n'));
    controller.enqueue(encoder.encode('\ndata: {"latest_sequence":2,"entries":[]}\n\n'));
    controller.close();
  } }), { status: 200 });
};
try {
  await assert.rejects(subscribeLogs({}, 'test-token', new AbortController().signal, (value) => {
    received.push(value.latestSequence ?? -1);
  }), /disconnected/);
  assert.equal(requests, 1, 'live log updates should share one HTTP connection');
  assert.deepEqual(received, [1, 2], 'split SSE frames must retain every cursor');
} finally { globalThis.fetch = originalFetch; }
