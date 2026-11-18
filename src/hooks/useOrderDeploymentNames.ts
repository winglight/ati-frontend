import {useEffect, useState} from 'react';
import type {OrderItem} from '@features/dashboard/types';
import {orderDeploymentId, orderStrategyName, type OrderDeploymentNames} from '@features/workbench/orderTablePresentation';
import {fetchSpecDeployments} from '@services/specApi';
import {readTradingSnapshot} from '@services/tradingSnapshots';
import {useAuthenticatedScope} from './useAuthenticatedScope';

const emptyNames: OrderDeploymentNames = {};

// Resolve legacy technical references by exact deployment ID, never by symbol.
// This is display enrichment only: order payloads and execution routing are unchanged.
export function useOrderDeploymentNames(orders: OrderItem[]): OrderDeploymentNames {
  const {scopeKey, getToken} = useAuthenticatedScope();
  const [catalog, setCatalog] = useState<{scope: string | null; names: OrderDeploymentNames}>({scope: null, names: emptyNames});
  const needsNames = orders.some(order => !orderStrategyName(order) && orderDeploymentId(order) != null);

  useEffect(() => {
    if (!scopeKey || !needsNames) return;
    const token = getToken();
    if (!token) return;
    let active = true;
    void readTradingSnapshot(scopeKey, 'deployments', () => fetchSpecDeployments(token)).then(deployments => {
      if (!active || !getToken()) return;
      const names: Record<number, string> = {};
      for (const deployment of deployments) {
        if (deployment.packageName?.trim()) names[deployment.deploymentId] = deployment.packageName.trim();
      }
      setCatalog({scope: scopeKey, names});
    }).catch(() => {
      // Keep the table usable when optional strategy metadata is unavailable.
      if (active && getToken()) setCatalog({scope: scopeKey, names: emptyNames});
    });
    return () => { active = false; };
  }, [getToken, needsNames, scopeKey]);

  return catalog.scope === scopeKey ? catalog.names : emptyNames;
}
