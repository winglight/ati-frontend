export const BROKER_SWITCH_TOPICS = [
  'broker.adapter.switch.started',
  'broker.adapter.switch.validating',
  'broker.adapter.switch.blocked',
  'broker.adapter.switch.restarting',
  'broker.adapter.switch.verifying',
  'broker.adapter.switch.rolling_back',
  'broker.adapter.switch.completed',
  'broker.adapter.switch.failed',
  'broker.adapter.changed'
] as const;
