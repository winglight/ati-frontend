import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergePreviewEnvelopes, previewRecoveryEnvelope } from './previewRecovery';

describe('Screener Preview status recovery', () => {
  it('recovers completed output when the realtime terminal event was missed', () => {
    const envelope = previewRecoveryEnvelope({
      status: 'COMPLETED',
      counts: { stagesCompleted: 1 },
      stages: [{ output: { count: 2, top10: [{ symbol: 'AAPL' }] }, error: {} }]
    });
    assert.equal(envelope?.eventType, 'screener.preview.completed');
    assert.deepEqual(envelope?.lastStagePayload, { count: 2, top10: [{ symbol: 'AAPL' }] });
  });

  it('recovers a backend timeout as a failed terminal result', () => {
    const envelope = previewRecoveryEnvelope({
      status: 'FAILED',
      counts: { errorCode: 'screener_preview_stage_timeout' },
      stages: [{ output: {}, error: { code: 'screener_preview_stage_timeout' } }]
    });
    assert.equal(envelope?.eventType, 'screener.preview.failed');
    assert.deepEqual(envelope?.payload.error, { code: 'screener_preview_stage_timeout' });
  });

  it('does not treat a running snapshot as terminal', () => {
    assert.equal(previewRecoveryEnvelope({ status: 'RUNNING' }), null);
  });
});

it('keeps supplemental pushed rows when terminal recovery arrives later', () => {
  const recovery = {
    eventType: 'screener.preview.completed',
    payload: { count: 1 },
    lastStagePayload: {
      evaluated: [{ symbolKey: 'conid:1', enrichmentStatus: 'REFRESHING' }]
    }
  };
  const pushed = {
    eventType: 'screener.preview.enrichment.updated',
    payload: { symbolKey: 'conid:1' },
    lastStagePayload: {
      evaluated: [{ symbolKey: 'conid:1', enrichmentStatus: 'PARTIAL', price: 10 }]
    }
  };

  const merged = mergePreviewEnvelopes(recovery, pushed);

  assert.equal(merged?.eventType, 'screener.preview.completed');
  assert.deepEqual(merged?.payload, { count: 1 });
  assert.deepEqual(merged?.lastStagePayload, pushed.lastStagePayload);
});
