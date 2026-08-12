import { useTranslation } from '@i18n';
import styles from './screeners.module.css';

interface Props {
  severity: string;
  code: string;
  titleKey: string;
  messageKey: string;
  values?: Record<string, unknown>;
}

export default function SemanticNotice({ severity, code, titleKey, messageKey, values }: Props) {
  const { t } = useTranslation();
  const blockers = Array.isArray(values?.codes)
    ? values.codes.map((value) => t(`screeners.notices.blockers.${String(value)}`, { defaultValue: String(value) })).join('; ')
    : '';
  const interpolation = { ...values, reasons: blockers };
  const title = t(titleKey, {
    ...interpolation,
    defaultValue: severity === 'BLOCKING'
      ? t('screeners.notices.default.blockingTitle')
      : t('screeners.notices.default.infoTitle')
  });
  const message = t(messageKey, {
    ...interpolation,
    defaultValue: blockers ? `${code}: ${blockers}` : code
  });
  return (
    <div className={severity === 'BLOCKING' ? styles.noticeBlocking : styles.notice} role={severity === 'BLOCKING' ? 'alert' : 'note'}>
      <strong>{title}</strong>
      <span>{message}</span>
    </div>
  );
}
