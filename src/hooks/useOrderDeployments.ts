import { useEffect, useState } from 'react';
import { fetchSpecDeployments, mapSpecDeploymentSummary, type SpecDeploymentSummary } from '@services/specApi';
import { subscribeWebSocket } from '@services/websocketHub';
import { readTradingSnapshot, updateTradingSnapshot } from '@services/tradingSnapshots';
import { useAuthenticatedScope } from './useAuthenticatedScope';

interface DeploymentCatalog {
  scope: string | null;
  items: SpecDeploymentSummary[];
  unavailable: boolean;
}

const emptyCatalog: DeploymentCatalog = { scope: null, items: [], unavailable: false };
const topics = ['strategy_spec.runtime', 'strategy_spec.catalog'];

export function useOrderDeployments(enabled: boolean) {
  const { scopeKey, getToken } = useAuthenticatedScope();
  const [catalog, setCatalog] = useState(emptyCatalog);

  useEffect(() => {
    if (!scopeKey || !enabled) return;
    let active = true;
    let opened = false;
    let readAgain = false;
    let pendingUpdates: Map<number, SpecDeploymentSummary> | null = null;

    const refresh = async (force = true) => {
      if (pendingUpdates) {
        readAgain = true;
        return;
      }
      const token = getToken();
      if (!token) return;
      const updates = new Map<number, SpecDeploymentSummary>();
      pendingUpdates = updates;
      try {
        const deployments = await readTradingSnapshot(scopeKey, 'deployments', () => fetchSpecDeployments(token), force);
        const items = new Map(deployments.map(item => [item.deploymentId, item]));
        for (const [id, item] of updates) items.set(id, item);
        if (active && getToken()) setCatalog({ scope: scopeKey, items: Array.from(items.values()), unavailable: false });
      } catch {
        if (active && getToken()) {
          setCatalog(current => ({ scope: scopeKey, items: current.scope === scopeKey ? current.items : [], unavailable: true }));
        }
      } finally {
        pendingUpdates = null;
        if (active && readAgain) {
          readAgain = false;
          void refresh();
        }
      }
    };

    const subscription = subscribeWebSocket({
      name: 'order-deployments',
      path: '/ws/events',
      tokenProvider: getToken,
      onOpen: () => {
        if (!active) return;
        subscription.send({ action: 'subscribe', topics, include_runtime_snapshot: false });
        if (opened) void refresh();
        opened = true;
      },
      onMessage: raw => {
        let event: { type?: string; event?: string; payload?: { deploymentId?: number; deployment?: unknown } };
        try { event = JSON.parse(raw); } catch { return; }
        if (!active || !getToken() || event?.type !== 'event') return;
        if (event.event === 'strategy_spec.catalog' && event.payload?.deploymentId) {
          void refresh();
        }
        if (event.event !== 'strategy_spec.runtime') return;
        const updated = mapSpecDeploymentSummary(event.payload?.deployment);
        if (!updated) return;
        pendingUpdates?.set(updated.deploymentId, updated);
        updateTradingSnapshot<SpecDeploymentSummary[]>(scopeKey, 'deployments', previous =>
          previous && [...previous.filter(item => item.deploymentId !== updated.deploymentId), updated]);
        setCatalog(current => {
          const previous = current.scope === scopeKey ? current : emptyCatalog;
          const items = previous.items.filter(item => item.deploymentId !== updated.deploymentId);
          return { ...previous, scope: scopeKey, items: [...items, updated] };
        });
      }
    });
    void refresh(false);
    return () => {
      active = false;
      subscription.send({ action: 'unsubscribe', topics });
      subscription.dispose();
    };
  }, [enabled, getToken, scopeKey]);

  return catalog.scope === scopeKey ? catalog : emptyCatalog;
}
