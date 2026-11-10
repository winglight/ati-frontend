import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useEffect, useMemo, type ReactNode } from 'react';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import layoutStyles from './PageLayout.module.css';
import styles from './SettingsPage.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadServiceStatuses, loadSystemInfo } from '@store/thunks/system';
import { useTranslation } from 'react-i18next';
import i18next from 'i18next';
import { Link } from 'react-router-dom';
import { useWorkspaceTools } from '../features/workbench/WorkspaceToolsContext';
import WorkspaceIcon from '../features/workbench/WorkspaceIcon';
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
    console.warn(wt("格式化时间失败"), error);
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
  useWorkbenchLocale();
  const dispatch = useAppDispatch();
  const { openTool } = useWorkspaceTools();
  const brokerRuntime = useAppSelector(state => state.brokerRuntime);
  const { info, services, infoStatus, servicesStatus, infoError, servicesError, infoUpdatedAt, servicesUpdatedAt } =
    useAppSelector((state) => state.system);
  const { t } = useTranslation();
  const activeProfile = brokerRuntime.profiles.find(profile => profile.profileId === brokerRuntime.activeProfileId)
    ?? brokerRuntime.profiles.find(profile => profile.active);
  const adapterName = info?.brokerAdapter?.label || t('settings.account.adapter_unavailable');
  const accountName = activeProfile?.accountDisplayName?.trim()
    || (activeProfile?.displayName !== activeProfile?.profileId ? activeProfile?.displayName?.trim() : '')
    || t('settings.account.name_unavailable');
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
  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title={t('settings.page.title')}
        description={t('settings.page.description')}
        actions={headerActions}
        toolbar={<nav className={styles.managementLinks} aria-label={wt("管理入口")}>
          {([
            ['accounts', 'account', wt("账户管理")], ['ai', 'ai', 'AI Provider'],
            ['market', 'market', wt("行情与数据")], ['configuration', 'settings', wt("运行配置")],
            ['notifications', 'notifications', wt("通知中心")], ['logs', 'orders', wt("系统日志")]
          ] as const).map(([tool, icon, label]) => <button type="button" key={tool} onClick={() => openTool(tool)}>
            <WorkspaceIcon name={icon} size={30}/><span>{label}</span>
          </button>)}
          <Link to="/docs"><WorkspaceIcon name="help" size={30}/><span>{wt("使用帮助")}</span></Link>
          <Link to="/audit"><WorkspaceIcon name="activity" size={30}/><span>{wt("执行审计")}</span></Link>
        </nav>}
      />
      <div className={styles.overviewStrip}><div><span>{wt("运行版本")}</span><strong>{info?.version ?? '—'}</strong></div><div><span>{wt("服务在线")}</span><strong>{services.filter(service => service.status === 'online').length}/{services.length}</strong></div><div><span>{wt("当前账户")}</span><strong className={styles.currentAccount}><span>{adapterName}</span><span>{accountName}</span></strong></div><div><span>{wt("更新时间")}</span><strong>{formatTimestamp(infoUpdatedAt ?? info?.timestamp)}</strong></div></div>
      <div className={styles.pageContent}>
        <nav className={styles.runtimeLinks} aria-label={wt('策略与风控')}>
          {([['/spec-runtime','strategies',wt('策略库')],['/risk-rules','risk',wt('风控')],['/exit-engine','activity',wt('退出引擎')]] as const).map(([path,icon,label])=><Link key={path} to={path}><WorkspaceIcon name={icon}/>{label}</Link>)}
        </nav>
        <section className={styles.systemSection}><h2>{wt("系统信息")}</h2>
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
      </div>
    </div>
  );
}

export default SettingsPage;
