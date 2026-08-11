import styles from './screeners.module.css';

interface Props {
  severity: string;
  code: string;
  values?: Record<string, unknown>;
}

export default function SemanticNotice({ severity, code, values }: Props) {
  const blockers = Array.isArray(values?.codes) ? values.codes.join('、') : '';
  return (
    <div className={severity === 'BLOCKING' ? styles.noticeBlocking : styles.notice} role={severity === 'BLOCKING' ? 'alert' : 'note'}>
      <strong>{severity === 'BLOCKING' ? '无法继续' : 'Adapter 提示'}</strong>
      <span>{code}{blockers ? `：${blockers}` : ''}</span>
    </div>
  );
}
