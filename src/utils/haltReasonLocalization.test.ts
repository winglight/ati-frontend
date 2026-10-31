import assert from 'node:assert/strict';
import { it } from 'node:test';
import { localizeHaltReason, formatRemainingDuration } from './notificationLocalization';

it('localizes every matched condition in a persisted multi-rule reason', () => {
  const text = localizeHaltReason('回撤率 6.00% ≥ 阈值 5.00%；当日PnL -205.11 ≤ 阈值 -180.00；连续亏损笔数 3.00 ≥ 阈值 2.00；连续亏损天数 2.00 ≥ 阈值 2.00', 'en');
  assert.doesNotMatch(text, /[\u3400-\u9fff]/);
  assert.match(text, /-205.11/);
  assert.match(text, /6.00%/);
  assert.doesNotMatch(localizeHaltReason('账户停交易保护仍在生效', 'en'), /[\u3400-\u9fff]/);
  assert.equal(formatRemainingDuration(169560, 'en'), '1d 23h 6m');
});
