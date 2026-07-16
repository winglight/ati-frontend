const assert = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

import { BROKER_SWITCH_TOPICS } from './brokerRuntimeEvents.js';

const expected = [
  'broker.adapter.switch.started',
  'broker.adapter.switch.validating',
  'broker.adapter.switch.blocked',
  'broker.adapter.switch.restarting',
  'broker.adapter.switch.verifying',
  'broker.adapter.switch.rolling_back',
  'broker.adapter.switch.completed',
  'broker.adapter.switch.failed',
  'broker.adapter.changed'
];

assert(BROKER_SWITCH_TOPICS.length === expected.length, 'Broker WebSocket topic list should be complete');
assert(
  expected.every((topic, index) => BROKER_SWITCH_TOPICS[index] === topic),
  'Broker WebSocket topics should preserve the backend event contract order'
);

console.log('brokerRuntimeEvents tests passed');
