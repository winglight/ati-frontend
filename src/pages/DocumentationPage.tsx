import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@i18n';
import clsx from 'clsx';
import PageHeader from './components/PageHeader';
import LoadingIndicator from '@components/layout/LoadingIndicator';
import RouteError from '@components/layout/RouteError';
import layoutStyles from './PageLayout.module.css';
import styles from './DocumentationPage.module.css';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { loadDocumentation } from '@store/thunks/loadDocumentation';
import type { ServiceDocEntry } from '@services/documentationApi';
import DocsAuthSettings from './components/DocsAuthSettings';
import ApiOperationExplorer from './components/ApiOperationExplorer';
import WebSocketTester from './components/WebSocketTester';
import { Link } from 'react-router-dom';

const AUTH_HEADER_NAME_KEY = 'docs.auth.headerName';
const AUTH_HEADER_VALUE_KEY = 'docs.auth.headerValue';

const getLocale = (): string => {
  const lng = i18n.language;
  return lng === 'zh' ? 'zh-CN' : 'en-US';
};

const formatTimestamp = (value: string | null): string => {
  if (!value) {
    return '—';
  }
  try {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    return new Intl.DateTimeFormat(getLocale(), {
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

const kindLabel = (entry: ServiceDocEntry, t: (key: string) => string): string => {
  if (entry.kind === 'application') {
    return t('settings.kind.application');
  }
  if (entry.kind === 'gateway') {
    return t('settings.kind.gateway');
  }
  return t('settings.kind.service');
};

const buildStatusClass = (entry: ServiceDocEntry): string => {
  if (entry.status === 'online') {
    return styles.statusOnline;
  }
  if (entry.status === 'error') {
    return styles.statusError;
  }
  if (entry.status === 'stale') {
    return styles.statusStale;
  }
  return styles.statusUnknown;
};

const formatSummaryValue = (value: number | undefined | null): string => {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '0';
  }
  return value.toLocaleString(getLocale());
};

type HeaderAction = {
  label: string;
  variant: 'primary' | 'outline';
  onClick: () => void;
  disabled: boolean;
};

function DocumentationPage() {
  useWorkbenchLocale();
  const [section, setSection] = useState<'guide' | 'rest' | 'websocket' | 'services'>('guide');
  const guide = <section className={styles.guide}><div className={styles.guideHeader}><h2>{wt("快速开始")}</h2><Link to="/spec-runtime">{wt("策略库")} ›</Link></div>{[[wt("选择经纪商与账户"),wt("在账户栏确认当前环境、连接状态与资金；账户设置不会启动策略。")],[wt("导入策略与部署"),wt("在 SPEC 管理中导入策略包，检查版本与配置，单独创建部署。")],[wt("检查风控与退出保护"),wt("确认账户阈值、资产模板和策略风险设置，再按需启动部署。")],[wt("跟踪执行与复盘"),wt("通过工作台查看决策、持仓与委托，使用交易记录、执行审计和报告查看结果。")]].map(([title,description],index) => <article key={title}><small>{String(index+1).padStart(2,'0')}</small><div><h3>{title}</h3><p>{description}</p></div></article>)}</section>;
  const navigation = <nav className={styles.helpNav} aria-label={wt("文档分区")}>{(['guide','rest','websocket','services'] as const).map((id,index) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}><strong>{[wt("使用帮助"),wt("REST API 浏览器"),wt("WebSocket 测试"),wt("服务与文档")][index]}</strong><small>{[wt("账户、策略与运行职责"),wt("真实接口、参数与响应"),wt("连接、订阅与消息"),wt("服务规范与认证设置")][index]}</small></button>)}</nav>;
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const { status, summary, services, generatedAt, raw, error, errorStatus } = useAppSelector(
    (state) => state.documentation
  );
  const [authHeaderName, setAuthHeaderName] = useState<string>(() => {
    if (typeof window === 'undefined') {
      return 'Authorization';
    }
    return window.localStorage.getItem(AUTH_HEADER_NAME_KEY) ?? 'Authorization';
  });
  const [authHeaderValue, setAuthHeaderValue] = useState('');

  useEffect(() => {
    if (status === 'idle' && (section === 'rest' || section === 'services')) {
      void dispatch(loadDocumentation());
    }
  }, [dispatch, status, section]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    window.localStorage.setItem(AUTH_HEADER_NAME_KEY, authHeaderName);
  }, [authHeaderName]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    window.localStorage.removeItem(AUTH_HEADER_VALUE_KEY);
  }, [authHeaderValue]);

  const headerActions = useMemo<HeaderAction[]>(() => {
    const actions: HeaderAction[] = [
      {
        label: t('documentation.actions.refresh'),
        variant: 'outline' as const,
        onClick: () => {
          void dispatch(loadDocumentation());
        },
        disabled: status === 'loading'
      }
    ];

    actions.push({
      label: t('documentation.actions.download_json'),
      variant: 'primary' as const,
      onClick: () => {
        if (!raw) {
          return;
        }
        const blob = new Blob([JSON.stringify(raw, null, 2)], {
          type: 'application/json'
        });
        const timestamp = generatedAt ? generatedAt.replace(/[:T]/g, '-').replace(/\..+$/, '') : 'latest';
        const filename = `openapi-aggregate-${timestamp}.json`;
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        URL.revokeObjectURL(url);
      },
      disabled: !raw
    });

    return actions;
  }, [dispatch, generatedAt, raw, status, t]);

  if (status === 'loading' && services.length === 0) {
    return <LoadingIndicator message={t('documentation.loading')} />;
  }

  if (status === 'failed' && services.length === 0) {
    if (errorStatus === 404) {
      const en = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
      return <div className={layoutStyles.page}><PageHeader title={en ? 'Help & development documentation' : wt("帮助与开发文档")} description={en ? 'Usage guidance and local service tools.' : wt("使用说明、本地 API 与实时通信工具。")} actions={[headerActions[0]]}/><div className={styles.helpLayout}>{navigation}{section === 'guide' ? guide : section === 'websocket' ? <WebSocketTester authHeader={null}/> : <section className={styles.guide}><h2>{wt("服务文档暂不可用")}</h2><p>{wt("当前安装未提供 API 文档。请在系统设置中检查服务与文档状态。")}</p><Link to="/settings">{wt("查看系统服务 ›")}</Link></section>}</div></div>;
    }
    return <RouteError status={errorStatus ?? 503} message={error ?? t('documentation.error_load_failed')} />;
  }

  const summaryStats = [
    { label: t('documentation.summary.service_count'), value: formatSummaryValue(summary?.serviceCount) },
    { label: t('documentation.summary.online_count'), value: formatSummaryValue(summary?.onlineCount) },
    { label: t('documentation.summary.path_count'), value: formatSummaryValue(summary?.totalPathCount) },
    { label: t('documentation.summary.operation_count'), value: formatSummaryValue(summary?.totalOperationCount) }
  ];

  const generatedLabel = generatedAt ? formatTimestamp(generatedAt) : '—';
  const uniqueTags = summary?.uniqueTags ?? [];
  const showEmptyState = services.length === 0;
  const showErrorBanner = status === 'failed' && services.length > 0 && error;
  const trimmedHeaderName = authHeaderName.trim();
  const hasAuthHeader = Boolean(trimmedHeaderName && authHeaderValue);
  const authHeader = hasAuthHeader
    ? {
        name: trimmedHeaderName,
        value: authHeaderValue
      }
    : null;

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title={(i18n.resolvedLanguage??i18n.language).startsWith('en') ? 'Help & development documentation' : wt('帮助与开发文档')}
        description={(i18n.resolvedLanguage??i18n.language).startsWith('en') ? 'Usage guidance and local service tools.' : wt('使用说明、本地 API 与实时通信工具。')}
        actions={headerActions}
      />
      <div className={styles.helpLayout}>{navigation}<div className={styles.pageContent}>
        {section === 'guide' ? guide : null}
        {section === 'services' ? <>
        <section className={styles.summaryHeader}>
          <div className={styles.summaryTimestamp}>{t('documentation.summary.generated_at_prefix')} {generatedLabel}</div>
          {showErrorBanner ? <div className={styles.errorBanner}>{error}</div> : null}
          {uniqueTags.length > 0 ? (
            <div className={styles.tagsWrapper}>
              {uniqueTags.map((tag) => (
                <span key={tag} className={styles.tag}>
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
        </section>

        <div className={styles.summaryGrid}>
          {summaryStats.map((item) => (
            <div key={item.label} className={styles.summaryCard}>
              <span className={styles.summaryLabel}>{item.label}</span>
              <span className={styles.summaryValue}>{item.value}</span>
            </div>
          ))}
        </div>

        <section className={styles.serviceTableWrapper}>
          {showEmptyState ? (
            <div className={styles.emptyState}>{t('documentation.empty')}</div>
          ) : (
            <table className={styles.serviceTable}>
              <thead>
                <tr>
                  <th>{t('documentation.table.name')}</th>
                  <th>{t('documentation.table.status')}</th>
                  <th>{t('documentation.table.paths')}</th>
                  <th>{t('documentation.table.operations')}</th>
                  <th>{t('documentation.table.tags')}</th>
                  <th>{t('documentation.table.last_synced')}</th>
                </tr>
              </thead>
              <tbody>
                {services.map((service) => {
                  const statusClass = clsx(styles.statusBadge, buildStatusClass(service));
                  const tags = service.summary?.tags ?? [];
                  const displayTags = tags.slice(0, 4);
                  return (
                    <tr key={`${service.kind}-${service.name}`} className={styles.serviceRow}>
                      <td>
                        <div className={styles.serviceName}>{service.name}</div>
                        <div className={styles.serviceMeta}>
                          <span>{kindLabel(service, t)}</span>
                          {service.url ? (
                            <a
                              href={service.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.link}
                            >
                              {t('documentation.buttons.open_json')}
                            </a>
                          ) : (
                            <span>{t('documentation.labels.doc_url_missing')}</span>
                          )}
                          {service.error ? <span>{t('documentation.error_prefix')} {service.error}</span> : null}
                        </div>
                      </td>
                      <td>
                        <span className={statusClass}>{service.status}</span>
                      </td>
                      <td>{service.summary ? formatSummaryValue(service.summary.pathCount) : '—'}</td>
                      <td>{service.summary ? formatSummaryValue(service.summary.operationCount) : '—'}</td>
                      <td>
                        {displayTags.length > 0 ? (
                          <div className={styles.tagsWrapper}>
                            {displayTags.map((tag) => (
                              <span key={tag} className={styles.tag}>
                                {tag}
                              </span>
                            ))}
                            {tags.length > displayTags.length ? <span>…</span> : null}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{formatTimestamp(service.fetchedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <DocsAuthSettings
          headerName={authHeaderName}
          headerValue={authHeaderValue}
          onChange={(name, value) => {
            setAuthHeaderName(name);
            setAuthHeaderValue(value);
          }}
          onReset={() => {
            setAuthHeaderName('Authorization');
            setAuthHeaderValue('');
          }}
        />

        </> : null}
        {section === 'rest' ? <><DocsAuthSettings headerName={authHeaderName} headerValue={authHeaderValue} onChange={(name,value) => {setAuthHeaderName(name);setAuthHeaderValue(value);}} onReset={() => {setAuthHeaderName('Authorization');setAuthHeaderValue('');}}/><ApiOperationExplorer services={services} authHeader={authHeader} /></> : null}

        {section === 'websocket' ? <WebSocketTester authHeader={authHeader} /> : null}
      </div></div>
    </div>
  );
}

export default DocumentationPage;
