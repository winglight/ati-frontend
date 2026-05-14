import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import PanelCard from './PanelCard';
import { useAppSelector } from '@store/hooks';
import type { OrderItem } from '../types';
import {
  fetchSpecDeployments,
  fetchSpecPackages,
  startSpecDeployment,
  stopSpecDeployment,
  type SpecDeploymentSummary,
  type SpecPackageSummary
} from '@services/specApi';
import SpecStrategyDetailModal from '@components/modals/SpecStrategyDetailModal';
import styles from './SpecStrategiesPanel.module.css';

const DEFAULT_RUNTIME_PROFILE = 'strategy-spec-service-default';
const DEFAULT_RUNTIME_FAMILY = 'strategy-spec-service';
const LEGACY_RUNTIME_PROFILE = 'local-spec-runtime-0.1';

const formatRuntimeProfileLabel = (value?: string | null): string => {
  const normalized = typeof value === 'string' ? value.trim() : '';
  const profileKey =
    !normalized || normalized === LEGACY_RUNTIME_PROFILE ? DEFAULT_RUNTIME_PROFILE : normalized;
  if (profileKey === DEFAULT_RUNTIME_PROFILE) {
    return `${DEFAULT_RUNTIME_PROFILE} / ${DEFAULT_RUNTIME_FAMILY}`;
  }
  return profileKey;
};

type SpecStrategyCardView = {
  deployment: SpecDeploymentSummary;
  packageSummary: SpecPackageSummary | null;
  displayName: string;
  symbol: string;
  status: 'running' | 'stopped' | 'starting' | 'error';
  orderKeys: string[];
};

const formatDailyPnl = (value: number | null): string => {
  if (value === null || Number.isNaN(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

const formatDailyTrades = (value: number | null): string => {
  if (value === null || Number.isNaN(value)) {
    return '—';
  }
  return String(value);
};

const startOfToday = (): number => {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.getTime();
};

const resolveOrderTimestamp = (order: OrderItem): number | null => {
  const raw = order.executedAt ?? order.updatedAt ?? order.createdAt ?? null;
  if (!raw) {
    return null;
  }
  const timestamp = new Date(raw).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
};

const resolveOrderPnl = (order: OrderItem): number | null => {
  const candidates = [order.realizedPnl, order.pnl, order.unrealizedPnl];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
  }
  return null;
};

const formatTimestamp = (value?: string | null): string => {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', { hour12: false });
};

const normalizeOrderKey = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return normalized || null;
};

const resolveNumericValue = (source: Record<string, unknown> | null | undefined, keys: string[]): number | null => {
  if (!source) {
    return null;
  }
  for (const key of keys) {
    const candidate = source[key];
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
    if (typeof candidate === 'string') {
      const parsed = Number(candidate.trim());
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
};

const formatPrice = (value: number | null): string => {
  if (value === null || Number.isNaN(value)) {
    return '—';
  }
  const abs = Math.abs(value);
  const maximumFractionDigits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3;
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits });
};

function SpecStrategiesPanel() {
  const token = useAppSelector((state) => state.auth.token);
  const orders = useAppSelector((state) => state.orders.items);
  const [packages, setPackages] = useState<SpecPackageSummary[]>([]);
  const [deployments, setDeployments] = useState<SpecDeploymentSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyDeploymentId, setBusyDeploymentId] = useState<number | null>(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const refresh = useCallback(async () => {
    if (!token) {
      return;
    }
    const [nextPackages, nextDeployments] = await Promise.all([
      fetchSpecPackages(token),
      fetchSpecDeployments(token)
    ]);
    setPackages(nextPackages);
    setDeployments(nextDeployments);
    setError(null);
  }, [token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    void refresh().catch((nextError) => {
      setError(nextError instanceof Error ? nextError.message : '加载 SPEC 策略列表失败');
    });
  }, [refresh, token]);

  const packagesById = useMemo(() => {
    const map = new Map<number, SpecPackageSummary>();
    for (const item of packages) {
      map.set(item.id, item);
    }
    return map;
  }, [packages]);

  const specStrategies = useMemo<SpecStrategyCardView[]>(() => {
    return deployments.map((deployment) => {
      const packageSummary = packagesById.get(deployment.packageId) ?? null;
      const displayName =
        packageSummary?.name?.trim() || deployment.packageKey || `SPEC #${deployment.deploymentId}`;
      const symbol =
        deployment.symbolOverride?.trim() ||
        (typeof deployment.deploymentValidation?.symbolOverride === 'string'
          ? deployment.deploymentValidation.symbolOverride.trim()
          : '') ||
        '—';
      const orderKeys = [
        displayName,
        packageSummary?.packageKey ?? null,
        deployment.packageKey
      ]
        .map((item) => normalizeOrderKey(item ?? null))
        .filter((item): item is string => Boolean(item));
      return {
        deployment,
        packageSummary,
        displayName,
        symbol,
        status:
          deployment.status === 'running'
            ? 'running'
            : deployment.status === 'draft'
            ? 'stopped'
            : deployment.status === 'failed'
            ? 'error'
            : 'stopped',
        orderKeys
      };
    });
  }, [deployments, packagesById]);

  const strategyStats = useMemo(() => {
    const todayStart = startOfToday();
    const stats = new Map<number, { dailyPnl: number | null; dailyTrades: number | null }>();
    for (const item of specStrategies) {
      let dailyTrades = 0;
      let dailyPnl = 0;
      let pnlFound = false;
      for (const order of orders) {
        const strategyNameKey = normalizeOrderKey(order.strategyName ?? null);
        const strategyKey = normalizeOrderKey(order.strategy ?? null);
        const matches =
          (strategyNameKey !== null && item.orderKeys.includes(strategyNameKey)) ||
          (strategyKey !== null && item.orderKeys.includes(strategyKey));
        if (!matches) {
          continue;
        }
        const timestamp = resolveOrderTimestamp(order);
        if (timestamp === null || timestamp < todayStart) {
          continue;
        }
        dailyTrades += 1;
        const pnl = resolveOrderPnl(order);
        if (pnl !== null) {
          dailyPnl += pnl;
          pnlFound = true;
        }
      }
      stats.set(item.deployment.deploymentId, {
        dailyPnl: pnlFound ? dailyPnl : null,
        dailyTrades
      });
    }
    return stats;
  }, [orders, specStrategies]);

  const selectedStrategy = useMemo(
    () =>
      selectedDeploymentId == null
        ? null
        : specStrategies.find((item) => item.deployment.deploymentId === selectedDeploymentId) ?? null,
    [selectedDeploymentId, specStrategies]
  );

  const handleOpenDetail = useCallback((deploymentId: number) => {
    setSelectedDeploymentId(deploymentId);
    setModalOpen(true);
  }, []);

  const handleToggle = useCallback(
    async (deployment: SpecDeploymentSummary) => {
      if (!token) {
        return;
      }
      setBusyDeploymentId(deployment.deploymentId);
      try {
        const updated =
          deployment.status === 'running'
            ? await stopSpecDeployment(token, deployment.deploymentId)
            : await startSpecDeployment(token, deployment.deploymentId);
        setDeployments((current) =>
          current.map((item) => (item.deploymentId === updated.deploymentId ? updated : item))
        );
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : '更新 SPEC 运行状态失败');
      } finally {
        setBusyDeploymentId(null);
      }
    },
    [token]
  );

  const visibleStrategies = specStrategies;

  return (
    <>
      <PanelCard
        title="SPEC 策略列表"
        headerMeta={
          <div className={styles.headerControls}>
            <span className={styles.headerHint}>仅显示已部署的 SPEC v2 策略</span>
            <button type="button" className={styles.actionButton} onClick={() => void refresh()}>
              刷新
            </button>
          </div>
        }
      >
        {error ? <div className={styles.errorBanner}>{error}</div> : null}
        {visibleStrategies.length === 0 ? (
          <div className={styles.empty}>当前还没有已部署的 SPEC v2 策略。</div>
        ) : (
          <div className={styles.grid}>
            {visibleStrategies.map((item) => {
              const deployment = item.deployment;
              const stats = strategyStats.get(deployment.deploymentId) ?? {
                dailyPnl: null,
                dailyTrades: null
              };
              const isBusy = busyDeploymentId === deployment.deploymentId;
              const pnlClass =
                stats.dailyPnl === null
                  ? ''
                  : stats.dailyPnl >= 0
                  ? styles.valuePositive
                  : styles.valueNegative;
              const statusClass =
                item.status === 'running'
                  ? styles.statusRunning
                  : item.status === 'error'
                  ? styles.statusError
                  : styles.statusStopped;
              const statusLabel =
                item.status === 'running' ? '运行中' : item.status === 'error' ? '异常' : '已停止';
              const runtimeOverride = deployment.runtimeOverride ?? null;
              const validation = deployment.deploymentValidation ?? null;
              const takeProfit = resolveNumericValue(runtimeOverride, ['takeProfit', 'take_profit', 'tp', 'tp1']) ??
                resolveNumericValue(validation, ['takeProfit', 'take_profit', 'tp', 'tp1']);
              const stopLoss = resolveNumericValue(runtimeOverride, ['stopLoss', 'stop_loss', 'sl']) ??
                resolveNumericValue(validation, ['stopLoss', 'stop_loss', 'sl']);

              const handleCardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  handleOpenDetail(deployment.deploymentId);
                }
              };

              const handleToggleClick = (event: MouseEvent<HTMLButtonElement>) => {
                event.stopPropagation();
                void handleToggle(deployment);
              };

              const handleEditClick = (event: MouseEvent<HTMLButtonElement>) => {
                event.stopPropagation();
                handleOpenDetail(deployment.deploymentId);
              };

              return (
                <div
                  key={deployment.deploymentId}
                  className={styles.card}
                  onClick={() => handleOpenDetail(deployment.deploymentId)}
                  onKeyDown={handleCardKeyDown}
                  role="button"
                  tabIndex={0}
                >
                  <div className={styles.cardHeader}>
                    <div className={styles.titleGroup}>
                      <span className={styles.name}>{item.displayName}</span>
                      <div className={styles.meta}>
                        <span className={styles.symbol}>{item.symbol}</span>
                        <span className={styles.versionBadge}>{deployment.versionLabel}</span>
                      </div>
                    </div>
                    <span className={`${styles.statusBadge} ${statusClass}`}>{statusLabel}</span>
                  </div>
                  <div className={styles.metrics}>
                    <div className={styles.metricItem}>
                      <span className={styles.metricLabel}>日内 PnL</span>
                      <span className={`${styles.metricValue} ${pnlClass}`}>
                        {formatDailyPnl(stats.dailyPnl)}
                      </span>
                    </div>
                    <div className={styles.metricItem}>
                      <span className={styles.metricLabel}>日内交易次数</span>
                      <span className={styles.metricValue}>{formatDailyTrades(stats.dailyTrades)}</span>
                    </div>
                  </div>
                  <div className={styles.runtimeRow}>
                    <span className={styles.runtimeLabel}>Runtime: {formatRuntimeProfileLabel(deployment.runtimeProfileKey)}</span>
                    <span className={styles.runtimeTime}>启动 {formatTimestamp(deployment.startedAt)}</span>
                  </div>
                  <div className={styles.actionsRow}>
                    <div className={styles.exitColumn}>
                      <span>TP：<span className={`${styles.metricValue} ${styles.valuePositive}`}>{formatPrice(takeProfit)}</span></span>
                      <span>SL：<span className={`${styles.metricValue} ${styles.valueNegative}`}>{formatPrice(stopLoss)}</span></span>
                    </div>
                    <div className={styles.actionButtonsColumn}>
                      <button
                        type="button"
                        className={`${styles.actionButton} ${styles.subtleButton}`}
                        onClick={handleEditClick}
                      >
                        详情
                      </button>
                      <button
                        type="button"
                        className={`${styles.actionButton} ${styles.primaryButton}`}
                        onClick={handleToggleClick}
                        disabled={isBusy}
                      >
                        {isBusy ? '处理中...' : deployment.status === 'running' ? '停止' : '启动'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </PanelCard>
      <SpecStrategyDetailModal
        open={modalOpen}
        strategy={selectedStrategy}
        dailyStats={
          selectedStrategy
            ? strategyStats.get(selectedStrategy.deployment.deploymentId) ?? { dailyPnl: null, dailyTrades: null }
            : { dailyPnl: null, dailyTrades: null }
        }
        onClose={() => setModalOpen(false)}
        onRefresh={refresh}
        onDeploymentUpdated={(updated) => {
          setDeployments((current) =>
            current.map((item) => (item.deploymentId === updated.deploymentId ? updated : item))
          );
        }}
      />
    </>
  );
}

export default SpecStrategiesPanel;
