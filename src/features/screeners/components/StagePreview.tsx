import styles from './screeners.module.css';

interface Props {
  count?: number | null;
  symbols?: string[];
  busy?: boolean;
  disabled?: boolean;
  onPreview?: () => void;
}

export default function StagePreview({ count, symbols = [], busy, disabled, onPreview }: Props) {
  return (
    <aside className={styles.previewBox}>
      <div>
        <strong>当前步骤预览</strong>
        <span>{count == null ? '尚未运行' : `${count} 个 Symbols`}</span>
      </div>
      {symbols.length ? <div className={styles.symbolChips}>{symbols.slice(0, 10).map((symbol) => <code key={symbol}>{symbol}</code>)}</div> : null}
      <button type="button" disabled={disabled || busy} onClick={onPreview}>
        {busy ? '正在启动…' : '运行到此步骤'}
      </button>
      {disabled ? <small>先保存 Definition 后才可运行真实预览；预览不会执行 Actions。</small> : null}
    </aside>
  );
}
