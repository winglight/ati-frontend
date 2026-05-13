import { useEffect, useMemo, useState } from 'react';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import { useAppSelector } from '@store/hooks';
import PageHeader from './components/PageHeader';
import pageStyles from './PageLayout.module.css';
import styles from './SpecRuntimePage.module.css';
import {
  checkSpecPackageUpdates,
  createSpecPackageFromSpec,
  createSpecDeployment,
  fetchSpecDeployment,
  fetchSpecDeployments,
  fetchSpecPackageDetail,
  fetchSpecPackages,
  fetchSpecPerformanceSummary,
  fetchSpecRuntimeEvents,
  fetchSpecRuntimeSummary,
  fetchSpecVersionBundle,
  importSpecBundle,
  installSpecPackageUpdate,
  saveSpecVersionBundle,
  startSpecDeployment,
  stopSpecDeployment,
  type SpecBundle,
  type SpecDeploymentSummary,
  type SpecPackageDetailResponse,
  type SpecPackageSummary,
  type SpecPerformanceSummaryResponse,
  type SpecRuntimeEventSummary,
  type SpecRuntimeSummaryResponse,
  type SpecStrategyDocument,
  type SpecUpdateCheckItem
} from '@services/specApi';

const DEFAULT_RUNTIME_PROFILE = 'algo-trader-local-default';

const formatDateTime = (value?: string | null): string => {
  if (!value) {
    return '未记录';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', { hour12: false });
};

const formatJson = (value: unknown): string => JSON.stringify(value ?? {}, null, 2);

const buildDefaultSpecDocument = (seed: {
  workflowId: string;
  name: string;
  tags: string[];
}): SpecStrategyDocument => ({
  apiVersion: 'winglight.trade/v0',
  kind: 'StrategySpec',
  metadata: {
    workflowId: seed.workflowId,
    name: seed.name,
    schemaVersion: '2020-12',
    tags: seed.tags
  },
  dataSubscriptionSpec: {
    subscriptions: []
  },
  historicalStorageSpec: {
    rootPath: 'data/market-data',
    partitioning: 'natural_month',
    filenamePattern: '{yyyymm}_{symbol}_{timeframe}.parquet',
    enforceFullMonthForPast: true,
    allowCurrentMonthIncremental: true
  },
  realtimeCacheSpec: {
    rules: []
  },
  codeInjectionSpec: {
    plugins: []
  },
  stageGraphSpec: {
    nodes: [],
    edges: [],
    outputNodeId: null
  },
  riskManagementSpec: {
    strategyRules: [],
    assetRules: [],
    globalRules: []
  },
  executionWiringSpec: {
    specDeployTopic: 'studio.spec.deploy',
    riskScoreTopic: 'risk.score',
    exitSignalTopic: 'risk.exit',
    orderIntentRoute: '/orders/intent',
    exitSignalRoute: '/orders/exit',
    marketDataTopicPrefix: 'md',
    marketDataCacheKeyPrefix: 'md',
    barsTopicTemplate: 'md.bar.{symbol}.{timeframe}',
    tickerTopicTemplate: 'md.ticker.{symbol}',
    domTopicTemplate: 'md.dom.{symbol}',
    barsCacheKeyTemplate: 'md:bars:{symbol}:{timeframe}',
    tickerCacheKeyTemplate: 'md:ticker:{symbol}',
    domCacheKeyTemplate: 'md:dom:{symbol}'
  }
});

function SpecRuntimePage() {
  const token = useAppSelector((state) => state.auth.token);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [packages, setPackages] = useState<SpecPackageSummary[]>([]);
  const [deployments, setDeployments] = useState<SpecDeploymentSummary[]>([]);
  const [runtimeSummary, setRuntimeSummary] = useState<SpecRuntimeSummaryResponse | null>(null);
  const [performanceSummary, setPerformanceSummary] = useState<SpecPerformanceSummaryResponse | null>(null);
  const [runtimeEvents, setRuntimeEvents] = useState<SpecRuntimeEventSummary[]>([]);
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<number | null>(null);
  const [packageDetail, setPackageDetail] = useState<SpecPackageDetailResponse | null>(null);
  const [deploymentDetail, setDeploymentDetail] = useState<SpecDeploymentSummary | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);
  const [cloudBaseUrl, setCloudBaseUrl] = useState('http://127.0.0.1:8112');
  const [updateChannel, setUpdateChannel] = useState('stable');
  const [updateItems, setUpdateItems] = useState<SpecUpdateCheckItem[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | 'import'>('create');
  const [importOverwriteExisting, setImportOverwriteExisting] = useState(false);
  const [importBundleText, setImportBundleText] = useState('{\n  "manifest": {},\n  "normalizedSpec": {},\n  "compiledSpec": {},\n  "uiLayout": {},\n  "compileDiagnostics": {},\n  "simulationSummary": {},\n  "releaseMetadata": {},\n  "compatibilityReports": []\n}');
  const [editBundleText, setEditBundleText] = useState('');
  const [createForm, setCreateForm] = useState(() => {
    const initialTags = ['spec', 'local'];
    return {
      packageKey: 'sample-spec-package',
      versionLabel: 'v1',
      name: 'Sample SPEC Strategy',
      description: 'New local SPEC package',
      tagsText: initialTags.join(', '),
      releaseNotes: '',
      specJson: formatJson(
        buildDefaultSpecDocument({
          workflowId: 'sample-spec-workflow',
          name: 'Sample SPEC Strategy',
          tags: initialTags
        })
      )
    };
  });
  const [deploymentForm, setDeploymentForm] = useState({
    versionId: 0,
    runtimeProfileKey: DEFAULT_RUNTIME_PROFILE,
    symbolOverride: '',
    runtimeOverride: '{}'
  });

  const refreshOverview = async (authToken: string) => {
    const [nextPackages, nextDeployments, nextRuntimeSummary, nextPerformanceSummary] = await Promise.all([
      fetchSpecPackages(authToken),
      fetchSpecDeployments(authToken),
      fetchSpecRuntimeSummary(authToken),
      fetchSpecPerformanceSummary(authToken)
    ]);
    setPackages(nextPackages);
    setDeployments(nextDeployments);
    setRuntimeSummary(nextRuntimeSummary);
    setPerformanceSummary(nextPerformanceSummary);
    setSelectedPackageId((current) => current ?? nextPackages[0]?.id ?? null);
    setSelectedDeploymentId((current) => current ?? nextDeployments[0]?.deploymentId ?? null);
  };

  const refreshAll = async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await refreshOverview(token);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '加载 SPEC Runtime 失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshAll();
  }, [token]);

  useEffect(() => {
    if (!token || selectedPackageId == null) {
      setPackageDetail(null);
      setUpdateItems([]);
      return;
    }
    let active = true;
    void fetchSpecPackageDetail(token, selectedPackageId)
      .then((detail) => {
        if (!active) {
          return;
        }
        setPackageDetail(detail);
        setSelectedVersionId((current) =>
          current && detail.versions.some((item) => item.id === current) ? current : detail.versions[0]?.id ?? null
        );
        setDeploymentForm((current) => ({
          ...current,
          versionId: detail.versions.some((item) => item.id === current.versionId)
            ? current.versionId
            : detail.versions[0]?.id || 0
        }));
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 package 详情失败');
      });
    return () => {
      active = false;
    };
  }, [selectedPackageId, token]);

  useEffect(() => {
    if (!token || selectedDeploymentId == null) {
      setDeploymentDetail(null);
      setRuntimeEvents([]);
      return;
    }
    let active = true;
    void Promise.all([
      fetchSpecDeployment(token, selectedDeploymentId),
      fetchSpecRuntimeEvents(token, { deploymentId: selectedDeploymentId, limit: 20 })
    ])
      .then(([detail, events]) => {
        if (!active) {
          return;
        }
        setDeploymentDetail(detail);
        setRuntimeEvents(events);
      })
      .catch((nextError) => {
        if (!active) {
          return;
        }
        setError(nextError instanceof Error ? nextError.message : '加载 deployment 详情失败');
      });
    return () => {
      active = false;
    };
  }, [selectedDeploymentId, token]);

  const selectedPackage = useMemo(
    () => packages.find((item) => item.id === selectedPackageId) ?? null,
    [packages, selectedPackageId]
  );
  const selectedVersion = useMemo(
    () => packageDetail?.versions.find((item) => item.id === selectedVersionId) ?? null,
    [packageDetail, selectedVersionId]
  );

  const activeDeploymentCount = runtimeSummary?.activeDeploymentCount ?? performanceSummary?.activeDeploymentCount ?? 0;
  const versionCount = packageDetail?.versions.length ?? performanceSummary?.versionCount ?? 0;

  const handleCheckUpdates = async () => {
    if (!token || selectedPackageId == null || !cloudBaseUrl.trim()) {
      return;
    }
    setBusyAction('check-updates');
    setFeedback(null);
    try {
      const items = await checkSpecPackageUpdates(token, selectedPackageId, cloudBaseUrl.trim(), updateChannel.trim() || undefined);
      setUpdateItems(items);
      setFeedback(items[0]?.hasUpdate ? '已获取云端版本对比。' : '当前没有可安装更新。');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '检查更新失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallUpdate = async (targetVersionLabel?: string | null) => {
    if (!token || selectedPackageId == null || !cloudBaseUrl.trim()) {
      return;
    }
    setBusyAction('install-update');
    setFeedback(null);
    try {
      await installSpecPackageUpdate(token, selectedPackageId, {
        cloudBaseUrl: cloudBaseUrl.trim(),
        channel: updateChannel.trim() || undefined,
        targetVersionLabel: targetVersionLabel ?? undefined,
        overwriteExisting: true
      });
      setFeedback('更新包已导入本地版本库。');
      await refreshOverview(token);
      const detail = await fetchSpecPackageDetail(token, selectedPackageId);
      setPackageDetail(detail);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '安装更新失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateDeployment = async () => {
    if (!token || selectedPackageId == null || deploymentForm.versionId <= 0) {
      return;
    }
    setBusyAction('create-deployment');
    setFeedback(null);
    try {
      const runtimeOverride = JSON.parse(deploymentForm.runtimeOverride || '{}') as Record<string, unknown>;
      const created = await createSpecDeployment(token, {
        packageId: selectedPackageId,
        versionId: deploymentForm.versionId,
        runtimeProfileKey: deploymentForm.runtimeProfileKey.trim() || DEFAULT_RUNTIME_PROFILE,
        symbolOverride: deploymentForm.symbolOverride.trim() || null,
        runtimeOverride
      });
      setFeedback(`已创建 deployment #${created.deploymentId}。`);
      await refreshOverview(token);
      setSelectedDeploymentId(created.deploymentId);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '创建 deployment 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateSpec = async () => {
    if (!token) {
      return;
    }
    setBusyAction('create-spec');
    setError(null);
    setFeedback(null);
    try {
      const tags = createForm.tagsText
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      const normalizedSpec = JSON.parse(createForm.specJson) as SpecStrategyDocument;
      const response = await createSpecPackageFromSpec(token, {
        packageKey: createForm.packageKey.trim(),
        versionLabel: createForm.versionLabel.trim(),
        name: createForm.name.trim(),
        description: createForm.description.trim() || null,
        tags,
        releaseNotes: createForm.releaseNotes.trim() || null,
        normalizedSpec,
        overwriteExisting: false
      });
      setFeedback(`已创建 SPEC package ${response.package.packageKey} / ${response.version.versionLabel}。`);
      await refreshOverview(token);
      setSelectedPackageId(response.package.id);
      setSelectedVersionId(response.version.id);
      setEditorMode('edit');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '创建 SPEC 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadVersionBundle = async () => {
    if (!token || selectedVersionId == null) {
      return;
    }
    setBusyAction('load-bundle');
    setError(null);
    setFeedback(null);
    try {
      const response = await fetchSpecVersionBundle(token, selectedVersionId);
      setEditBundleText(formatJson(response.bundle));
      setEditorMode('edit');
      setFeedback(`已加载 version #${selectedVersionId} 的 bundle。`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '加载 bundle 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveVersionBundle = async () => {
    if (!token || selectedVersionId == null) {
      return;
    }
    setBusyAction('save-bundle');
    setError(null);
    setFeedback(null);
    try {
      const bundle = JSON.parse(editBundleText) as SpecBundle;
      const response = await saveSpecVersionBundle(token, selectedVersionId, bundle);
      setFeedback(`已保存 ${response.package.packageKey} / ${response.version.versionLabel}。`);
      await refreshOverview(token);
      setSelectedPackageId(response.package.id);
      setSelectedVersionId(response.version.id);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存 bundle 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportBundle = async () => {
    if (!token) {
      return;
    }
    setBusyAction('import-bundle');
    setError(null);
    setFeedback(null);
    try {
      const bundle = JSON.parse(importBundleText) as SpecBundle;
      const response = await importSpecBundle(token, bundle, 'inline_json', importOverwriteExisting);
      setFeedback(`已导入 ${response.summary.packageKey} / ${response.summary.versionLabel}。`);
      await refreshOverview(token);
      const nextPackage = await fetchSpecPackages(token);
      const target = nextPackage.find((item) => item.packageKey === response.summary.packageKey) ?? null;
      if (target) {
        setSelectedPackageId(target.id);
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '导入 bundle 失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransitionDeployment = async (action: 'start' | 'stop') => {
    if (!token || selectedDeploymentId == null) {
      return;
    }
    setBusyAction(action);
    setFeedback(null);
    try {
      const nextDetail =
        action === 'start'
          ? await startSpecDeployment(token, selectedDeploymentId)
          : await stopSpecDeployment(token, selectedDeploymentId);
      setDeploymentDetail(nextDetail);
      setFeedback(action === 'start' ? 'Deployment 已启动。' : 'Deployment 已停止。');
      await refreshOverview(token);
      const events = await fetchSpecRuntimeEvents(token, { deploymentId: selectedDeploymentId, limit: 20 });
      setRuntimeEvents(events);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : `执行 ${action} 失败`);
    } finally {
      setBusyAction(null);
    }
  };

  if (!token) {
    return <LoadingIndicator message="正在检查登录状态..." />;
  }

  if (loading && packages.length === 0 && deployments.length === 0) {
    return <LoadingIndicator message="正在加载 SPEC Runtime..." />;
  }

  if (error && packages.length === 0 && deployments.length === 0) {
    return <RouteError status={500} message={error} />;
  }

  return (
    <div className={pageStyles.page}>
      <PageHeader
        title="SPEC Runtime"
        description="本地 SPEC package、deployment、runtime events 和 performance 的统一工作台。"
        actions={[{ label: 'Refresh', variant: 'outline', onClick: () => void refreshAll(), disabled: loading }]}
        headerMeta={error ? <span className={styles.feedbackError}>{error}</span> : null}
      />

      <div className={styles.page}>
        <section className={styles.panel}>
          <div className={styles.statsRow}>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>Packages</div>
              <div className={styles.statValue}>{runtimeSummary?.packageCount ?? packages.length}</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>Versions</div>
              <div className={styles.statValue}>{versionCount}</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>Deployments</div>
              <div className={styles.statValue}>{runtimeSummary?.deploymentCount ?? deployments.length}</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statLabel}>Active</div>
              <div className={styles.statValue}>{activeDeploymentCount}</div>
            </div>
          </div>
        </section>

        <div className={styles.layout}>
          <aside className={styles.sidebar}>
            <section className={`${styles.panel} ${styles.panelTight}`}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>SPEC Packages</h2>
                  <p className={styles.sectionHint}>先选 package，再查看版本与更新状态。</p>
                </div>
                <button type="button" className={styles.secondaryButton} onClick={() => setEditorMode('create')}>
                  New SPEC
                </button>
              </div>
              <div className={styles.list}>
                {packages.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.listButton} ${item.id === selectedPackageId ? styles.listButtonActive : ''}`}
                    onClick={() => {
                      setSelectedPackageId(item.id);
                      setUpdateItems([]);
                      setFeedback(null);
                    }}
                  >
                    <span className={styles.listTitle}>{item.name}</span>
                    <span className={styles.listMeta}>
                      {item.packageKey} · {item.latestVersionLabel ?? '未发布版本'}
                    </span>
                  </button>
                ))}
                {packages.length === 0 ? <div className={styles.empty}>本地还没有导入任何 SPEC package。</div> : null}
              </div>
            </section>

            <section className={`${styles.panel} ${styles.panelTight}`}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>Deployments</h2>
                  <p className={styles.sectionHint}>查看当前部署、启动或停止本地运行实例。</p>
                </div>
              </div>
              <div className={styles.list}>
                {deployments.map((item) => (
                  <button
                    key={item.deploymentId}
                    type="button"
                    className={`${styles.listButton} ${item.deploymentId === selectedDeploymentId ? styles.listButtonActive : ''}`}
                    onClick={() => setSelectedDeploymentId(item.deploymentId)}
                  >
                    <span className={styles.listTitle}>#{item.deploymentId} · {item.packageKey}</span>
                    <span className={styles.listMeta}>
                      {item.versionLabel} · {item.runtimeProfileKey} · {item.status}
                    </span>
                  </button>
                ))}
                {deployments.length === 0 ? <div className={styles.empty}>还没有创建 deployment。</div> : null}
              </div>
            </section>
          </aside>

          <main className={styles.main}>
            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>SPEC Editor</h2>
                  <p className={styles.sectionHint}>支持新建 raw spec、加载已安装 bundle 覆盖编辑，以及导入外部 bundle。</p>
                </div>
                <div className={styles.toolbar}>
                  <button type="button" className={styles.secondaryButton} onClick={() => setEditorMode('create')}>Create</button>
                  <button type="button" className={styles.secondaryButton} onClick={() => setEditorMode('edit')}>Edit</button>
                  <button type="button" className={styles.secondaryButton} onClick={() => setEditorMode('import')}>Import</button>
                </div>
              </div>

              {editorMode === 'create' ? (
                <div className={styles.stack}>
                  <div className={styles.fieldRow}>
                    <input className={styles.input} value={createForm.packageKey} onChange={(event) => setCreateForm((current) => ({ ...current, packageKey: event.target.value }))} placeholder="package key" />
                    <input className={styles.input} value={createForm.versionLabel} onChange={(event) => setCreateForm((current) => ({ ...current, versionLabel: event.target.value }))} placeholder="version label" />
                  </div>
                  <div className={styles.fieldRow}>
                    <input className={styles.input} value={createForm.name} onChange={(event) => setCreateForm((current) => ({ ...current, name: event.target.value }))} placeholder="name" />
                    <input className={styles.input} value={createForm.tagsText} onChange={(event) => setCreateForm((current) => ({ ...current, tagsText: event.target.value }))} placeholder="tags" />
                  </div>
                  <div className={styles.fieldRow}>
                    <input className={styles.input} value={createForm.description} onChange={(event) => setCreateForm((current) => ({ ...current, description: event.target.value }))} placeholder="description" />
                    <input className={styles.input} value={createForm.releaseNotes} onChange={(event) => setCreateForm((current) => ({ ...current, releaseNotes: event.target.value }))} placeholder="release notes" />
                  </div>
                  <textarea className={styles.textarea} value={createForm.specJson} onChange={(event) => setCreateForm((current) => ({ ...current, specJson: event.target.value }))} placeholder="normalizedSpec JSON" />
                  <div className={styles.buttonRow}>
                    <button type="button" className={styles.primaryButton} onClick={() => void handleCreateSpec()} disabled={busyAction === 'create-spec'}>
                      Create SPEC Package
                    </button>
                  </div>
                </div>
              ) : null}

              {editorMode === 'edit' ? (
                <div className={styles.stack}>
                  <div className={styles.toolbar}>
                    <select
                      className={styles.select}
                      value={selectedVersionId ?? 0}
                      onChange={(event) => setSelectedVersionId(Number(event.target.value) || null)}
                    >
                      <option value={0}>选择 version</option>
                      {(packageDetail?.versions ?? []).map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.versionLabel}
                        </option>
                      ))}
                    </select>
                    <button type="button" className={styles.secondaryButton} onClick={() => void handleLoadVersionBundle()} disabled={!selectedVersion || busyAction === 'load-bundle'}>
                      Load Bundle
                    </button>
                    <button type="button" className={styles.primaryButton} onClick={() => void handleSaveVersionBundle()} disabled={!selectedVersion || !editBundleText.trim() || busyAction === 'save-bundle'}>
                      Save Version
                    </button>
                  </div>
                  <textarea className={styles.textarea} value={editBundleText} onChange={(event) => setEditBundleText(event.target.value)} placeholder="version bundle JSON" />
                </div>
              ) : null}

              {editorMode === 'import' ? (
                <div className={styles.stack}>
                  <label className={styles.listMeta}>
                    <input type="checkbox" checked={importOverwriteExisting} onChange={(event) => setImportOverwriteExisting(event.target.checked)} /> overwrite existing version
                  </label>
                  <textarea className={styles.textarea} value={importBundleText} onChange={(event) => setImportBundleText(event.target.value)} placeholder="bundle JSON" />
                  <div className={styles.buttonRow}>
                    <button type="button" className={styles.primaryButton} onClick={() => void handleImportBundle()} disabled={busyAction === 'import-bundle'}>
                      Import Bundle
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>Package Detail</h2>
                  <p className={styles.sectionHint}>围绕选中 package 完成版本检查、云端更新和本地 deployment 创建。</p>
                </div>
              </div>

              {selectedPackage && packageDetail ? (
                <div className={styles.detailGrid}>
                  <div className={styles.detailColumn}>
                    <div className={styles.metaList}>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Name</span><span>{selectedPackage.name}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Package Key</span><span>{selectedPackage.packageKey}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Schema</span><span>{selectedPackage.schemaVersion}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Lifecycle</span><span>{selectedPackage.lifecycleStatus}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Source</span><span>{selectedPackage.sourceType}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Description</span><span>{selectedPackage.description || '无'}</span></div>
                    </div>

                    <section>
                      <div className={styles.sectionHeader}>
                        <h3 className={styles.sectionTitle}>Versions</h3>
                      </div>
                      <div className={styles.versionList}>
                        {packageDetail.versions.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className={styles.listButton}
                            onClick={() => setSelectedVersionId(item.id)}
                          >
                            <div className={styles.versionTitle}>
                              <span>{item.versionLabel}</span>
                              <span className={styles.statusPill}>{item.id === selectedVersionId ? `selected · ${item.state}` : item.state}</span>
                            </div>
                            <div className={styles.versionMeta}>
                              version #{item.versionNo} · hash {item.specHash} · imported {formatDateTime(item.importedAt)}
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  </div>

                  <div className={styles.detailColumn}>
                    <section className={styles.panelTight}>
                      <h3 className={styles.sectionTitle}>Cloud Update</h3>
                      <div className={styles.fieldRow}>
                        <input
                          className={styles.input}
                          value={cloudBaseUrl}
                          onChange={(event) => setCloudBaseUrl(event.target.value)}
                          placeholder="Cloud base URL"
                        />
                        <input
                          className={styles.input}
                          value={updateChannel}
                          onChange={(event) => setUpdateChannel(event.target.value)}
                          placeholder="channel"
                        />
                      </div>
                      <div className={styles.buttonRow}>
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          onClick={() => void handleCheckUpdates()}
                          disabled={busyAction === 'check-updates'}
                        >
                          Check Updates
                        </button>
                        <button
                          type="button"
                          className={styles.primaryButton}
                          onClick={() => void handleInstallUpdate(updateItems[0]?.remoteVersionLabel)}
                          disabled={busyAction === 'install-update' || !updateItems.some((item) => item.hasUpdate)}
                        >
                          Install Update
                        </button>
                      </div>
                      {feedback ? <div className={styles.feedbackSuccess}>{feedback}</div> : null}
                      {updateItems.length > 0 ? (
                        <div className={styles.versionList}>
                          {updateItems.map((item) => (
                            <div key={`${item.packageId}-${item.remoteVersionLabel ?? 'none'}`} className={styles.versionItem}>
                              <div className={styles.versionTitle}>
                                <span>{item.remoteVersionLabel ?? '未找到云端版本'}</span>
                                <span className={styles.statusPill}>{item.hasUpdate ? 'update' : 'same'}</span>
                              </div>
                              <div className={styles.versionMeta}>
                                local {item.localVersionLabel ?? 'none'} · published {formatDateTime(item.remotePublishedAt)}
                                {item.releaseNotes ? ` · ${item.releaseNotes}` : ''}
                                {item.error ? ` · ${item.error}` : ''}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </section>

                    <section className={styles.panelTight}>
                      <h3 className={styles.sectionTitle}>Create Deployment</h3>
                      <div className={styles.fieldRow}>
                        <select
                          className={styles.select}
                          value={deploymentForm.versionId}
                          onChange={(event) =>
                            setDeploymentForm((current) => ({ ...current, versionId: Number(event.target.value) }))
                          }
                        >
                          <option value={0}>选择版本</option>
                          {packageDetail.versions.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.versionLabel}
                            </option>
                          ))}
                        </select>
                        <input
                          className={styles.input}
                          value={deploymentForm.runtimeProfileKey}
                          onChange={(event) =>
                            setDeploymentForm((current) => ({ ...current, runtimeProfileKey: event.target.value }))
                          }
                          placeholder="runtime profile"
                        />
                      </div>
                      <div className={styles.fieldRow}>
                        <input
                          className={styles.input}
                          value={deploymentForm.symbolOverride}
                          onChange={(event) =>
                            setDeploymentForm((current) => ({ ...current, symbolOverride: event.target.value }))
                          }
                          placeholder="symbol override"
                        />
                        <div className={styles.empty}>默认运行 profile 已预填，可直接创建本地 deployment。</div>
                      </div>
                      <textarea
                        className={styles.textarea}
                        value={deploymentForm.runtimeOverride}
                        onChange={(event) =>
                          setDeploymentForm((current) => ({ ...current, runtimeOverride: event.target.value }))
                        }
                        placeholder="runtime override JSON"
                      />
                      <div className={styles.buttonRow}>
                        <button
                          type="button"
                          className={styles.primaryButton}
                          onClick={() => void handleCreateDeployment()}
                          disabled={busyAction === 'create-deployment'}
                        >
                          Create Deployment
                        </button>
                      </div>
                    </section>
                  </div>
                </div>
              ) : (
                <div className={styles.empty}>选择一个 package 查看版本和更新详情。</div>
              )}
            </section>

            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>Deployment Detail</h2>
                  <p className={styles.sectionHint}>在本地 deployment 上执行 start / stop，并查看兼容性快照与验证结果。</p>
                </div>
                <div className={styles.toolbar}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => void handleTransitionDeployment('start')}
                    disabled={!deploymentDetail || busyAction === 'start'}
                  >
                    Start
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => void handleTransitionDeployment('stop')}
                    disabled={!deploymentDetail || busyAction === 'stop'}
                  >
                    Stop
                  </button>
                </div>
              </div>

              {deploymentDetail ? (
                <div className={styles.detailGrid}>
                  <div className={styles.detailColumn}>
                    <div className={styles.metaList}>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Deployment</span><span>#{deploymentDetail.deploymentId}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Package</span><span>{deploymentDetail.packageKey}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Version</span><span>{deploymentDetail.versionLabel}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Runtime</span><span>{deploymentDetail.runtimeProfileKey}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Status</span><span><span className={styles.statusPill}>{deploymentDetail.status}</span></span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Created</span><span>{formatDateTime(deploymentDetail.createdAt)}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Started</span><span>{formatDateTime(deploymentDetail.startedAt)}</span></div>
                      <div className={styles.metaRow}><span className={styles.metaKey}>Stopped</span><span>{formatDateTime(deploymentDetail.stoppedAt)}</span></div>
                    </div>
                  </div>
                  <div className={styles.detailColumn}>
                    <section className={styles.panelTight}>
                      <h3 className={styles.sectionTitle}>Compatibility Snapshot</h3>
                      <pre className={styles.pre}>{formatJson(deploymentDetail.compatibilitySnapshot)}</pre>
                    </section>
                    <section className={styles.panelTight}>
                      <h3 className={styles.sectionTitle}>Deployment Validation</h3>
                      <pre className={styles.pre}>{formatJson(deploymentDetail.deploymentValidation)}</pre>
                    </section>
                  </div>
                </div>
              ) : (
                <div className={styles.empty}>选择一个 deployment 查看运行详情。</div>
              )}
            </section>

            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>Runtime Events</h2>
                  <p className={styles.sectionHint}>当前先接最近事件流，后续可继续替换成 heartbeat / runtime inspector。</p>
                </div>
              </div>
              {runtimeEvents.length > 0 ? (
                <div className={styles.eventList}>
                  {runtimeEvents.map((item) => (
                    <div key={item.id} className={styles.eventItem}>
                      <div className={styles.eventTitle}>
                        <span>{item.eventName}</span>
                        <span className={styles.statusPill}>{item.severity}</span>
                      </div>
                      <div className={styles.eventMeta}>
                        {item.eventScope} / {item.eventType} · deployment #{item.deploymentId ?? '-'} · {formatDateTime(item.occurredAt)}
                      </div>
                      <pre className={styles.pre}>{formatJson(item.payload)}</pre>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.empty}>当前 deployment 还没有 runtime 事件。</div>
              )}
            </section>

            <section className={styles.panel}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>Performance Summary</h2>
                  <p className={styles.sectionHint}>当前是最小后端聚合骨架，下一步会替换成真实运行指标与收益统计。</p>
                </div>
              </div>
              <div className={styles.metaList}>
                <div className={styles.metaRow}><span className={styles.metaKey}>Package Count</span><span>{performanceSummary?.packageCount ?? packages.length}</span></div>
                <div className={styles.metaRow}><span className={styles.metaKey}>Version Count</span><span>{performanceSummary?.versionCount ?? versionCount}</span></div>
                <div className={styles.metaRow}><span className={styles.metaKey}>Deployment Count</span><span>{performanceSummary?.deploymentCount ?? deployments.length}</span></div>
                <div className={styles.metaRow}><span className={styles.metaKey}>Active Deployment Count</span><span>{performanceSummary?.activeDeploymentCount ?? activeDeploymentCount}</span></div>
              </div>
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}

export default SpecRuntimePage;
