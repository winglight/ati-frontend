import styles from './screeners.module.css';

interface Props {
  severity: string;
  code: string;
  values?: Record<string, unknown>;
}

export default function SemanticNotice({ severity, code, values }: Props) {
  const blockerLabels: Record<string, string> = {
    screener_adapter_not_supported: '当前 Adapter 未声明 Screener 能力',
    screener_discovery_not_supported: '当前 Adapter 没有可用的发现源',
    screener_provider_not_available_in_v1: 'Screener V1 仅支持 Interactive Brokers'
  };
  const blockers = Array.isArray(values?.codes)
    ? values.codes.map((value) => blockerLabels[String(value)] ?? String(value)).join('；')
    : '';
  const message = code === 'screener.v1_start_blocked'
    ? `当前 Broker Adapter 无法创建或启动 Screener V1${blockers ? `：${blockers}` : ''}`
    : `${code}${blockers ? `：${blockers}` : ''}`;
  return (
    <div className={severity === 'BLOCKING' ? styles.noticeBlocking : styles.notice} role={severity === 'BLOCKING' ? 'alert' : 'note'}>
      <strong>{severity === 'BLOCKING' ? '无法继续' : 'Adapter 提示'}</strong>
      <span>{message}</span>
    </div>
  );
}
