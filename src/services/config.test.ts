const assertEqual = (actual: unknown, expected: unknown, message: string): void => {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${expected}\nReceived: ${actual}`);
  }
};

const resetRuntimeConfig = () => {
  delete (globalThis as { __ALGOTRADER_RUNTIME_CONFIG__?: unknown }).__ALGOTRADER_RUNTIME_CONFIG__;
};

const withRuntimeConfig = (config: Record<string, unknown>, callback: () => void) => {
  const globalObject = globalThis as { __ALGOTRADER_RUNTIME_CONFIG__?: Record<string, unknown> };
  const previous = globalObject.__ALGOTRADER_RUNTIME_CONFIG__;
  globalObject.__ALGOTRADER_RUNTIME_CONFIG__ = config;
  try {
    callback();
  } finally {
    if (previous === undefined) {
      delete globalObject.__ALGOTRADER_RUNTIME_CONFIG__;
    } else {
      globalObject.__ALGOTRADER_RUNTIME_CONFIG__ = previous;
    }
  }
};

const withWindowLocation = (location: Partial<Location>, callback: () => void) => {
  const globalObject = globalThis as { window?: Partial<Window> };
  const previousWindow = globalObject.window;
  globalObject.window = {
    location: location as Location
  };
  try {
    callback();
  } finally {
    if (previousWindow === undefined) {
      delete globalObject.window;
    } else {
      globalObject.window = previousWindow;
    }
  }
};

import { getApiBaseUrl, resolveRequestUrl, resolveWsUrl } from './config.js';

resetRuntimeConfig();

withWindowLocation({protocol:'http:',host:'localhost:5173',origin:'http://localhost:5173'},()=>{
  assertEqual(resolveWsUrl('/ws/events?chart=%3Ar1%3A'),
    'ws://localhost:5173/ws/events?chart=%3Ar1%3A',
    'independent chart connections must keep query parameters outside the handshake path');
});
for(const wsBaseUrl of ['ws://localhost:8000/ws/events','http://localhost:8000/api']){
  withRuntimeConfig({wsBaseUrl},()=>assertEqual(resolveWsUrl('/ws/events?chart=pane-2'),
    'ws://localhost:8000/ws/events?chart=pane-2',
    'configured websocket endpoints must not duplicate paths or encode their query delimiter'));
}
withRuntimeConfig({wsBaseUrl:'wss://example.test/custom?tenant=test'},()=>{
  assertEqual(resolveWsUrl('/ws/events?chart=pane-3'),
    'wss://example.test/custom/ws/events?tenant=test&chart=pane-3',
    'chart identity must retain the configured websocket base query');
});

withWindowLocation(
  {
    protocol: 'http:',
    hostname: 'localhost',
    host: 'localhost:5173',
    port: '5173',
    origin: 'http://localhost:5173'
  },
  () => {
    assertEqual(
      getApiBaseUrl(),
      'http://localhost:5173',
      'should default API requests to the Vite dev server origin'
    );
    assertEqual(
      resolveRequestUrl('/orders'),
      'http://localhost:5173/orders',
      'should resolve API paths through same-origin Vite proxy by default'
    );
    assertEqual(
      resolveWsUrl('/ws/events'),
      'ws://localhost:5173/ws/events',
      'should resolve WebSocket paths through same-origin Vite proxy by default'
    );
  }
);

withRuntimeConfig({ wsBaseUrl: 'ws://localhost:8000/ws/events' }, () => {
  const resolved = resolveWsUrl('/ws/events');
  assertEqual(
    resolved,
    'ws://localhost:8000/ws/events',
    'should not duplicate the path when wsBaseUrl already includes the endpoint'
  );
});

withRuntimeConfig({ wsBaseUrl: 'ws://localhost:8000/custom' }, () => {
  const resolved = resolveWsUrl('/ws/events');
  assertEqual(
    resolved,
    'ws://localhost:8000/custom/ws/events',
    'should append the websocket path when wsBaseUrl points to a custom base path'
  );
});

withRuntimeConfig({ wsBaseUrl: 'http://localhost:8000/api' }, () => {
  const resolved = resolveWsUrl('/ws/events');
  assertEqual(
    resolved,
    'ws://localhost:8000/ws/events',
    'should convert http base url to websocket protocol with api suffix removed'
  );
});

resetRuntimeConfig();
