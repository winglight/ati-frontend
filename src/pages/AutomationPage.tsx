import { useEffect, useState, useRef } from 'react';
import { useTranslation } from '@i18n';
import { useAppSelector } from '@store/hooks';
import { Link } from 'react-router-dom';
import Modal from '@components/modals/Modal';
import LocalLlmProviderModal from '@components/modals/LocalLlmProviderModal';
import PageHeader from './components/PageHeader';
import { automationRequest, type AutomationCatalog, type AutomationGrant, type AutomationEvent } from '@services/automationApi';
import styles from './SpecRuntimePage.module.css';
import layout from './PageLayout.module.css';
import own from './AutomationPage.module.css';

type Tab = 'tools' | 'clients' | 'audit';
export default function AutomationPage() {
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith('zh');
  const token = useAppSelector(state => state.auth.token) ?? '';
  const admin = useAppSelector(state => state.auth.user?.roles.includes('admin'));
  const [tab, setTab] = useState<Tab>('tools');
  const generation = useRef(0);
  const moreController = useRef<AbortController | null>(null);
  const [catalog, setCatalog] = useState<AutomationCatalog | null>(null);
  const [grants, setGrants] = useState<AutomationGrant[]>([]);
  const [events, setEvents] = useState<AutomationEvent[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [grantOffset, setGrantOffset] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [providerOpen, setProviderOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [revoke, setRevoke] = useState<AutomationGrant | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const text = (cn: string, en: string) => zh ? cn : en;

  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1;
    setBusy(true); setError('');
    const load = async () => {
      if (tab === 'tools') {
        const result = await automationRequest<AutomationCatalog>('/api/automation/catalog', token, controller.signal);
        if (!controller.signal.aborted) setCatalog(result);
      }
      else if (tab === 'clients') {
        const result = await automationRequest<{items: AutomationGrant[]; nextOffset: number | null}>('/api/auth/mcp/grants?limit=50&offset=0', token, controller.signal);
        if (!controller.signal.aborted) { setGrants(result.items); setGrantOffset(result.nextOffset); }
      } else {
        const result = await automationRequest<{items: AutomationEvent[]; nextCursor: number | null}>('/api/automation/audit', token, controller.signal);
        if (!controller.signal.aborted) { setEvents(result.items); setCursor(result.nextCursor); }
      }
    };
    void load().catch(e => { if (!controller.signal.aborted) setError(String(e)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); moreController.current?.abort(); };
  }, [tab, token, refresh]);

  const revokeClient = async () => {
    if (!revoke || revoking) return;
    const identity = revoke.id;
    setRevoking(identity); setError('');
    try {
      await automationRequest<void>(`/api/auth/mcp/grants/${encodeURIComponent(identity)}/revoke`, token, undefined, 'POST');
      setGrants(items => items.map(item => item.id === identity ? {...item, active: false} : item));
      setNotice(text('授权已撤销，刷新凭据也已失效。', 'Grant revoked, including its refresh credentials.'));
      setRevoke(current => current?.id === identity ? null : current);
    } catch (e) {
      setError(`${String(e)} · ${text('结果未确认；刷新列表后可安全重试撤销。', 'Outcome unconfirmed; refresh the list before retrying revocation.')}`);
    } finally { setRevoking(null); }
  };
  const more = async () => {
    if (busy) return;
    setBusy(true); setError('');
    const current = generation.current;
    const controller = new AbortController(); moreController.current = controller;
    try {
      if (tab === 'audit' && cursor !== null) {
        const result = await automationRequest<{items: AutomationEvent[]; nextCursor: number | null}>(`/api/automation/audit?before=${cursor}`, token, controller.signal);
        if (current !== generation.current || controller.signal.aborted) return;
        setEvents(rows => [...rows, ...result.items]); setCursor(result.nextCursor);
      } else if (tab === 'clients' && grantOffset !== null) {
        const result = await automationRequest<{items: AutomationGrant[]; nextOffset: number | null}>(`/api/auth/mcp/grants?limit=50&offset=${grantOffset}`, token, controller.signal);
        if (current !== generation.current || controller.signal.aborted) return;
        setGrants(rows => [...rows, ...result.items]); setGrantOffset(result.nextOffset);
      }
    } catch(e) { if (!controller.signal.aborted) setError(String(e)); } finally { if (current === generation.current) setBusy(false); }
  };
  return <div className={layout.page}>
    <PageHeader title="AI / MCP" description={text('统一管理本地 AI、Agent 工具与客户端授权。', 'Manage local AI, Agent tools and delegated clients.')} />
    <section className={own.panel}>
      <p>{text('本地使用无需绑定 Studio，也不消耗 Studio credits。符合条件的账户首次绑定可获 14 天免费会员试用，不附赠 credits。', 'Local use needs no Studio link or Studio credits. Eligible accounts receive a 14-day free membership trial on first linking; credits are not included.')}</p>
      <div className={own.actions}>
        <button type="button" className={styles.primaryButton} disabled={!catalog?.endpoint} onClick={() => setConnectOpen(true)}>{text('连接 Agent', 'Connect Agent')}</button>
        {admin && <button type="button" className={styles.secondaryButton} onClick={() => setProviderOpen(true)}>{text('配置本地 AI', 'Configure local AI')}</button>}
        <Link to="/onboarding">{text('绑定 Studio · 14 天免费试用', 'Link Studio · 14-day free trial')}</Link>
      </div>
      <p>{text('研究权限不能启动交易或修改执行连接；交易权限需要单独选择，原生风控仍生效。', 'Research permission cannot start trading or change execution connections. Trading requires separate consent and retains native Risk controls.')}</p>
    </section>
    <div className={own.actions} role="tablist" aria-label="AI / MCP">
      {(['tools','clients','audit'] as Tab[]).map((value,index) => <button key={value} type="button" role="tab" aria-selected={tab === value} className={`${styles.tabButton} ${tab === value ? styles.tabButtonActive : ''}`} onClick={() => setTab(value)}>{[text('工具目录','Tools'),text('已授权客户端','Authorized clients'),text('调用记录','Activity')][index]}</button>)}
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => setRefresh(value => value + 1)}>{text('刷新','Refresh')}</button>
    </div>
    {busy && <p role="status">{text('加载中…','Loading…')}</p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <section className={own.panel} role="tabpanel">
      {tab === 'tools' && catalog && !catalog.endpoint && <p role="status">{text('无法识别可信的 MCP 访问地址。请使用本机地址访问，或请管理员检查反向代理与允许的访问地址。', 'A trusted MCP address could not be determined. Open this service through its local address, or ask the administrator to check the reverse proxy and allowed origins.')}</p>}
      {tab === 'tools' && catalog?.tools.map(tool => <article key={tool.name} className={own.row}><strong>{tool.name}</strong><p>{tool.description}</p><code>{tool.requiredScopes.join(' · ')}</code></article>)}
      {tab === 'clients' && <>
        {!busy && !grants.length && <p>{text('尚无客户端授权。','No authorized clients.')}</p>}
        {grants.map(item => <article key={item.id} className={own.row}><strong>{item.client_id}</strong><p>{item.active ? text('有效','Active') : text('已失效','Inactive')} · {item.scopes.join(' · ')}</p><code>{item.resource}</code><div><button type="button" className={styles.secondaryButton} aria-disabled={!item.active || revoking !== null} onClick={() => { if (item.active && revoking === null) setRevoke(item); }}>{text('撤销授权','Revoke grant')}</button></div></article>)}
      </>}
      {tab === 'audit' && <>
        <p>{text('仅记录工具、状态和时间，不记录参数、密钥或交易正文。保留最近 5000 条摘要。', 'Only tool, status and time are recorded. Arguments, credentials and trading payloads are excluded. The latest 5,000 summaries are retained.')}</p>
        {!busy && !events.length && <p>{text('尚无调用记录。','No activity yet.')}</p>}
        {events.map(item => <article key={item.id} className={own.row}><strong>{item.tool}</strong><p>{item.status} · {new Date(item.at * 1000).toLocaleString()}</p><code>{item.request_id}</code></article>)}
      </>}
      {((tab === 'audit' && cursor !== null) || (tab === 'clients' && grantOffset !== null)) && <button type="button" disabled={busy} className={styles.secondaryButton} onClick={() => void more()}>{text('加载更多','Load more')}</button>}
    </section>
    <LocalLlmProviderModal open={providerOpen} onClose={() => setProviderOpen(false)} />
    <Modal open={connectOpen} onClose={() => setConnectOpen(false)} title={text('连接本地 Agent','Connect a local Agent')}>
      <p>{text('在支持 OAuth 的 MCP 客户端中添加以下 HTTP 地址，然后使用本地账户登录并选择权限。默认建议仅选择连接、读取和研究。', 'Add this HTTP address to an OAuth-capable MCP client, sign in with your local account, and select permissions. Start with connect, read and research only.')}</p>
      <pre className={own.code}>{catalog?.endpoint}</pre><p>{catalog?.defaultScopes.join(' · ')}</p>
      <p>{text('需要 stdio 时，使用公开 README 中的凭据文件授权命令。客户端不会读取管理员密码。', 'For stdio, use the credential-file authorization commands in the public README. The client does not read administrator passwords.')}</p>
    </Modal>
    <Modal open={revoke !== null} onClose={() => setRevoke(null)} title={text('撤销客户端授权','Revoke client grant')}>
      <p>{text('将撤销此客户端的当前授权及刷新凭据。已受理的原生操作不会被撤销。', 'Revokes this grant and its refresh credentials. Already accepted native operations are not undone.')}</p>
      <code>{revoke?.client_id}</code>
      <div className={own.actions}><button type="button" className={styles.secondaryButton} onClick={() => setRevoke(null)}>{text('返回','Back')}</button><button type="button" className={styles.primaryButton} disabled={revoking !== null} onClick={() => void revokeClient()}>{revoking ? text('撤销中…','Revoking…') : text('确认撤销','Confirm revocation')}</button></div>
    </Modal>
  </div>;
}
