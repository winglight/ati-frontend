import { useTranslation } from '@i18n';
import type { ScreenerCapabilityProfile } from '../types';
import styles from './screeners.module.css';

interface Props {
  capability: ScreenerCapabilityProfile | null;
  step: string;
}

export default function AdapterContextBanner({ capability, step }: Props) {
  const { t } = useTranslation();
  if (!capability) {
    return <div className={styles.adapterBanner}>{t('screeners.sourceLoading')}</div>;
  }
  const stepProfile = capability.steps[step] ?? {};
  return (
    <div className={styles.adapterBanner} role="status">
      <span className={styles.adapterMark}>{t('screeners.dataSource')}</span>
      <strong>{capability.adapter.displayName}</strong>
      <span className={styles.adapterBinding}>{t('screeners.sourceFollowsConfiguration')}</span>
      {stepProfile.supported === false ? <span className={styles.blockingText}>{t('screeners.sourceStepUnsupported')}</span> : null}
    </div>
  );
}
