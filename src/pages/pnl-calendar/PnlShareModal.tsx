import { useEffect, useState } from 'react';
import Modal from '@components/modals/Modal';
import { fetchPnlShareSource, publishPnlShare, revokePnlShare, type PnlPublishedShare, type PnlShareSource } from '@services/pnlShareApi';
import { generatePnlShareImages, revokeGeneratedImages, type GeneratedPnlShareImage } from './pnlShareImages';
import styles from './PnlShareModal.module.css';

interface Props { open: boolean; token: string; brokerAccountId: string | null; onClose: () => void; english: boolean; }
const text = (english: boolean, en: string, zh: string) => english ? en : zh;
const blobBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? ''); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });

export default function PnlShareModal({ open, token, brokerAccountId, onClose, english }: Props) {
  const [source, setSource] = useState<PnlShareSource | null>(null);
  const [images, setImages] = useState<GeneratedPnlShareImage[]>([]);
  const [share, setShare] = useState<PnlPublishedShare | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'publishing' | 'published' | 'error'>('loading');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !token || !brokerAccountId) return;
    let cancelled = false;
    setStatus('loading'); setError(''); setSource(null); setImages([]);
    fetchPnlShareSource(token, brokerAccountId).then(async (value) => {
      if (cancelled) return;
      const generated = await generatePnlShareImages(value);
      if (cancelled) { revokeGeneratedImages(generated); return; }
      setSource(value); setShare(value.existingShare); setImages(generated); setStatus('ready');
    }).catch((reason) => { if (!cancelled) { setError(reason instanceof Error ? reason.message : String(reason)); setStatus('error'); } });
    return () => { cancelled = true; };
  }, [brokerAccountId, open, token]);

  useEffect(() => () => revokeGeneratedImages(images), [images]);

  const publish = async () => {
    if (!source || !images.length) return;
    setStatus('publishing'); setError('');
    try {
      const payload = await Promise.all(images.map(async (image) => ({ role: image.role, month: image.month, contentType: 'image/png' as const, dataBase64: await blobBase64(image.blob), width: image.width, height: image.height })));
      const response = await publishPnlShare(token, { brokerAccountId: source.accountScope.brokerAccountId, dataCutoff: source.dataCutoff, includedMonths: source.months.map((item) => item.month), images: payload });
      setShare(response.share); setStatus('published');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setStatus('error'); }
  };

  const revoke = async () => {
    if (!share || !window.confirm(text(english, 'Remove the currently published images? The same URL will be kept for your next share.', '删除当前已发布图片？下次分享仍会使用同一个 URL。'))) return;
    try { const response = await revokePnlShare(token); setShare(response.share); setStatus('ready'); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setStatus('error'); }
  };

  const copy = async () => { if (share?.publicUrl) await navigator.clipboard.writeText(share.publicUrl); };

  return <Modal open={open} onClose={onClose} size="xl" title={text(english, 'Share PnL Calendar', '分享 PnL 日历')} subtitle={text(english, 'Preview the three-month performance overview and monthly calendars before publishing.', '发布前预览最近三个月的绩效概览和月度日历。')}>
    <div className={styles.body}>
      {status === 'loading' ? <div className={styles.state}>{text(english, 'Checking your Cloud account and generating previews…', '正在检查云平台账户并生成预览…')}</div> : null}
      {error ? <div className={styles.error}>{error === 'pnl_share_has_no_pnl_data' ? text(english, 'There is no PnL Calendar data for this account in the latest three months.', '当前账户最近三个月没有 PnL Calendar 数据。') : error}</div> : null}
      {images.length ? <>
        <div className={styles.summary}>{text(english, `${source?.accountScope.maskedAccount ?? 'Account'} · ${images.length} images · ${source?.months.map((item) => item.month).join(', ')}`, `${source?.accountScope.maskedAccount ?? '账户'} · 共 ${images.length} 张图片 · ${source?.months.map((item) => item.month).join('、')}`)}</div>
        <div className={styles.grid}>{images.map((image) => <figure className={`${styles.preview} ${image.role === 'trend-calendar' ? styles.previewWide : ''}`} key={image.role}><img src={image.previewUrl} alt={image.month ?? text(english, 'Three-month performance overview and equity curve', '三个月绩效概览与净值曲线')} /><figcaption>{image.month ?? text(english, '3-Month Performance + Equity Curve', '三个月绩效 + 净值曲线')}</figcaption></figure>)}</div>
      </> : null}
      {share?.status === 'published' && share.publicUrl ? <div className={styles.linkRow}><a href={share.publicUrl} target="_blank" rel="noreferrer">{share.publicUrl}</a><button type="button" onClick={copy}>{text(english, 'Copy', '复制')}</button></div> : null}
      <div className={styles.actions}>
        {share?.status === 'published' ? <button type="button" className={styles.secondary} onClick={revoke} disabled={status === 'publishing'}>{text(english, 'Remove published images', '删除已发布图片')}</button> : <span />}
        <button type="button" className={styles.primary} onClick={publish} disabled={!images.length || status === 'publishing' || status === 'loading'}>{status === 'publishing' ? text(english, 'Publishing…', '发布中…') : share?.status === 'published' ? text(english, 'Update share', '更新分享') : text(english, 'Confirm & publish', '确认并发布')}</button>
      </div>
    </div>
  </Modal>;
}
