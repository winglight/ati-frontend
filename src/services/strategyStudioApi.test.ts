const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import {
  fetchStrategyStudioPreset,
  fetchStrategyStudioPresets,
  fetchStrategyStudioSpec,
  fetchStrategyStudioSpecSummary,
  installStrategyStudioPreset
} from './strategyStudioApi.js';

const originalFetch = globalThis.fetch;
const issuedRequests: Array<{ input: unknown; init?: RequestInit }> = [];

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  issuedRequests.push({ input, init });
  const url = String(input);
  if (url.includes('/strategy-studio/spec/summary')) {
    return new Response(
      JSON.stringify({
        workspaceId: 'ws-1',
        workflowId: 'wf-1',
        workflowName: 'Workflow 1',
        schemaVersion: '2020-12',
        specHash: 'hash-1',
        subscriptions: [],
        nodes: [],
        mountedRisk: {
          strategyRuleCount: 0,
          assetRuleCount: 0,
          globalRuleCount: 0,
          strategyRules: [],
          assetRules: [],
          globalRules: []
        },
        executionWiring: {}
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (url.endsWith('/strategy-studio/presets')) {
    return new Response(
      JSON.stringify({
        items: [
          {
            presetId: 'guardrailed_signal',
            name: 'Guardrailed Signal',
            version: '1.0.0',
            status: 'draft',
            requiresReview: true,
            tags: [],
            installCount: 2
          }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (url.includes('/strategy-studio/presets/guardrailed_signal/install')) {
    return new Response(
      JSON.stringify({
        presetId: 'guardrailed_signal',
        workflow: {
          workflowId: 'wf-preset-1',
          name: 'Guardrailed Signal',
          nodes: [],
          edges: [],
          executionProfile: {},
          outputContract: { type: 'trade_signal_batch', publishable: true }
        },
        sourceWorkspaceId: 'ws-1'
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (url.includes('/strategy-studio/presets/guardrailed_signal')) {
    return new Response(
      JSON.stringify({
        preset: {
          presetId: 'guardrailed_signal',
          name: 'Guardrailed Signal',
          version: '1.0.0',
          lifecycle: {},
          tags: [],
          parameters: {},
          workflow: {
            workflowId: 'wf-template-1',
            name: 'Guardrailed Signal',
            nodes: [],
            edges: [],
            executionProfile: {},
            outputContract: { type: 'trade_signal_batch', publishable: true }
          },
          installCount: 2
        },
        presetYaml: 'preset:\n  id: guardrailed_signal\n'
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  return new Response(JSON.stringify({ kind: 'StrategySpec', metadata: { workflowId: 'wf-1' } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}) as typeof fetch;

try {
  await fetchStrategyStudioSpec('token', { workspaceId: 'ws-1', workflowId: 'wf-1' });
  await fetchStrategyStudioSpecSummary('token', { workspaceId: 'ws-1', workflowId: 'wf-1' });
  const presetListResponse = await fetchStrategyStudioPresets('token');
  const presetDetailResponse = await fetchStrategyStudioPreset('token', 'guardrailed_signal');
  const installResponse = await installStrategyStudioPreset('token', {
    presetId: 'guardrailed_signal',
    parameters: { symbol: 'MNQ' },
    workspaceId: 'ws-1'
  });

  assert(issuedRequests.length === 5, 'strategyStudioApi should issue five requests');

  const specRequest = String(issuedRequests[0]?.input ?? '');
  assert(
    specRequest.includes('/strategy-studio/spec?workspace_id=ws-1&workflow_id=wf-1'),
    'fetchStrategyStudioSpec should encode workspace_id and workflow_id'
  );

  const summaryRequest = String(issuedRequests[1]?.input ?? '');
  assert(
    summaryRequest.includes('/strategy-studio/spec/summary?workspace_id=ws-1&workflow_id=wf-1'),
    'fetchStrategyStudioSpecSummary should encode workspace_id and workflow_id'
  );

  const presetListRequest = String(issuedRequests[2]?.input ?? '');
  assert(
    presetListRequest.endsWith('/strategy-studio/presets'),
    'fetchStrategyStudioPresets should target preset list endpoint'
  );

  const presetDetailRequest = String(issuedRequests[3]?.input ?? '');
  assert(
    presetDetailRequest.includes('/strategy-studio/presets/guardrailed_signal'),
    'fetchStrategyStudioPreset should target preset detail endpoint'
  );
  assert(presetDetailResponse.presetYaml?.includes('guardrailed_signal'), 'fetchStrategyStudioPreset should parse presetYaml');

  const installRequest = issuedRequests[4];
  const installUrl = String(installRequest?.input ?? '');
  const installBody = JSON.parse(typeof installRequest?.init?.body === 'string' ? installRequest.init.body : '{}') as Record<string, unknown>;
  assert(
    installUrl.includes('/strategy-studio/presets/guardrailed_signal/install'),
    'installStrategyStudioPreset should target preset install endpoint'
  );
  assert((installBody.parameters as Record<string, unknown>)?.symbol === 'MNQ', 'installStrategyStudioPreset should send parameters');
  assert(installResponse.workflow.workflowId === 'wf-preset-1', 'installStrategyStudioPreset should parse workflow response');
  assert(presetListResponse.items[0]?.presetId === 'guardrailed_signal', 'fetchStrategyStudioPresets should parse preset list');
} finally {
  globalThis.fetch = originalFetch;
}

console.log('strategyStudioApi spec endpoints tests passed');
