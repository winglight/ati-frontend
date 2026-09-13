import { useEffect, useMemo, useState, type ReactNode } from 'react';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import layoutStyles from './PageLayout.module.css';
import styles from './SettingsPage.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadServiceStatuses, loadSystemInfo } from '@store/thunks/system';
import { useTranslation } from 'react-i18next';
import i18next from 'i18next';
import {
  fetchLicenseAdminOverview,
  fetchStripeSettings,
  grantCurrentLicense,
  notifyWaitingListEntry,
  revokeCurrentLicense,
  updateLicensePlan,
  updateStripeSettings
} from '@services/licenseApi';
import {
  deleteFinancialJuiceCredential,
  fetchFinancialJuiceSettings,
  saveFinancialJuiceSettings,
  testFinancialJuiceConnection,
  type FinancialJuiceSettings
} from '@services/marketApi';

const l = (english: string, chinese: string): string =>
  (i18next.resolvedLanguage ?? i18next.language).toLowerCase().startsWith('en') ? english : chinese;

const formatTimestamp = (value: string | null | undefined): string => {
  if (!value) {
    return '—';
  }
  try {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    const lang = i18next.language || 'zh';
    const locale = lang.startsWith('zh') ? 'zh-CN' : 'en-US';
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }).format(date);
  } catch (error) {
    console.warn('格式化时间失败', error);
    return value;
  }
};

const formatBoolean = (value: boolean | undefined): string => (value ? i18next.t('common.on') : i18next.t('common.off'));

const statusLabel = (status: 'online' | 'error' | 'unknown'): string => {
  if (status === 'online') {
    return i18next.t('settings.status.online');
  }
  if (status === 'error') {
    return i18next.t('settings.status.error');
  }
  return i18next.t('settings.status.unknown');
};

const statusClassName = (status: 'online' | 'error' | 'unknown'): string => {
  if (status === 'online') {
    return styles.statusOnline;
  }
  if (status === 'error') {
    return styles.statusError;
  }
  return styles.statusUnknown;
};

// Removed unused legacy kindLabel; replaced by i18n-aware getKindLabel below.

interface InfoItem {
  label: string;
  value: ReactNode;
}

function SettingsPage() {
  const dispatch = useAppDispatch();
  const { info, services, infoStatus, servicesStatus, infoError, servicesError, infoUpdatedAt, servicesUpdatedAt } =
    useAppSelector((state) => state.system);
  const authToken = useAppSelector((state) => state.auth.token);
  const authUser = useAppSelector((state) => state.auth.user);
  const { t } = useTranslation();
  const [adminStatus, setAdminStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminOverview, setAdminOverview] = useState<Record<string, unknown> | null>(null);
  const [stripeForm, setStripeForm] = useState({
    mode: 'test',
    test_publishable_key: '',
    test_secret_configured: false,
    live_publishable_key: '',
    live_secret_configured: false,
    webhook_configured: false
  });
  const [planDrafts, setPlanDrafts] = useState<Record<string, { trial_days: string; allowed_services: string }>>({});
  const [financialJuice, setFinancialJuice] = useState<FinancialJuiceSettings | null>(null);
  const [financialJuiceToken, setFinancialJuiceToken] = useState('');
  const [financialJuiceStatus, setFinancialJuiceStatus] = useState<'idle' | 'loading' | 'saving' | 'testing'>('idle');
  const [financialJuiceMessage, setFinancialJuiceMessage] = useState<string | null>(null);
  const isAdmin = Boolean(authUser?.roles?.includes('admin'));
  const getKindLabel = (kind: 'application' | 'gateway' | 'service'): string => {
    if (kind === 'application') return t('settings.kind.application');
    if (kind === 'gateway') return t('settings.kind.gateway');
    return t('settings.kind.service');
  };

  useEffect(() => {
    if (infoStatus === 'idle') {
      void dispatch(loadSystemInfo());
    }
  }, [dispatch, infoStatus]);

  useEffect(() => {
    if (servicesStatus === 'idle') {
      void dispatch(loadServiceStatuses());
    }
  }, [dispatch, servicesStatus]);

  useEffect(() => {
    if (!isAdmin || !authToken) {
      return;
    }
    let active = true;
    setAdminStatus('loading');
    setAdminError(null);
    Promise.all([fetchLicenseAdminOverview(authToken), fetchStripeSettings(authToken)])
      .then(([overview, stripe]) => {
        if (!active) {
          return;
        }
        setAdminOverview(overview);
        setStripeForm({
          mode: String(stripe.mode ?? 'test'),
          test_publishable_key: String(stripe.test_publishable_key ?? ''),
          test_secret_configured: Boolean(stripe.test_secret_configured),
          live_publishable_key: String(stripe.live_publishable_key ?? ''),
          live_secret_configured: Boolean(stripe.live_secret_configured),
          webhook_configured: Boolean(stripe.webhook_configured)
        });
        const plans = Array.isArray(overview.plans) ? overview.plans : [];
        setPlanDrafts(
          Object.fromEntries(
            plans.map((plan) => [
              String((plan as Record<string, unknown>).code ?? ''),
              {
                trial_days: String((plan as Record<string, unknown>).default_trial_days ?? 7),
                allowed_services: Array.isArray((plan as Record<string, unknown>).allowed_services)
                  ? ((plan as Record<string, unknown>).allowed_services as string[]).join(',')
                  : ''
              }
            ])
          )
        );
        setAdminStatus('ready');
      })
      .catch((error) => {
        if (!active) {
          return;
        }
        setAdminStatus('failed');
        setAdminError(error instanceof Error ? error.message : l('Failed to load license administration data', '加载授权管理信息失败'));
      });
    return () => {
      active = false;
    };
  }, [authToken, isAdmin]);

  useEffect(() => {
    if (!authToken) return;
    let active = true;
    setFinancialJuiceStatus('loading');
    fetchFinancialJuiceSettings(authToken)
      .then((settings) => {
        if (active) setFinancialJuice(settings);
      })
      .catch((error) => {
        if (active) setFinancialJuiceMessage(error instanceof Error ? error.message : l('Failed to load FinancialJuice settings', '加载 FinancialJuice 设置失败'));
      })
      .finally(() => { if (active) setFinancialJuiceStatus('idle'); });
    return () => { active = false; };
  }, [authToken]);

  const refreshing = infoStatus === 'loading' || servicesStatus === 'loading';

  const headerActions = useMemo(() => {
    return [
      {
        label: t('settings.refresh'),
        variant: 'outline' as const,
        onClick: () => {
          void dispatch(loadSystemInfo());
          void dispatch(loadServiceStatuses());
        },
        disabled: refreshing
      }
    ];
  }, [dispatch, refreshing, t]);

  const refreshAdmin = async () => {
    if (!isAdmin || !authToken) {
      return;
    }
    setAdminStatus('loading');
    setAdminError(null);
    try {
      const [overview, stripe] = await Promise.all([
        fetchLicenseAdminOverview(authToken),
        fetchStripeSettings(authToken)
      ]);
      setAdminOverview(overview);
      setStripeForm({
        mode: String(stripe.mode ?? 'test'),
        test_publishable_key: String(stripe.test_publishable_key ?? ''),
        test_secret_configured: Boolean(stripe.test_secret_configured),
        live_publishable_key: String(stripe.live_publishable_key ?? ''),
        live_secret_configured: Boolean(stripe.live_secret_configured),
        webhook_configured: Boolean(stripe.webhook_configured)
      });
      setAdminStatus('ready');
    } catch (error) {
      setAdminStatus('failed');
      setAdminError(error instanceof Error ? error.message : l('Failed to refresh license administration data', '刷新授权管理信息失败'));
    }
  };

  const initialLoading = !info && !services.length && (infoStatus === 'loading' || servicesStatus === 'loading');
  if (initialLoading) {
    return <LoadingIndicator message={t('settings.loading_info')} />;
  }

  if (!info && infoStatus === 'failed') {
    return <RouteError status={503} message={infoError ?? t('settings.error_load_info')} />;
  }

  const infoItems: InfoItem[] = [
    { label: t('settings.info.name'), value: info?.name ?? '—' },
    { label: t('settings.info.version'), value: info?.version ?? '—' },
    { label: t('settings.info.debug'), value: info ? formatBoolean(info.debug) : '—' },
    {
      label: t('settings.info.openapi'),
      value: info?.openapiUrl ? (
        <a href={info.openapiUrl} target="_blank" rel="noreferrer" className={styles.link}>
          {info.openapiUrl}
        </a>
      ) : (
        '—'
      )
    },
    {
      label: t('settings.info.swagger'),
      value: info?.docsUrl ? (
        <a href={info.docsUrl} target="_blank" rel="noreferrer" className={styles.link}>
          {info.docsUrl}
        </a>
      ) : (
        '—'
      )
    },
    {
      label: t('settings.info.redoc'),
      value: info?.redocUrl ? (
        <a href={info.redocUrl} target="_blank" rel="noreferrer" className={styles.link}>
          {info.redocUrl}
        </a>
      ) : (
        '—'
      )
    },
    { label: t('settings.info.last_updated'), value: formatTimestamp(infoUpdatedAt ?? info?.timestamp) }
  ];

  const servicesEmpty = services.length === 0;
  const plans = Array.isArray(adminOverview?.plans) ? (adminOverview.plans as Array<Record<string, unknown>>) : [];
  const waitingList = Array.isArray(adminOverview?.waiting_list)
    ? (adminOverview.waiting_list as Array<Record<string, unknown>>)
    : [];
  const notificationEvents = Array.isArray(adminOverview?.notification_events)
    ? (adminOverview.notification_events as Array<Record<string, unknown>>)
    : [];
  const eulaVersion = String((adminOverview?.eula as Record<string, unknown> | undefined)?.version ?? '—');
  const eulaRecords = Array.isArray((adminOverview?.eula as Record<string, unknown> | undefined)?.records)
    ? (((adminOverview?.eula as Record<string, unknown>).records as Array<Record<string, unknown>>))
    : [];

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title={t('settings.page.title')}
        description={t('settings.page.description')}
        actions={headerActions}
      />
      <div className={styles.pageContent}>
        <section className={styles.systemSection}>
          {infoStatus === 'failed' && info ? <div className={styles.errorBanner}>{infoError}</div> : null}
          <div className={styles.infoGrid}>
            {infoItems.map((item) => (
              <div key={item.label} className={styles.infoCard}>
                <span className={styles.cardLabel}>{item.label}</span>
                <span className={styles.cardValue}>{item.value}</span>
              </div>
            ))}
          </div>
        </section>
        <section className={styles.servicesSection}>
          <div className={styles.servicesHeader}>
            <h2>{l('News Data Source', '新闻数据源')}</h2>
            <div className={styles.timestamp}>{l('Credentials are encrypted by the local market service and are never returned to the browser.', '凭证由本地 market 服务加密保存，之后不会返回浏览器。')}</div>
          </div>
          {financialJuiceMessage ? <div className={styles.errorBanner}>{financialJuiceMessage}</div> : null}
          {financialJuice ? (
            <div className={styles.infoGrid}>
              <div className={styles.infoCard}>
                <span className={styles.cardLabel}>FinancialJuice</span>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={financialJuice.enabled}
                    onChange={(event) => setFinancialJuice({ ...financialJuice, enabled: event.target.checked })}
                  />
                  {l('Enable news ingestion', '启用新闻抓取')}
                </label>
                <label>
                  <span className={styles.timestamp}>{l('Connection mode', '接入模式')}</span>
                  <select
                    className={styles.input}
                    value={financialJuice.mode}
                    onChange={(event) => setFinancialJuice({ ...financialJuice, mode: event.target.value as FinancialJuiceSettings['mode'] })}
                  >
                    <option value="auto">Auto</option>
                    <option value="api">API</option>
                    <option value="rss">RSS</option>
                  </select>
                </label>
                <input
                  className={styles.input}
                  value={financialJuice.apiUrl}
                  placeholder={l('FinancialJuice API URL (optional in Auto)', 'FinancialJuice API 地址（Auto 模式可选）')}
                  onChange={(event) => setFinancialJuice({ ...financialJuice, apiUrl: event.target.value })}
                />
                <input
                  className={styles.input}
                  type="password"
                  autoComplete="new-password"
                  value={financialJuiceToken}
                  placeholder={financialJuice.credentialConfigured ? l('Credential configured; enter to replace', '凭证已配置；输入新值可替换') : l('API credential', 'API 凭证')}
                  onChange={(event) => setFinancialJuiceToken(event.target.value)}
                />
                <label>
                  <span className={styles.timestamp}>{l('Polling interval (seconds)', '轮询间隔（秒）')}</span>
                  <input
                    className={styles.input}
                    type="number"
                    min={15}
                    value={financialJuice.pollIntervalSeconds}
                    onChange={(event) => setFinancialJuice({ ...financialJuice, pollIntervalSeconds: Math.max(15, Number(event.target.value) || 30) })}
                  />
                </label>
                <div className={styles.timestamp}>
                  {l('Credential', '凭证')}：{financialJuice.credentialConfigured ? l('configured', '已配置') : l('not configured', '未配置')} · {l('Active provider', '当前通道')}：{financialJuice.activeProvider ?? '—'}
                </div>
                <div className={styles.adminActions}>
                  <button
                    className={styles.actionButton}
                    type="button"
                    disabled={!authToken || financialJuiceStatus !== 'idle'}
                    onClick={async () => {
                      if (!authToken) return;
                      setFinancialJuiceStatus('saving');
                      setFinancialJuiceMessage(null);
                      try {
                        const saved = await saveFinancialJuiceSettings(authToken, {
                          enabled: financialJuice.enabled,
                          mode: financialJuice.mode,
                          apiUrl: financialJuice.apiUrl,
                          apiToken: financialJuiceToken || undefined,
                          pollIntervalSeconds: financialJuice.pollIntervalSeconds
                        });
                        setFinancialJuice(saved);
                        setFinancialJuiceToken('');
                        setFinancialJuiceMessage(l('FinancialJuice settings saved', 'FinancialJuice 设置已保存'));
                      } catch (error) {
                        setFinancialJuiceMessage(error instanceof Error ? error.message : l('Save failed', '保存失败'));
                      } finally { setFinancialJuiceStatus('idle'); }
                    }}
                  >{l('Save', '保存')}</button>
                  <button
                    className={styles.actionButtonSecondary}
                    type="button"
                    disabled={!authToken || financialJuiceStatus !== 'idle'}
                    onClick={async () => {
                      if (!authToken) return;
                      setFinancialJuiceStatus('testing');
                      setFinancialJuiceMessage(null);
                      try {
                        const saved = await saveFinancialJuiceSettings(authToken, {
                          enabled: financialJuice.enabled,
                          mode: financialJuice.mode,
                          apiUrl: financialJuice.apiUrl,
                          apiToken: financialJuiceToken || undefined,
                          pollIntervalSeconds: financialJuice.pollIntervalSeconds
                        });
                        setFinancialJuice(saved);
                        setFinancialJuiceToken('');
                        const result = await testFinancialJuiceConnection(authToken);
                        setFinancialJuice(result);
                        setFinancialJuiceMessage(l(`Connection succeeded (${result.itemCount} items)`, `连接成功（${result.itemCount} 条）`));
                      } catch (error) {
                        setFinancialJuiceMessage(error instanceof Error ? error.message : l('Connection failed', '连接失败'));
                      } finally { setFinancialJuiceStatus('idle'); }
                    }}
                  >{l('Test connection', '测试连接')}</button>
                  {financialJuice.credentialConfigured ? (
                    <button
                      className={styles.actionButtonSecondary}
                      type="button"
                      disabled={!authToken || financialJuiceStatus !== 'idle'}
                      onClick={async () => {
                        if (!authToken) return;
                        setFinancialJuiceStatus('saving');
                        setFinancialJuiceMessage(null);
                        try {
                          setFinancialJuice(await deleteFinancialJuiceCredential(authToken));
                          setFinancialJuiceToken('');
                          setFinancialJuiceMessage(l('Credential deleted', '凭证已删除'));
                        } catch (error) {
                          setFinancialJuiceMessage(error instanceof Error ? error.message : l('Delete failed', '删除失败'));
                        }
                        finally { setFinancialJuiceStatus('idle'); }
                      }}
                    >{l('Delete credential', '删除凭证')}</button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : <div className={styles.emptyState}>{l('Loading FinancialJuice settings…', '正在加载 FinancialJuice 设置…')}</div>}
        </section>
        <section className={styles.servicesSection}>
          <div className={styles.servicesHeader}>
            <h2>{t('settings.services.title')}</h2>
            <div className={styles.timestamp}>{t('settings.services.last_refresh_prefix')}{formatTimestamp(servicesUpdatedAt ?? null)}</div>
          </div>
          {servicesStatus === 'failed' ? <div className={styles.errorBanner}>{servicesError}</div> : null}
          {servicesEmpty ? (
            <div className={styles.emptyState}>{t('settings.services.empty')}</div>
          ) : (
            <div className={styles.tableWrapper}>
              <table className={styles.servicesTable}>
                <thead>
                  <tr>
                    <th>{t('settings.services.table.name')}</th>
                    <th>{t('settings.services.table.type')}</th>
                    <th>{t('settings.services.table.status')}</th>
                    <th>{t('settings.services.table.doc')}</th>
                    <th>{t('settings.services.table.fetched_at')}</th>
                    <th>{t('settings.services.table.error')}</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((service) => (
                    <tr key={`${service.name}-${service.kind}`}>
                      <td>{service.name}</td>
                      <td>{getKindLabel(service.kind)}</td>
                      <td>
                        <span className={`${styles.statusBadge} ${statusClassName(service.status)}`}>
                          {statusLabel(service.status)}
                        </span>
                      </td>
                      <td>
                        {service.url ? (
                          <a href={service.url} target="_blank" rel="noreferrer" className={styles.link}>
                            {service.url}
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{formatTimestamp(service.fetchedAt)}</td>
                      <td>{service.error ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {isAdmin ? (
          <section className={styles.adminSection}>
            <div className={styles.servicesHeader}>
              <h2>License Admin</h2>
              <div className={styles.timestamp}>{l('Administrators can grant licenses, test Stripe, edit plan mappings, and review Waiting List and EULA records.', '管理员账号可直接授权、调试 Stripe、修改计划映射、查看 Waiting List 与 EULA 记录。')}</div>
            </div>
            {adminError ? <div className={styles.errorBanner}>{adminError}</div> : null}
            <div className={styles.adminActions}>
              <button className={styles.actionButton} type="button" onClick={() => void refreshAdmin()} disabled={adminStatus === 'loading'}>
                {l('Refresh License Data', '刷新授权数据')}
              </button>
              <button
                className={styles.actionButton}
                type="button"
                onClick={async () => {
                  if (!authToken) return;
                  await grantCurrentLicense(authToken, { plan_code: 'pro', billing_interval: 'monthly', use_trial: false });
                  await refreshAdmin();
                }}
              >
                {l('Grant Pro Monthly', '直接授权 Pro 月付')}
              </button>
              <button
                className={styles.actionButtonSecondary}
                type="button"
                onClick={async () => {
                  if (!authToken) return;
                  await revokeCurrentLicense(authToken);
                  await refreshAdmin();
                }}
              >
                {l('Revoke Current Environment License', '撤销当前环境授权')}
              </button>
            </div>

            <div className={styles.infoGrid}>
              <div className={styles.infoCard}>
                <span className={styles.cardLabel}>Stripe Mode</span>
                <select
                  className={styles.input}
                  value={stripeForm.mode}
                  onChange={(event) => setStripeForm((current) => ({ ...current, mode: event.target.value }))}
                >
                  <option value="test">test</option>
                  <option value="live">live</option>
                </select>
                <input
                  className={styles.input}
                  value={stripeForm.test_publishable_key}
                  placeholder="Stripe Test Publishable Key"
                  onChange={(event) => setStripeForm((current) => ({ ...current, test_publishable_key: event.target.value }))}
                />
                <input
                  className={styles.input}
                  value={stripeForm.live_publishable_key}
                  placeholder="Stripe Live Publishable Key"
                  onChange={(event) => setStripeForm((current) => ({ ...current, live_publishable_key: event.target.value }))}
                />
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={stripeForm.test_secret_configured}
                    onChange={(event) => setStripeForm((current) => ({ ...current, test_secret_configured: event.target.checked }))}
                  />
                  Test Secret Configured
                </label>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={stripeForm.live_secret_configured}
                    onChange={(event) => setStripeForm((current) => ({ ...current, live_secret_configured: event.target.checked }))}
                  />
                  Live Secret Configured
                </label>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={stripeForm.webhook_configured}
                    onChange={(event) => setStripeForm((current) => ({ ...current, webhook_configured: event.target.checked }))}
                  />
                  Webhook Configured
                </label>
                <button
                  className={styles.actionButton}
                  type="button"
                  onClick={async () => {
                    if (!authToken) return;
                    await updateStripeSettings(authToken, stripeForm);
                    await refreshAdmin();
                  }}
                >
                  {l('Save Stripe Settings', '保存 Stripe 设置')}
                </button>
              </div>
              <div className={styles.infoCard}>
                <span className={styles.cardLabel}>EULA</span>
                <span className={styles.cardValue}>{l('Current version', '当前版本')} {eulaVersion}</span>
                <span className={styles.timestamp}>{l('Recorded acceptances', '已记录同意数')} {eulaRecords.length}</span>
                <span className={styles.timestamp}>{l('Waiting List entries', 'Waiting List 数量')} {waitingList.length}</span>
                <span className={styles.timestamp}>{l('Notification events', '通知事件数')} {notificationEvents.length}</span>
              </div>
            </div>

            <div className={styles.adminGrid}>
              {plans.map((plan) => {
                const code = String(plan.code ?? '');
                const draft = planDrafts[code] ?? { trial_days: String(plan.default_trial_days ?? 7), allowed_services: '' };
                return (
                  <div key={code} className={styles.infoCard}>
                    <span className={styles.cardLabel}>{code}</span>
                    <span className={styles.cardValue}>
                      {l('Monthly', '月付')} ${String(plan.monthly_price ?? '0')} / {l('Yearly', '年付')} ${String(plan.yearly_price ?? '0')}
                    </span>
                    <input
                      className={styles.input}
                      value={draft.trial_days}
                      placeholder={l('Trial days', '试用天数')}
                      onChange={(event) =>
                        setPlanDrafts((current) => ({
                          ...current,
                          [code]: { ...draft, trial_days: event.target.value }
                        }))
                      }
                    />
                    <textarea
                      className={styles.textarea}
                      value={draft.allowed_services}
                      placeholder={l('allowed_services, comma-separated', 'allowed_services，逗号分隔')}
                      onChange={(event) =>
                        setPlanDrafts((current) => ({
                          ...current,
                          [code]: { ...draft, allowed_services: event.target.value }
                        }))
                      }
                    />
                    <button
                      className={styles.actionButton}
                      type="button"
                      onClick={async () => {
                        if (!authToken) return;
                        await updateLicensePlan(authToken, code, {
                          trial_days: Number(draft.trial_days || 7),
                          allowed_services: draft.allowed_services
                            .split(',')
                            .map((item) => item.trim())
                            .filter(Boolean)
                        });
                        await refreshAdmin();
                      }}
                    >
                      {l('Save Plan Mapping', '保存计划映射')}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className={styles.servicesSection}>
              <div className={styles.servicesHeader}>
                <h2>Waiting List</h2>
                <div className={styles.timestamp}>{l('Entries are queued for Cloudflare email notification; administrators can mark them as sent.', '登记后进入 Cloudflare 邮件通知队列；管理员可标记已发送。')}</div>
              </div>
              {waitingList.length === 0 ? (
                <div className={styles.emptyState}>{l('There are no Waiting List records.', '当前没有 Waiting List 记录。')}</div>
              ) : (
                <div className={styles.tableWrapper}>
                  <table className={styles.servicesTable}>
                    <thead>
                      <tr>
                        <th>Email</th>
                        <th>Plan</th>
                        <th>Status</th>
                        <th>Created</th>
                        <th>Notified</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {waitingList.map((entry) => (
                        <tr key={String(entry.id ?? entry.email ?? Math.random())}>
                          <td>{String(entry.email ?? '—')}</td>
                          <td>{String(entry.requested_plan_code ?? '—')}</td>
                          <td>{String(entry.status ?? '—')}</td>
                          <td>{formatTimestamp(String(entry.created_at ?? ''))}</td>
                          <td>{formatTimestamp(String(entry.notified_at ?? ''))}</td>
                          <td>
                            <button
                              className={styles.tableButton}
                              type="button"
                              onClick={async () => {
                                if (!authToken || !entry.id) return;
                                await notifyWaitingListEntry(authToken, String(entry.id));
                                await refreshAdmin();
                              }}
                            >
                              {l('Mark Sent', '标记已发送')}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

export default SettingsPage;
