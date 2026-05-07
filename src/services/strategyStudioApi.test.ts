const assert = (condition: unknown, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

import {
  deployStrategyStudioSpec,
  fetchStrategyStudioPreset,
  fetchStrategyStudioPresets,
  fetchStrategyStudioRuntimeSummary,
  fetchStrategyStudioSpec,
  fetchStrategyStudioSpecDeployments,
  fetchStrategyStudioSpecSummary,
  installStrategyStudioPreset
} from './strategyStudioApi.js';

const originalFetch = globalThis.fetch;
const issuedRequests: Array<{ input: unknown; init?: RequestInit }> = [];

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  issuedRequests.push({ input, init });
  const url = String(input);
  if (url.includes('/strategy-studio/spec/deploy')) {
    return new Response(
      JSON.stringify({
        ok: true,
        deployment: {
          deploymentId: 'deploy-1',
          deployVersion: 3,
          workspaceId: 'ws-1',
          workflowId: 'wf-1',
          workflowName: 'Workflow 1',
          schemaVersion: '2020-12',
          specHash: 'hash-1',
          deployedAt: '2026-04-04T00:00:00Z',
          specDeployTopic: 'studio.spec.deploy',
          published: true
        },
        normalizedSpec: { kind: 'StrategySpec', metadata: { workflowId: 'wf-1' } },
        summary: {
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
        }
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (url.includes('/strategy-studio/spec/deployments')) {
    return new Response(JSON.stringify({ items: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  if (url.includes('/strategy-studio/runtime/summary')) {
    return new Response(
      JSON.stringify({
        workspaceId: 'ws-1',
        workflowId: 'wf-1',
        status: 'idle',
        dataStatus: { bars: 'ready' },
        objectSummaries: []
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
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
    return new Response(JSON.stringify({ items: [{ presetId: 'guardrailed_signal', name: 'Guardrailed Signal', version: '1.0.0', status: 'draft', requiresReview: true, tags: [], installCount: 2 }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  if (url.includes('/strategy-studio/presets/guardrailed_signal/install')) {
    return new Response(JSON.stringify({ presetId: 'guardrailed_signal', workflow: { workflowId: 'wf-preset-1', name: 'Guardrailed Signal', nodes: [], edges: [], executionProfile: {}, outputContract: { type: 'trade_signal_batch', publishable: true } }, sourceWorkspaceId: 'ws-1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  if (url.includes('/strategy-studio/presets/guardrailed_signal')) {
    return new Response(JSON.stringify({ preset: { presetId: 'guardrailed_signal', name: 'Guardrailed Signal', version: '1.0.0', lifecycle: {}, tags: [], parameters: {}, workflow: { workflowId: 'wf-template-1', name: 'Guardrailed Signal', nodes: [], edges: [], executionProfile: {}, outputContract: { type: 'trade_signal_batch', publishable: true } }, installCount: 2 }, presetYaml: 'preset:\\n  id: guardrailed_signal\\n' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  return new Response(JSON.stringify({ kind: 'StrategySpec', metadata: { workflowId: 'wf-1' } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}) as typeof fetch;

try {
  await fetchStrategyStudioSpec('token', { workspaceId: 'ws-1', workflowId: 'wf-1' });
  await fetchStrategyStudioSpecSummary('token', { workspaceId: 'ws-1', workflowId: 'wf-1' });
  await fetchStrategyStudioRuntimeSummary('token', { workspaceId: 'ws-1', workflowId: 'wf-1' });
  await fetchStrategyStudioSpecDeployments('token', { workspaceId: 'ws-1', workflowId: 'wf-1' });
  const presetListResponse = await fetchStrategyStudioPresets('token');
  const presetDetailResponse = await fetchStrategyStudioPreset('token', 'guardrailed_signal');
  const installResponse = await installStrategyStudioPreset('token', {
    presetId: 'guardrailed_signal',
    parameters: { symbol: 'MNQ' },
    workspaceId: 'ws-1'
  });
  const deployResponse = await deployStrategyStudioSpec('token', {
    workflowId: 'wf-1',
    changeNote: 'ship new stage graph',
    workspace: {
      workspaceId: 'ws-1',
      name: 'workspace',
      strategyName: 'strategy',
      watchlistSymbols: [],
      screener: {
        instrument: 'STK',
        locationCode: 'STK.US.MAJOR',
        abnormalOptionsActivity: true,
        monthlyChangeThresholdPct: 5,
        topCandidates: 10,
        shortlistSize: 3
      },
      technical: {
        primaryInterval: '1d',
        executionInterval: '5m',
        holdingPeriodDays: 5,
        allowLlmOverride: true
      },
      options: {
        targetDteDays: 7,
        maxDteDays: 10,
        minOpenInterest: 500,
        minVolume: 100,
        requireGammaLevels: true
      },
      signal: {
        channel: 'strategy_studio.trade_signals',
        strategyTemplate: 'stage_graph_spec',
        defaultQuantity: 1,
        mode: 'paper'
      },
      binding: {
        strategyId: null,
        strategyName: null,
        templateId: 'stage_graph_spec',
        online: false,
        lastSyncedAt: null
      },
      workflowNodes: [],
      stageRuns: {},
      workflowDefinitions: [],
      selectedWorkflowId: 'wf-1',
      workflowRuns: {}
    }
  });

  assert(issuedRequests.length === 8, 'strategyStudioApi should issue eight requests');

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

  const runtimeRequest = String(issuedRequests[2]?.input ?? '');
  assert(
    runtimeRequest.includes('/strategy-studio/runtime/summary?workspace_id=ws-1&workflow_id=wf-1'),
    'fetchStrategyStudioRuntimeSummary should encode workspace_id and workflow_id'
  );

  const deploymentsRequest = String(issuedRequests[3]?.input ?? '');
  assert(
    deploymentsRequest.includes('/strategy-studio/spec/deployments?workspace_id=ws-1&workflow_id=wf-1'),
    'fetchStrategyStudioSpecDeployments should encode workspace_id and workflow_id'
  );

  const presetListRequest = String(issuedRequests[4]?.input ?? '');
  assert(
    presetListRequest.endsWith('/strategy-studio/presets'),
    'fetchStrategyStudioPresets should target preset list endpoint'
  );

  const presetDetailRequest = String(issuedRequests[5]?.input ?? '');
  assert(
    presetDetailRequest.includes('/strategy-studio/presets/guardrailed_signal'),
    'fetchStrategyStudioPreset should target preset detail endpoint'
  );
  assert(presetDetailResponse.presetYaml?.includes('guardrailed_signal'), 'fetchStrategyStudioPreset should parse presetYaml');

  const installRequest = issuedRequests[6];
  const installUrl = String(installRequest?.input ?? '');
  const installBody = JSON.parse(typeof installRequest?.init?.body === 'string' ? installRequest.init.body : '{}') as Record<string, unknown>;
  assert(
    installUrl.includes('/strategy-studio/presets/guardrailed_signal/install'),
    'installStrategyStudioPreset should target preset install endpoint'
  );
  assert((installBody.parameters as Record<string, unknown>)?.symbol === 'MNQ', 'installStrategyStudioPreset should send parameters');
  assert(installResponse.workflow.workflowId === 'wf-preset-1', 'installStrategyStudioPreset should parse workflow response');
  assert(presetListResponse.items[0]?.presetId === 'guardrailed_signal', 'fetchStrategyStudioPresets should parse preset list');

  const deployRequest = issuedRequests[7];
  const deployUrl = String(deployRequest?.input ?? '');
  const deployBody = JSON.parse(typeof deployRequest?.init?.body === 'string' ? deployRequest.init.body : '{}') as Record<string, unknown>;
  assert(
    deployUrl.includes('/strategy-studio/spec/deploy'),
    'deployStrategyStudioSpec should target spec deploy endpoint'
  );
  assert(deployBody.workflowId === 'wf-1', 'deployStrategyStudioSpec should send workflowId');
  assert(deployBody.changeNote === 'ship new stage graph', 'deployStrategyStudioSpec should send changeNote');
  assert(deployResponse.deployment.deployVersion === 3, 'deployStrategyStudioSpec should parse deploy response');
} finally {
  globalThis.fetch = originalFetch;
}

console.log('strategyStudioApi spec endpoints tests passed');
