import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSpecRuntimeBlockingError } from './specRuntimeError';

test('resolves a backend-owned deployment blocking error', () => {
  assert.deepEqual(
    resolveSpecRuntimeBlockingError({
      runtimeBlockingError: {
        code: 'workflow_validation_failed',
        message: 'Workflow validation failed.',
        messageZh: '工作流校验失败。',
        detail: 'nodes[6].inputs.features: input alias is required',
        guidance: 'Fix and publish the workflow.',
        guidanceZh: '请修复并发布工作流。',
        occurredAt: '2026-08-31T00:00:00+00:00'
      }
    }),
    {
      code: 'workflow_validation_failed',
      message: 'Workflow validation failed.',
      messageZh: '工作流校验失败。',
      detail: 'nodes[6].inputs.features: input alias is required',
      guidance: 'Fix and publish the workflow.',
      guidanceZh: '请修复并发布工作流。',
      occurredAt: '2026-08-31T00:00:00+00:00'
    }
  );
});

test('does not infer a blocking error from unrelated runtime state', () => {
  assert.equal(resolveSpecRuntimeBlockingError({ subscriptionRecovery: { status: 'queued' } }), null);
});
