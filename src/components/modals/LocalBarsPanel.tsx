import { useCallback, useEffect, useRef, useState } from 'react';
import i18n, { useTranslation } from '@i18n';
import { fetchLocalBars, fetchLocalBarDownload, type LocalBarsEntry, type LocalBarDownloadFile } from '@services/localBarsApi';
import styles from './LocalBarsPanel.module.css';

const l = (en: string, zh: string) => (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? en : zh;
const date = (value: string | null) => value ? value.replace('T', ' ').replace(/(?:\.000)?Z$/, ' UTC') : '—';

export default function LocalBarsPanel({ token }: { token: string | null | undefined }) {
  useTranslation();
  const [items, setItems] = useState<LocalBarsEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [scannedAt, setScannedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const downloadRequest = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const pending = useRef(false);
  const seenCursors = useRef(new Set<string>());
  const load = useCallback(async (next: string | null) => {
    if (!token || pending.current) return;
    const version = generation.current;
    const request = new AbortController();
    controller.current = request;
    pending.current = true;
    setLoading(true); setError(false);
    try {
      const page = await fetchLocalBars(token, next, request.signal);
      if (version !== generation.current || request.signal.aborted) return;
      if (page.next_cursor && (page.next_cursor === next || seenCursors.current.has(page.next_cursor))) throw new Error('Repeated cursor');
      if (next) seenCursors.current.add(next);
      setItems(previous => next ? [...previous, ...page.items] : page.items);
      setCursor(page.next_cursor); setScannedAt(page.scanned_at); setLoaded(true);
    } catch {
      if (version === generation.current && !request.signal.aborted) setError(true);
    } finally {
      if (version === generation.current) { pending.current = false; setLoading(false); }
    }
  }, [token]);
  useEffect(() => {
    generation.current += 1;
    pending.current = false;
    seenCursors.current.clear();
    setItems([]); setCursor(null); setScannedAt(null); setLoaded(false); setError(false); setDownloading(false); setDownloadError(false);
    void load(null);
    return () => { generation.current += 1; controller.current?.abort(); downloadRequest.current?.abort(); downloadRequest.current = null; pending.current = false; };
  }, [load]);
  const refresh = () => {
    if (pending.current) return;
    seenCursors.current.clear();
    setItems([]); setCursor(null); setScannedAt(null); setLoaded(false);
    void load(null);
  };
  const download = async (filename: LocalBarDownloadFile) => {
    if (!token || downloadRequest.current) return;
    const request = new AbortController();
    const version = generation.current;
    downloadRequest.current = request;
    setDownloading(true); setDownloadError(false);
    try {
      const blob = await fetchLocalBarDownload(token, filename, request.signal);
      if (request.signal.aborted || version !== generation.current) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = filename;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      if (!request.signal.aborted && version === generation.current) setDownloadError(true);
    } finally {
      if (version === generation.current) { downloadRequest.current = null; setDownloading(false); }
    }
  };
  const downloadButton = (file: LocalBarDownloadFile, label: string) => <button type="button" className={styles.button} disabled={!token || downloading} onClick={() => void download(file)}>{label}</button>;
  return <section className={styles.panel} aria-label={l('Local bar data', '本地 K 线数据')}>
    <div className={styles.heading}><h3>{l('Local bar coverage', '本地 K 线覆盖')}</h3>
      <button type="button" className={styles.button} onClick={refresh} disabled={loading || !token}>{l('Refresh status', '刷新状态')}</button></div>
    <p className={styles.note}>{l('Read-only local files. Observed start/end dates do not prove continuous coverage; unknown gaps stay unknown. Viewing or registering data is not required to run a backtest.', '只读展示本地文件。起止时间是实际观测边界，不代表连续覆盖；未知缺口不会标为完整。查看或登记状态不是回测前置步骤。')}</p>
    {!token ? <p>{l('Sign in to view local data status.', '请登录后查看本地数据状态。')}</p> : null}
    {loading ? <p role="status">{l('Loading local coverage…', '正在读取本地数据状态…')}</p> : null}
    {error ? <p role="alert" className={styles.error}>{l('Unable to read local data status. This is not an empty-data result. Retry the read-only request.', '无法读取本地数据状态，这不代表没有数据。请重试只读请求。')}</p> : null}
    {loaded && !error && !loading && !items.length ? <p>{l('No local bar files found.', '未找到本地 K 线文件。')}</p> : null}
    {items.length ? <div className={styles.tableWrap}><table className={styles.table}><thead><tr>
      <th>Symbol</th><th>Timeframe</th><th>{l('Observed range (UTC)', '观测时间范围（UTC）')}</th><th>{l('Rows / files', '数据行 / 文件')}</th><th>{l('Status', '状态')}</th>
    </tr></thead><tbody>{items.map((item, index) => <tr key={`${item.symbol}:${item.timeframe}:${index}`}>
      <td>{item.symbol}</td><td>{item.timeframe}</td><td>{date(item.start)}<br />{date(item.end)}</td><td>{item.row_count ?? '—'} / {item.file_count}</td>
      <td>{item.status === 'unreadable' ? l('Unreadable', '读取失败') : l('Available; continuity not verified', '有数据；连续性未验证')}{item.warnings.length ? <div>{l('Some files could not be verified.', '部分文件未能验证。')}</div> : null}</td>
    </tr>)}</tbody></table></div> : null}
    {cursor ? <button type="button" className={styles.button} onClick={() => void load(cursor)} disabled={loading}>{l('Load more', '加载更多')}</button> : null}
    {scannedAt ? <p className={styles.note}>{l('Read at: ', '读取时间：')}{date(scannedAt)}</p> : null}
    <div className={styles.help}><h3>{l('Download help and scripts', '下载帮助和脚本')}</h3>
      <p className={styles.note}>{l('Download and run the scripts yourself in a local terminal. Supply credentials locally and choose symbol/timeframe lists there. This page never receives keys or starts a download job.', '下载脚本后由你在本地终端运行，自行配置凭据并选择 symbol / timeframe 列表。此页面不接收密钥，也不启动数据下载任务。')}</p>
      <details><summary>IB</summary><p>{l('Use your existing authenticated IB Gateway connection with historical data permission. Check contract identity and pacing limits. Downloading historical bars does not place orders.', '使用已有登录的 IB Gateway 历史数据权限，核对合约标识和请求限速。下载历史 K 线不等于下单。')}</p>{downloadButton('download_ib.py', l('Download IB script', '下载 IB 脚本'))}</details>
      <details><summary>Alpaca</summary><p>{l('Configure your Alpaca key locally. Choose a feed covered by your subscription (for example IEX or SIP); feed coverage and permissions differ.', '在本地配置 Alpaca key，并选择订阅允许的数据源（例如 IEX 或 SIP）；不同 feed 的覆盖与权限不同。')}</p>{downloadButton('download_alpaca.py', l('Download Alpaca script', '下载 Alpaca 脚本'))}</details>
      <details><summary>Databento</summary><p>{l('Configure your Databento key locally. Review the quoted cost and confirm in the terminal before a paid request; this page does not purchase data.', '在本地配置 Databento key。付费请求前在终端核对报价并明确确认；页面不会购买数据。')}</p>{downloadButton('download_databento.py', l('Download Databento script', '下载 Databento 脚本'))}</details>
      <p className={styles.note}>{l('These scripts use the installed ATI runtime and shared CLI, not a standalone Python installation. Read the guide for the matching container command and local credential setup.', '脚本使用已安装的 ATI runtime 与共享 CLI，不是任意 Python 环境都可直接执行。请先阅读说明，使用对应容器命令并在本地配置凭据。')}</p>
      {downloadButton((i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? 'README.en.md' : 'README.zh.md', l('Download Markdown guide', '下载 Markdown 使用说明'))}
      {downloading ? <p role="status">{l('Downloading a file, not market data…', '正在下载说明或脚本文件，不是在下载行情…')}</p> : null}
      {downloadError ? <p role="alert" className={styles.error}>{l('The file could not be downloaded. No data download was started.', '文件下载失败，未启动任何行情下载。')}</p> : null}
      <p className={styles.note}>{l('Backtesting-only installations use the same scripts and Markdown guide without a web page. Local compute avoids the corresponding cloud-compute credits; third-party AI, data and subscriptions may still cost money.', '仅回测安装没有网页，使用同套脚本与 Markdown 说明。本地计算不消耗对应云计算 credits，第三方 AI、行情和订阅仍可能收费。')}</p>
    </div>
  </section>;
}
